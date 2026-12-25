import {
  getEffectiveClef,
  getEffectiveKeySignature,
  getMeasureCapacityBeats,
  resolveMeasureAccidentals,
  stepToDiatonic,
  stepToMidi,
} from './theory'
import {
  DYNAMIC_META,
  getEventBeats,
  getEventNotes,
  measureKey,
  type LayerIndex,
  type ScoreSnapshot,
} from './types'

export interface PlaybackNoteEvent {
  voiceId: string
  program: number
  isPercussion: boolean
  midi: number
  velocity: number
  startSec: number
  durationSec: number
  measureIndex: number
  beatInMeasure: number
}

export interface PlaybackMeasureSegment {
  measureIndex: number
  startSec: number
  endSec: number
  capacityBeats: number
  bpm: number
}

export interface PlaybackMetronomeClick {
  startSec: number
  accent: boolean
  isCountIn: boolean
}

export interface CompiledTimeline {
  notes: PlaybackNoteEvent[]
  segments: PlaybackMeasureSegment[]
  clicks: PlaybackMetronomeClick[]
  totalDurationSec: number
  countInDurationSec: number
}

/**
 * Expands musical repeats, 1st/2nd voltas, D.C./D.S./Segno/Coda/Fine into an ordered list
 * of measure indices to play.
 */
export function expandMeasureOrder(
  snapshot: ScoreSnapshot,
  fromMeasure: number,
  toMeasure: number,
): number[] {
  const order: number[] = []
  const meta = snapshot.measureMeta ?? {}
  let m = fromMeasure
  let repeatStart = fromMeasure
  const repeatCounts = new Map<number, number>()
  let jumpedDcDs = false
  let safety = 0
  const maxSteps = Math.max(32, (toMeasure - fromMeasure + 1) * 6)

  // Locate segno & coda positions
  let segnoMeasure = fromMeasure
  let codaMeasure = -1
  for (let i = fromMeasure; i <= toMeasure; i++) {
    const nav = meta[i]?.navigation ?? []
    if (nav.includes('segno')) segnoMeasure = i
    if (nav.includes('coda')) codaMeasure = i
  }

  while (m <= toMeasure && safety++ < maxSteps) {
    const mm = meta[m]
    if (mm?.barlineLeft === 'repeatStart') {
      repeatStart = m
    }

    // Check volta bracket pass number
    const passCount = (repeatCounts.get(m) ?? 0) + 1
    if (mm?.volta && mm.volta.numbers.length > 0) {
      // Find the matching repeatEnd to know which pass we are on
      let currentPass = 1
      for (const [, cnt] of repeatCounts.entries()) {
        currentPass = Math.max(currentPass, cnt + 1)
      }
      if (!mm.volta.numbers.includes(currentPass)) {
        m++
        continue
      }
    }

    order.push(m)

    const nav = mm?.navigation ?? []
    if (jumpedDcDs && nav.includes('fine')) {
      break
    }
    if (jumpedDcDs && nav.includes('toCoda') && codaMeasure >= 0 && codaMeasure > m) {
      m = codaMeasure
      continue
    }

    // Repeat end
    if (
      (mm?.barlineRight === 'repeatEnd' || mm?.barlineRight === 'repeatBoth') &&
      passCount < 2
    ) {
      repeatCounts.set(m, passCount)
      m = repeatStart
      continue
    }

    if (mm?.barlineRight === 'repeatBoth') {
      repeatStart = m + 1
    }

    // D.C. / D.S. jumps (once)
    if (!jumpedDcDs) {
      if (nav.includes('dc') || nav.includes('dcAlFine')) {
        jumpedDcDs = true
        repeatCounts.clear()
        m = fromMeasure
        continue
      }
      if (nav.includes('ds') || nav.includes('dsAlFine') || nav.includes('dsAlCoda')) {
        jumpedDcDs = true
        repeatCounts.clear()
        m = segnoMeasure
        continue
      }
    }

    m++
  }

  return order
}

/**
 * Compiles a ScoreSnapshot into a flat, expressive playback timeline ready for
 * real-time AudioContext, OfflineAudioContext (WAV), or MIDI file export.
 */
export function compilePlaybackTimeline(
  snapshot: ScoreSnapshot,
  options?: {
    fromMeasure?: number
    toMeasure?: number
    voiceIds?: string[]
    tempoBpm?: number
    metronome?: boolean
    countIn?: boolean
  },
): CompiledTimeline {
  const targetVoices =
    options?.voiceIds && options.voiceIds.length > 0
      ? snapshot.voices.filter((v) => options.voiceIds!.includes(v.id))
      : snapshot.voices

  const anySolo = targetVoices.some((v) => v.solo)
  const audibleVoices = targetVoices.filter((v) =>
    anySolo ? Boolean(v.solo) && !v.muted : !v.muted,
  )

  // Determine highest non-empty measure
  let highestNonEmpty = -1
  for (const [k, list] of Object.entries(snapshot.measures)) {
    if (!list || list.length === 0) continue
    const match = k.match(/:(\d+)(?::L[1-4])?$/)
    if (match) {
      const idx = Number(match[1])
      if (idx > highestNonEmpty) highestNonEmpty = idx
    }
  }

  const fromMeasure = Math.max(0, Math.floor(options?.fromMeasure ?? 0))
  const toMeasure =
    options?.toMeasure !== undefined
      ? Math.max(fromMeasure, Math.floor(options.toMeasure))
      : highestNonEmpty

  if (toMeasure < fromMeasure || highestNonEmpty < 0 || audibleVoices.length === 0) {
    return {
      notes: [],
      segments: [],
      clicks: [],
      totalDurationSec: 0,
      countInDurationSec: 0,
    }
  }

  const measureOrder = expandMeasureOrder(snapshot, fromMeasure, toMeasure)
  let currentBpm = Math.max(
    30,
    Math.min(300, options?.tempoBpm ?? (Number(snapshot.tempo) || 120)),
  )

  const clicks: PlaybackMetronomeClick[] = []
  let runningSec = 0

  // Optional 1-measure count-in
  let countInDurationSec = 0
  if (options?.countIn) {
    const firstCap = Math.max(1, Math.round(getMeasureCapacityBeats(snapshot, fromMeasure)))
    const secPerBeat = 60 / currentBpm
    for (let b = 0; b < firstCap; b++) {
      clicks.push({
        startSec: b * secPerBeat,
        accent: b === 0,
        isCountIn: true,
      })
    }
    countInDurationSec = firstCap * secPerBeat
    runningSec += countInDurationSec
  }

  const notes: PlaybackNoteEvent[] = []
  const segments: PlaybackMeasureSegment[] = []

  // Track active dynamic velocity per voice
  const voiceVelocity = new Map<string, number>()
  for (const v of audibleVoices) voiceVelocity.set(v.id, DYNAMIC_META.mf.velocity)

  // Track open ties across events/barlines: key = `${voiceId}:${layer}:${midi}` -> PlaybackNoteEvent
  const openTies = new Map<string, PlaybackNoteEvent>()
  const carriedAltersByVoice = new Map<string, Map<number, number>>()

  for (const mIdx of measureOrder) {
    const mMeta = snapshot.measureMeta?.[mIdx]
    if (mMeta?.tempoChange?.bpm) {
      currentBpm = Math.max(30, Math.min(300, mMeta.tempoChange.bpm))
    }
    // Slight gradual tempo adjustment for rit./accel.
    const bpmMultiplier =
      mMeta?.tempoChange?.gradual === 'rit'
        ? 0.85
        : mMeta?.tempoChange?.gradual === 'accel'
          ? 1.15
          : 1
    const effBpm = currentBpm * bpmMultiplier
    const secPerBeat = 60 / effBpm

    const capacity = getMeasureCapacityBeats(snapshot, mIdx)
    let measureBeats = capacity
    for (const v of audibleVoices) {
      for (const layer of [1, 2, 3, 4] as LayerIndex[]) {
        const list = snapshot.measures[measureKey(v.id, mIdx, layer)] ?? []
        if (list.length > 0) {
          const sum = list.reduce((s, e) => s + getEventBeats(e), 0)
          measureBeats = Math.max(measureBeats, sum)
        }
      }
    }

    const measureStartSec = runningSec
    const measureDurSec = measureBeats * secPerBeat

    segments.push({
      measureIndex: mIdx,
      startSec: measureStartSec,
      endSec: measureStartSec + measureDurSec,
      capacityBeats: measureBeats,
      bpm: effBpm,
    })

    if (options?.metronome) {
      const wholeBeats = Math.max(1, Math.floor(capacity))
      for (let b = 0; b < wholeBeats; b++) {
        clicks.push({
          startSec: measureStartSec + b * secPerBeat,
          accent: b === 0,
          isCountIn: false,
        })
      }
    }

    const ks = getEffectiveKeySignature(snapshot, mIdx)

    for (const voice of audibleVoices) {
      const clef = getEffectiveClef(snapshot, voice.id, mIdx)
      const smMeta = snapshot.staffMeasureMeta?.[measureKey(voice.id, mIdx)]
      const measureDynamics = [...(smMeta?.dynamics ?? [])].sort(
        (a, b) => a.beatOffset - b.beatOffset,
      )
      const activeHairpins = (snapshot.spanners?.hairpins ?? []).filter(
        (hp) => hp.voiceId === voice.id && mIdx >= hp.startMeasure && mIdx <= hp.endMeasure,
      )
      const activeOttavas = (snapshot.spanners?.ottavas ?? []).filter(
        (ot) => ot.voiceId === voice.id && mIdx >= ot.startMeasure && mIdx <= ot.endMeasure,
      )

      for (const layer of [1, 2, 3, 4] as LayerIndex[]) {
        const list = snapshot.measures[measureKey(voice.id, mIdx, layer)] ?? []
        if (list.length === 0) continue

        const carryKey = `${voice.id}:${layer}`
        const resolvedAlters = resolveMeasureAccidentals(
          list,
          clef,
          ks,
          carriedAltersByVoice.get(carryKey),
        )
        const nextCarried = new Map<number, number>()

        let beatCursor = 0
        for (const ev of list) {
          const evBeats = getEventBeats(ev)
          const evStartSec = measureStartSec + beatCursor * secPerBeat
          let evDurSec = evBeats * secPerBeat

          // Update dynamic velocity if a dynamic mark occurred at or before this beat
          for (const dm of measureDynamics) {
            if (dm.beatOffset <= beatCursor + 0.001) {
              voiceVelocity.set(voice.id, DYNAMIC_META[dm.value]?.velocity ?? 0.68)
            }
          }

          let vel = voiceVelocity.get(voice.id) ?? 0.68
          // Interpolate hairpin crescendo/diminuendo
          for (const hp of activeHairpins) {
            const progress = Math.max(0, Math.min(1, beatCursor / Math.max(1, capacity)))
            vel =
              hp.kind === 'crescendo'
                ? Math.min(1, vel + 0.18 * progress)
                : Math.max(0.14, vel - 0.18 * progress)
          }

          // Check ottava shift
          let ottavaShift = 0
          for (const ot of activeOttavas) {
            const afterStart = mIdx > ot.startMeasure || beatCursor >= ot.startBeat - 0.001
            const beforeEnd = mIdx < ot.endMeasure || beatCursor <= ot.endBeat + 0.001
            if (afterStart && beforeEnd) {
              if (ot.kind === '8va') ottavaShift = 12
              else if (ot.kind === '8vb') ottavaShift = -12
              else if (ot.kind === '15ma') ottavaShift = 24
              else if (ot.kind === '15mb') ottavaShift = -24
            }
          }

          if (ev.kind === 'note') {
            const arts = ev.articulations ?? []
            const orns = ev.ornaments ?? []

            // Articulation effects
            let gateRatio = 0.94
            if (arts.includes('staccatissimo')) gateRatio = 0.32
            else if (arts.includes('staccato')) gateRatio = 0.5
            else if (arts.includes('tenuto')) gateRatio = 0.99
            else if (arts.includes('marcato')) {
              gateRatio = 0.65
              vel = Math.min(1, vel * 1.32)
            }
            if (arts.includes('accent')) vel = Math.min(1, vel * 1.22)
            if (arts.includes('fermata')) evDurSec *= 1.75

            // Grace notes
            if (ev.graceNotes && ev.graceNotes.length > 0) {
              const gDur = 0.065
              ev.graceNotes.forEach((gn, gIdx) => {
                const gMidi =
                  stepToMidi(gn.step, clef, gn.accidental, {
                    keySignature: ks,
                    transposeSemitones: voice.transposeSemitones,
                  }) + ottavaShift
                notes.push({
                  voiceId: voice.id,
                  program: voice.instrumentProgram ?? 0,
                  isPercussion: Boolean(voice.isPercussion || clef === 'percussion'),
                  midi: Math.max(0, Math.min(127, gMidi)),
                  velocity: Math.max(0.15, vel * 0.85),
                  startSec: Math.max(0, evStartSec - (ev.graceNotes!.length - gIdx) * gDur),
                  durationSec: gDur * 0.95,
                  measureIndex: mIdx,
                  beatInMeasure: beatCursor,
                })
              })
            }

            const chordNotes = getEventNotes(ev)
            const isArpeggio = orns.includes('arpeggio') && chordNotes.length > 1
            const isTrill = orns.includes('trill')

            chordNotes.forEach((pNote, nIdx) => {
              const alter = resolvedAlters.get(pNote.id) ?? 0
              const midi = Math.max(
                0,
                Math.min(
                  127,
                  stepToMidi(pNote.step, clef, pNote.accidental, {
                    keySignature: ks,
                    transposeSemitones: voice.transposeSemitones,
                    resolvedAlter: alter,
                  }) + ottavaShift,
                ),
              )

              if (pNote.tieStart) {
                const { diatonic } = stepToDiatonic(pNote.step, clef)
                nextCarried.set(diatonic, alter)
              }

              const tieKey = `${voice.id}:${layer}:${midi}`
              if (pNote.tieStop && openTies.has(tieKey)) {
                const prev = openTies.get(tieKey)!
                prev.durationSec += evDurSec * (pNote.tieStart ? 1 : gateRatio)
                if (!pNote.tieStart) openTies.delete(tieKey)
                return
              }

              if (isTrill) {
                const upperMidi = Math.min(127, midi + 2)
                const trillStep = 0.075
                const count = Math.max(2, Math.floor((evDurSec * gateRatio) / trillStep))
                for (let k = 0; k < count; k++) {
                  notes.push({
                    voiceId: voice.id,
                    program: voice.instrumentProgram ?? 0,
                    isPercussion: Boolean(voice.isPercussion || clef === 'percussion'),
                    midi: k % 2 === 0 ? midi : upperMidi,
                    velocity: vel * 0.92,
                    startSec: evStartSec + k * trillStep,
                    durationSec: trillStep * 0.95,
                    measureIndex: mIdx,
                    beatInMeasure: beatCursor,
                  })
                }
                return
              }

              const arpDelay = isArpeggio ? nIdx * 0.032 : 0
              const noteEv: PlaybackNoteEvent = {
                voiceId: voice.id,
                program: voice.instrumentProgram ?? 0,
                isPercussion: Boolean(voice.isPercussion || clef === 'percussion'),
                midi,
                velocity: vel,
                startSec: evStartSec + arpDelay,
                durationSec: Math.max(0.04, evDurSec * (pNote.tieStart ? 1 : gateRatio) - arpDelay),
                measureIndex: mIdx,
                beatInMeasure: beatCursor,
              }
              notes.push(noteEv)
              if (pNote.tieStart) {
                openTies.set(tieKey, noteEv)
              } else {
                openTies.delete(tieKey)
              }
            })
          }

          beatCursor += evBeats
        }

        carriedAltersByVoice.set(carryKey, nextCarried)
      }
    }

    runningSec += measureDurSec
  }

  return {
    notes,
    segments,
    clicks,
    totalDurationSec: runningSec,
    countInDurationSec,
  }
}
