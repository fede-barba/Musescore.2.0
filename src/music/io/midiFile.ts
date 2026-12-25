import { midiToStaffPitch } from '../midiInput'
import { compilePlaybackTimeline } from '../timeline'
import {
  measureKey,
  migrateScoreSnapshot,
  normalizeNoteEvent,
  type Duration,
  type PitchNote,
  type ScoreEvent,
  type ScoreSnapshot,
  type Voice,
} from '../types'

const TPQ = 480 // Ticks per quarter note

function writeVarLen(value: number): number[] {
  let v = Math.max(0, Math.floor(value))
  const bytes = [v & 0x7f]
  v >>= 7
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80)
    v >>= 7
  }
  return bytes
}

function writeUint32BE(val: number): number[] {
  return [(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff]
}

function writeUint16BE(val: number): number[] {
  return [(val >>> 8) & 0xff, val & 0xff]
}

function buildTrackChunk(events: Array<{ tick: number; bytes: number[] }>): Uint8Array {
  events.sort((a, b) => a.tick - b.tick)
  const data: number[] = []
  let lastTick = 0
  for (const ev of events) {
    const delta = Math.max(0, Math.round(ev.tick - lastTick))
    lastTick = Math.round(ev.tick)
    data.push(...writeVarLen(delta), ...ev.bytes)
  }
  // End of Track meta event
  data.push(0x00, 0xff, 0x2f, 0x00)
  return new Uint8Array([
    0x4d, 0x54, 0x72, 0x6b, // "MTrk"
    ...writeUint32BE(data.length),
    ...data,
  ])
}

/**
 * Exports a ScoreSnapshot to a binary Standard MIDI File (SMF Type 1, `.mid`).
 */
export function exportToMidiBytes(snapshot: ScoreSnapshot): Uint8Array {
  const snap = migrateScoreSnapshot(snapshot)
  const timeline = compilePlaybackTimeline(snap, { metronome: false, countIn: false })
  const bpm = Math.max(30, Math.min(300, Number(snap.tempo) || 120))
  const mpq = Math.round(60_000_000 / bpm)
  const secToTicks = (sec: number) => Math.round((sec * bpm * TPQ) / 60)

  const tracks: Uint8Array[] = []

  // Track 0: Tempo & Time Signature meta track
  const ts = snap.timeSignature ?? { numerator: 4, denominator: 4 }
  const denPow = Math.round(Math.log2(ts.denominator))
  tracks.push(
    buildTrackChunk([
      { tick: 0, bytes: [0xff, 0x51, 0x03, (mpq >>> 16) & 0xff, (mpq >>> 8) & 0xff, mpq & 0xff] },
      { tick: 0, bytes: [0xff, 0x58, 0x04, ts.numerator, denPow, 24, 8] },
    ]),
  )

  // One track per voice
  snap.voices.forEach((voice, idx) => {
    const ch = voice.isPercussion ? 9 : idx >= 9 ? (idx + 1) % 16 : idx % 16
    const prog = Math.max(0, Math.min(127, voice.instrumentProgram ?? 0))
    const evs: Array<{ tick: number; bytes: number[] }> = [
      { tick: 0, bytes: [0xc0 | ch, prog] }, // Program Change
    ]

    for (const n of timeline.notes) {
      if (n.voiceId !== voice.id) continue
      const onTick = secToTicks(n.startSec)
      const offTick = Math.max(onTick + 10, secToTicks(n.startSec + n.durationSec))
      const vel = Math.max(1, Math.min(127, Math.round(n.velocity * 127)))
      evs.push({ tick: onTick, bytes: [0x90 | ch, n.midi & 0x7f, vel] })
      evs.push({ tick: offTick, bytes: [0x80 | ch, n.midi & 0x7f, 0] })
    }

    tracks.push(buildTrackChunk(evs))
  })

  const header = new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, // "MThd"
    ...writeUint32BE(6),
    ...writeUint16BE(1), // Type 1
    ...writeUint16BE(tracks.length),
    ...writeUint16BE(TPQ),
  ])

  const totalLen = header.length + tracks.reduce((s, t) => s + t.length, 0)
  const out = new Uint8Array(totalLen)
  out.set(header, 0)
  let offset = header.length
  for (const t of tracks) {
    out.set(t, offset)
    offset += t.length
  }
  return out
}

function quantizeDuration(beats: number): Duration {
  if (beats >= 3.2) return 'whole'
  if (beats >= 1.5) return 'half'
  if (beats >= 0.75) return 'quarter'
  if (beats >= 0.35) return 'eighth'
  return 'sixteenth'
}

/**
 * Imports a binary Standard MIDI File (SMF Type 0 or Type 1) with automatic 16th-note quantization
 * and simultaneous chord grouping.
 */
export function importFromMidiBytes(bytes: Uint8Array, fileName = 'Importato MIDI'): ScoreSnapshot {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (
    bytes.length < 14 ||
    bytes[0] !== 0x4d ||
    bytes[1] !== 0x54 ||
    bytes[2] !== 0x68 ||
    bytes[3] !== 0x64
  ) {
    throw new Error('File MIDI (.mid) non valido.')
  }

  const numTracks = view.getUint16(10, false)
  const division = view.getUint16(12, false)
  const tpq = division > 0 ? division : 480

  let pos = 14
  let tempoBpm = 120
  const parsedTracks: Array<{
    program: number
    notes: Array<{ tick: number; durTicks: number; midi: number }>
  }> = []

  for (let t = 0; t < numTracks && pos + 8 <= bytes.length; t++) {
    const chunkLen = view.getUint32(pos + 4, false)
    const trackEnd = Math.min(bytes.length, pos + 8 + chunkLen)
    let p = pos + 8
    let tick = 0
    let runningStatus = 0
    let program = 0
    const activeNotes = new Map<number, number>()
    const notes: Array<{ tick: number; durTicks: number; midi: number }> = []

    const readVLQ = (): number => {
      let val = 0
      while (p < trackEnd) {
        const b = bytes[p++]
        val = (val << 7) | (b & 0x7f)
        if ((b & 0x80) === 0) break
      }
      return val
    }

    while (p < trackEnd) {
      tick += readVLQ()
      if (p >= trackEnd) break
      let status = bytes[p]
      if (status >= 0x80) {
        p++
        if (status < 0xf0) runningStatus = status
      } else {
        status = runningStatus
      }

      if (status === 0xff) {
        const metaType = bytes[p++]
        const len = readVLQ()
        if (metaType === 0x51 && len === 3 && p + 3 <= trackEnd) {
          const mpq = (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2]
          if (mpq > 0) tempoBpm = Math.max(30, Math.min(300, Math.round(60_000_000 / mpq)))
        }
        p += len
      } else if (status === 0xf0 || status === 0xf7) {
        const len = readVLQ()
        p += len
      } else {
        const cmd = status & 0xf0
        if (cmd === 0xc0 || cmd === 0xd0) {
          const d1 = bytes[p++] ?? 0
          if (cmd === 0xc0) program = d1
        } else {
          const d1 = bytes[p++] ?? 0
          const d2 = bytes[p++] ?? 0
          if (cmd === 0x90 && d2 > 0) {
            activeNotes.set(d1, tick)
          } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
            const start = activeNotes.get(d1)
            if (start !== undefined) {
              notes.push({ tick: start, durTicks: Math.max(tpq / 4, tick - start), midi: d1 })
              activeNotes.delete(d1)
            }
          }
        }
      }
    }

    if (notes.length > 0) {
      parsedTracks.push({ program, notes })
    }
    pos = trackEnd
  }

  const voices: Voice[] = []
  const measures: Record<string, ScoreEvent[]> = {}
  let maxMeasure = 3

  parsedTracks.forEach((tr, idx) => {
    const avgMidi = tr.notes.reduce((s, n) => s + n.midi, 0) / tr.notes.length
    const clef = avgMidi < 56 ? 'bass' : 'treble'
    const voiceId = `midi-voice-${idx + 1}`
    voices.push({
      id: voiceId,
      name: `Traccia ${idx + 1}`,
      clef,
      instrumentProgram: tr.program,
    })

    // Group simultaneous notes (within 1/16th beat) into chords
    const byMeasure = new Map<number, Map<number, Array<{ midi: number; durBeats: number }>>>()
    for (const n of tr.notes) {
      const qBeat = Math.round((n.tick / tpq) * 4) / 4
      const mIdx = Math.floor(qBeat / 4)
      const inMeasureBeat = Math.round((qBeat - mIdx * 4) * 4) / 4
      maxMeasure = Math.max(maxMeasure, mIdx)
      let mMap = byMeasure.get(mIdx)
      if (!mMap) {
        mMap = new Map()
        byMeasure.set(mIdx, mMap)
      }
      const list = mMap.get(inMeasureBeat) ?? []
      list.push({ midi: n.midi, durBeats: n.durTicks / tpq })
      mMap.set(inMeasureBeat, list)
    }

    for (const [mIdx, beatMap] of byMeasure.entries()) {
      const sortedBeats = Array.from(beatMap.keys()).sort((a, b) => a - b)
      const events: ScoreEvent[] = sortedBeats.map((b, eIdx) => {
        const chord = beatMap.get(b)!
        const dur = quantizeDuration(chord[0].durBeats)
        const id = `mid-${idx}-${mIdx}-${eIdx}`
        const pNotes: PitchNote[] = chord.map((c, ci) => {
          const p = midiToStaffPitch(c.midi, clef, 0)
          return { id: `${id}-n${ci}`, step: p.step, accidental: p.accidental }
        })
        return normalizeNoteEvent({
          id,
          kind: 'note',
          step: pNotes[0].step,
          accidental: pNotes[0].accidental,
          notes: pNotes,
          duration: dur,
        })
      })
      measures[measureKey(voiceId, mIdx, 1)] = events
    }
  })

  if (voices.length === 0) {
    voices.push({ id: 'voice-1', name: 'Voce 1', clef: 'treble' })
  }

  const perPage = voices.length <= 1 ? 20 : voices.length === 2 ? 12 : voices.length === 3 ? 8 : 4
  return migrateScoreSnapshot({
    title: fileName.replace(/\.mid(i)?$/i, ''),
    subtitle: '',
    composer: '',
    tempo: String(tempoBpm),
    pageCount: Math.max(1, Math.min(20, Math.ceil((maxMeasure + 1) / perPage))),
    voices,
    measures,
  })
}
