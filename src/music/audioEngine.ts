import {
  getLoadedSf2Bank,
  loadBundledSoundFont,
  scheduleSf2Note,
  type Sf2Bank,
} from './sf2Player'
import { stepToMidi } from './theory'
import { compilePlaybackTimeline, type CompiledTimeline } from './timeline'
import {
  GM_INSTRUMENTS,
  getEventBeats,
  type Accidental,
  type ClefType,
  type DotsCount,
  type Duration,
  type KeySignature,
  type ScoreSnapshot,
  type TupletInfo,
} from './types'

let sharedCtx: AudioContext | null = null

interface ActivePlaybackSession {
  stopables: Array<{ stop: (when?: number) => void }>
  gains: GainNode[]
  timers: number[]
  intervals: number[]
  rafId: number | null
  startBaseTime: number
  timeline: CompiledTimeline
  loop: boolean
  onMeasureChange?: (measureIndex: number | null) => void
  onPlayheadChange?: (pos: { measureIndex: number; beatInMeasure: number } | null) => void
  onEnded?: () => void
  replay?: () => void
}

let activePlayback: ActivePlaybackSession | null = null

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null
  if (!sharedCtx) {
    sharedCtx = new Ctx()
    // Preload bundled offline SoundFont2 in background
    void loadBundledSoundFont()
  }
  if (sharedCtx.state === 'suspended') {
    void sharedCtx.resume()
  }
  return sharedCtx
}

export function preloadAudioEngine(): Promise<boolean> {
  return loadBundledSoundFont().then((b) => b !== null)
}

const GM_FAMILY_BY_PROGRAM = new Map<number, string>(
  GM_INSTRUMENTS.map((g) => [g.program, g.family]),
)

function getInstrumentFamily(program: number, isPercussion: boolean): string {
  if (isPercussion) return 'percussion'
  const found = GM_FAMILY_BY_PROGRAM.get(program)
  if (found) return found
  if (program < 8) return 'piano'
  if (program < 24) return 'organ'
  if (program < 32) return 'guitar'
  if (program < 40) return 'bass'
  if (program < 56) return 'strings'
  if (program < 64) return 'brass'
  if (program < 80) return 'woodwind'
  return 'piano'
}

/**
 * Multi-family Web Audio fallback synthesizer used when SF2 is still loading or unavailable (e.g. unit tests).
 */
function scheduleSynthNote(
  ctx: BaseAudioContext,
  destination: AudioNode,
  params: {
    program: number
    isPercussion: boolean
    midi: number
    velocity: number
    startTime: number
    durationSec: number
  },
  session?: ActivePlaybackSession,
): void {
  const family = getInstrumentFamily(params.program, params.isPercussion)
  const peak = Math.min(0.42, Math.max(0.02, params.velocity * 0.28))

  if (family === 'percussion') {
    const dur = params.midi === 36 ? 0.22 : 0.12
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = params.midi >= 42 ? 'square' : 'sine'
    const baseFreq = params.midi === 36 ? 115 : params.midi === 38 ? 220 : 880
    osc.frequency.setValueAtTime(baseFreq, params.startTime)
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(35, baseFreq * 0.35),
      params.startTime + dur,
    )
    gain.gain.setValueAtTime(peak * 1.2, params.startTime)
    gain.gain.exponentialRampToValueAtTime(0.0001, params.startTime + dur)
    osc.connect(gain)
    gain.connect(destination)
    osc.start(params.startTime)
    osc.stop(params.startTime + dur + 0.02)
    session?.stopables.push(osc)
    session?.gains.push(gain)
    return
  }

  const freq = 440 * Math.pow(2, (params.midi - 69) / 12)
  const seconds = Math.min(6, Math.max(0.05, params.durationSec))

  const osc = ctx.createOscillator()
  const harmonic = ctx.createOscillator()
  const harmonicGain = ctx.createGain()
  const filter = ctx.createBiquadFilter()
  const gain = ctx.createGain()

  let attack = 0.012
  let cutoff = Math.min(5200, freq * 6)
  let harmRatio = 2
  let harmLevel = 0.18

  if (family === 'strings' || family === 'choir') {
    osc.type = 'sawtooth'
    harmonic.type = 'triangle'
    attack = 0.065
    cutoff = Math.min(3200, freq * 4)
    harmLevel = 0.25
  } else if (family === 'brass') {
    osc.type = 'sawtooth'
    harmonic.type = 'square'
    attack = 0.035
    cutoff = Math.min(4200, freq * 5)
    harmLevel = 0.14
  } else if (family === 'woodwind') {
    osc.type = 'triangle'
    harmonic.type = 'sine'
    harmRatio = 3
    harmLevel = 0.12
    attack = 0.03
  } else if (family === 'organ') {
    osc.type = 'sine'
    harmonic.type = 'triangle'
    harmRatio = 2
    harmLevel = 0.35
    attack = 0.01
  } else {
    // Piano / guitar / bass
    osc.type = 'triangle'
    harmonic.type = 'sine'
  }

  osc.frequency.setValueAtTime(freq, params.startTime)
  harmonic.frequency.setValueAtTime(freq * harmRatio, params.startTime)
  harmonicGain.gain.setValueAtTime(harmLevel, params.startTime)

  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(cutoff, params.startTime)
  filter.frequency.exponentialRampToValueAtTime(
    Math.max(380, freq * 2),
    params.startTime + seconds,
  )

  gain.gain.setValueAtTime(0.0001, params.startTime)
  gain.gain.linearRampToValueAtTime(peak, params.startTime + attack)
  if (family === 'strings' || family === 'organ' || family === 'woodwind' || family === 'brass' || family === 'choir') {
    gain.gain.setValueAtTime(peak * 0.88, params.startTime + Math.max(attack, seconds * 0.85))
    gain.gain.exponentialRampToValueAtTime(0.0001, params.startTime + seconds + 0.08)
  } else {
    gain.gain.exponentialRampToValueAtTime(0.0001, params.startTime + seconds + 0.06)
  }

  osc.connect(filter)
  harmonic.connect(harmonicGain)
  harmonicGain.connect(filter)
  filter.connect(gain)
  gain.connect(destination)

  osc.start(params.startTime)
  harmonic.start(params.startTime)
  osc.stop(params.startTime + seconds + 0.1)
  harmonic.stop(params.startTime + seconds + 0.1)

  if (session) {
    session.stopables.push(osc, harmonic)
    session.gains.push(gain)
  }
}

function scheduleMetronomeClick(
  ctx: BaseAudioContext,
  destination: AudioNode,
  startTime: number,
  accent: boolean,
  session?: ActivePlaybackSession,
): void {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(accent ? 1320 : 880, startTime)
  gain.gain.setValueAtTime(accent ? 0.24 : 0.14, startTime)
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.045)
  osc.connect(gain)
  gain.connect(destination)
  osc.start(startTime)
  osc.stop(startTime + 0.05)
  if (session) {
    session.stopables.push(osc)
    session.gains.push(gain)
  }
}

function scheduleNoteUnified(
  bank: Sf2Bank | null,
  ctx: BaseAudioContext,
  destination: AudioNode,
  params: {
    program: number
    isPercussion: boolean
    midi: number
    velocity: number
    startTime: number
    durationSec: number
  },
  session?: ActivePlaybackSession,
): void {
  if (bank) {
    const res = scheduleSf2Note(bank, ctx, destination, params)
    if (res) {
      session?.stopables.push(res.source)
      session?.gains.push(res.gain)
      return
    }
  }
  scheduleSynthNote(ctx, destination, params, session)
}

export function playNote(
  step: number,
  clef: ClefType,
  duration: Duration,
  accidental: Accidental | null = null,
  tempoBpm = 120,
  dots: DotsCount = 0,
  tupletOrTriplet: boolean | TupletInfo = false,
  options?: {
    keySignature?: KeySignature
    program?: number
    transposeSemitones?: number
    isPercussion?: boolean
  },
): void {
  const ctx = getAudioContext()
  if (!ctx) return

  const bpm = Math.max(30, Math.min(300, tempoBpm || 120))
  const tuplet: TupletInfo | undefined =
    typeof tupletOrTriplet === 'boolean'
      ? tupletOrTriplet
        ? { actual: 3, normal: 2 }
        : undefined
      : tupletOrTriplet

  const beats = getEventBeats({ duration, dots, tuplet })
  const seconds = Math.min(3.2, Math.max(0.08, (beats * 60) / bpm))
  const midi = stepToMidi(step, clef, accidental, {
    keySignature: options?.keySignature,
    transposeSemitones: options?.transposeSemitones,
  })

  scheduleNoteUnified(getLoadedSf2Bank(), ctx, ctx.destination, {
    program: options?.program ?? 0,
    isPercussion: Boolean(options?.isPercussion || clef === 'percussion'),
    midi,
    velocity: 0.72,
    startTime: ctx.currentTime,
    durationSec: seconds,
  })
}

export function playMidiPreview(midi: number, program = 0, velocity = 0.75, durationSec = 0.45): void {
  const ctx = getAudioContext()
  if (!ctx) return
  scheduleNoteUnified(getLoadedSf2Bank(), ctx, ctx.destination, {
    program,
    isPercussion: false,
    midi,
    velocity,
    startTime: ctx.currentTime,
    durationSec,
  })
}

export function stopScorePlayback(): boolean {
  if (!activePlayback) return false
  const session = activePlayback
  activePlayback = null

  if (session.rafId !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(session.rafId)
  }
  for (const timer of session.timers) {
    window.clearTimeout(timer)
  }
  for (const iv of session.intervals) {
    window.clearInterval(iv)
  }
  const now = sharedCtx?.currentTime ?? 0
  for (const g of session.gains) {
    try {
      g.gain.cancelScheduledValues(now)
      g.gain.setTargetAtTime(0.0001, now, 0.015)
    } catch {
      // Ignore disposed nodes
    }
  }
  for (const s of session.stopables) {
    try {
      s.stop(now + 0.04)
    } catch {
      // Ignore already stopped sources
    }
  }
  session.onPlayheadChange?.(null)
  session.onMeasureChange?.(null)
  session.onEnded?.()
  return true
}

export function isScorePlaying(): boolean {
  return activePlayback !== null
}

export interface PlayScoreRequest {
  snapshot: ScoreSnapshot
  tempoBpm?: number
  fromMeasure?: number
  toMeasure?: number
  voiceIds?: string[]
  metronome?: boolean
  countIn?: boolean
  loop?: boolean
  onMeasureChange?: (measureIndex: number | null) => void
  onPlayheadChange?: (pos: { measureIndex: number; beatInMeasure: number } | null) => void
  onEnded?: () => void
}

export function playScoreSnapshot(params: PlayScoreRequest): {
  started: boolean
  fromMeasure: number
  toMeasure: number
  tempoBpm: number
  voiceCount: number
  estimatedDurationSec: number
  message: string
} {
  stopScorePlayback()

  const ctx = getAudioContext()
  const bpm = Math.max(30, Math.min(300, params.tempoBpm ?? (Number(params.snapshot.tempo) || 120)))
  if (!ctx) {
    return {
      started: false,
      fromMeasure: 0,
      toMeasure: 0,
      tempoBpm: bpm,
      voiceCount: 0,
      estimatedDurationSec: 0,
      message: 'Web Audio API non disponibile in questo ambiente.',
    }
  }

  const timeline = compilePlaybackTimeline(params.snapshot, {
    fromMeasure: params.fromMeasure,
    toMeasure: params.toMeasure,
    voiceIds: params.voiceIds,
    tempoBpm: bpm,
    metronome: params.metronome,
    countIn: params.countIn,
  })

  if (timeline.segments.length === 0) {
    return {
      started: false,
      fromMeasure: params.fromMeasure ?? 0,
      toMeasure: params.toMeasure ?? 0,
      tempoBpm: bpm,
      voiceCount: params.snapshot.voices.length,
      estimatedDurationSec: 0,
      message: 'Nessuna nota presente nello spartito da riprodurre.',
    }
  }

  const bank = getLoadedSf2Bank()
  const startBase = ctx.currentTime + 0.06

  // Build per-voice mixer channels (Gain + StereoPanner)
  const masterGain = ctx.createGain()
  const voiceCount = Math.max(1, params.snapshot.voices.length)
  masterGain.gain.setValueAtTime(Math.min(1, 1.15 / Math.sqrt(voiceCount)), startBase)
  masterGain.connect(ctx.destination)

  const voiceBuses = new Map<string, AudioNode>()
  for (const v of params.snapshot.voices) {
    const vGain = ctx.createGain()
    vGain.gain.setValueAtTime(v.volume ?? 0.85, startBase)
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner()
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, v.pan ?? 0)), startBase)
      vGain.connect(panner)
      panner.connect(masterGain)
    } else {
      vGain.connect(masterGain)
    }
    voiceBuses.set(v.id, vGain)
  }

  const session: ActivePlaybackSession = {
    stopables: [],
    gains: [masterGain],
    timers: [],
    intervals: [],
    rafId: null,
    startBaseTime: startBase,
    timeline,
    loop: Boolean(params.loop),
    onMeasureChange: params.onMeasureChange,
    onPlayheadChange: params.onPlayheadChange,
    onEnded: params.onEnded,
  }
  activePlayback = session

  // Lookahead scheduler: schedule notes & clicks in 2.0s windows so long scores start
  // instantaneously without creating thousands of Web Audio nodes upfront.
  const sortedNotes = [...timeline.notes].sort((a, b) => a.startSec - b.startSec)
  const sortedClicks = [...timeline.clicks].sort((a, b) => a.startSec - b.startSec)
  const LOOKAHEAD_SEC = 2.0
  let noteCursor = 0
  let clickCursor = 0

  const scheduleWindow = () => {
    if (activePlayback !== session) return
    const currentBank = getLoadedSf2Bank() ?? bank
    const horizonSec = Math.max(0, ctx.currentTime - startBase) + LOOKAHEAD_SEC
    while (noteCursor < sortedNotes.length && sortedNotes[noteCursor].startSec <= horizonSec) {
      const n = sortedNotes[noteCursor++]
      const bus = voiceBuses.get(n.voiceId) ?? masterGain
      scheduleNoteUnified(
        currentBank,
        ctx,
        bus,
        {
          program: n.program,
          isPercussion: n.isPercussion,
          midi: n.midi,
          velocity: n.velocity,
          startTime: startBase + n.startSec,
          durationSec: n.durationSec,
        },
        session,
      )
    }
    while (clickCursor < sortedClicks.length && sortedClicks[clickCursor].startSec <= horizonSec) {
      const c = sortedClicks[clickCursor++]
      scheduleMetronomeClick(ctx, ctx.destination, startBase + c.startSec, c.accent, session)
    }
    // Keep stopables/gains bounded during very long playback sessions
    if (session.stopables.length > 400) {
      session.stopables.splice(0, session.stopables.length - 250)
    }
    if (session.gains.length > 400) {
      session.gains.splice(1, session.gains.length - 251)
    }
  }

  scheduleWindow()
  if (
    (noteCursor < sortedNotes.length || clickCursor < sortedClicks.length) &&
    typeof window !== 'undefined'
  ) {
    const iv = window.setInterval(scheduleWindow, 250)
    session.intervals.push(iv)
  }

  // Smooth 60fps playhead animation loop synced to AudioContext.currentTime with O(1) segment cursor
  let lastReportedMeasure: number | null = null
  let segCursor = 0
  const segments = timeline.segments
  const tickPlayhead = () => {
    if (activePlayback !== session) return
    const elapsed = ctx.currentTime - startBase
    if (elapsed >= 0 && elapsed <= timeline.totalDurationSec && segments.length > 0) {
      while (segCursor + 1 < segments.length && elapsed >= segments[segCursor].endSec) {
        segCursor++
      }
      if (elapsed < segments[segCursor].startSec) {
        segCursor = 0
        while (segCursor + 1 < segments.length && elapsed >= segments[segCursor].endSec) {
          segCursor++
        }
      }
      const seg = segments[segCursor]
      if (seg && elapsed >= seg.startSec && elapsed < seg.endSec) {
        const ratio = (elapsed - seg.startSec) / Math.max(0.001, seg.endSec - seg.startSec)
        const beatInMeasure = Math.max(0, Math.min(seg.capacityBeats, ratio * seg.capacityBeats))
        params.onPlayheadChange?.({
          measureIndex: seg.measureIndex,
          beatInMeasure,
        })
        if (lastReportedMeasure !== seg.measureIndex) {
          lastReportedMeasure = seg.measureIndex
          params.onMeasureChange?.(seg.measureIndex)
        }
      }
    }
    session.rafId = window.requestAnimationFrame(tickPlayhead)
  }
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    session.rafId = window.requestAnimationFrame(tickPlayhead)
  }

  const endTimer = window.setTimeout(() => {
    if (activePlayback !== session) return
    for (const iv of session.intervals) window.clearInterval(iv)
    if (session.loop) {
      playScoreSnapshot({ ...params, countIn: false })
      return
    }
    if (session.rafId !== null) window.cancelAnimationFrame(session.rafId)
    activePlayback = null
    params.onPlayheadChange?.(null)
    params.onMeasureChange?.(null)
    params.onEnded?.()
  }, Math.max(120, Math.round((timeline.totalDurationSec + 0.16) * 1000)))
  session.timers.push(endTimer)

  const firstM = timeline.segments[0].measureIndex
  const lastM = timeline.segments[timeline.segments.length - 1].measureIndex
  return {
    started: true,
    fromMeasure: firstM,
    toMeasure: lastM,
    tempoBpm: bpm,
    voiceCount: params.snapshot.voices.length,
    estimatedDurationSec: Math.round(timeline.totalDurationSec * 10) / 10,
    message: `Riproduzione avviata: battute ${firstM + 1}–${lastM + 1} (${bpm} BPM).`,
  }
}

export function playPreviewSequence(
  clef: ClefType,
  notes: Array<{
    step: number
    duration: Duration
    accidental?: Accidental | null
    dots?: DotsCount
    tuplet?: TupletInfo
  }>,
  tempoBpm = 120,
): { played: number; estimatedDurationSec: number } {
  const ctx = getAudioContext()
  if (!ctx || notes.length === 0) {
    return { played: 0, estimatedDurationSec: 0 }
  }

  const bpm = Math.max(30, Math.min(300, tempoBpm || 120))
  const secPerBeat = 60 / bpm
  let cursor = 0
  const startBase = ctx.currentTime + 0.04
  const bank = getLoadedSf2Bank()

  for (const n of notes) {
    const durSec = getEventBeats(n) * secPerBeat
    const midi = stepToMidi(n.step, clef, n.accidental ?? null)
    scheduleNoteUnified(bank, ctx, ctx.destination, {
      program: 0,
      isPercussion: clef === 'percussion',
      midi,
      velocity: 0.72,
      startTime: startBase + cursor,
      durationSec: durSec * 0.92,
    })
    cursor += durSec
  }

  return {
    played: notes.length,
    estimatedDurationSec: Math.round(cursor * 10) / 10,
  }
}

/**
 * Renders the full score offline via OfflineAudioContext for WAV export.
 */
export async function renderScoreToAudioBuffer(
  snapshot: ScoreSnapshot,
  sampleRate = 44100,
): Promise<AudioBuffer> {
  const bank = await loadBundledSoundFont()
  const timeline = compilePlaybackTimeline(snapshot, { metronome: false, countIn: false })
  const totalSec = Math.max(0.5, timeline.totalDurationSec + 1.0)
  const offline = new OfflineAudioContext(2, Math.ceil(totalSec * sampleRate), sampleRate)

  const masterGain = offline.createGain()
  const voiceCount = Math.max(1, snapshot.voices.length)
  masterGain.gain.setValueAtTime(Math.min(1, 1.15 / Math.sqrt(voiceCount)), 0)
  masterGain.connect(offline.destination)

  const voiceBuses = new Map<string, AudioNode>()
  for (const v of snapshot.voices) {
    const vGain = offline.createGain()
    vGain.gain.setValueAtTime(v.volume ?? 0.85, 0)
    if (typeof offline.createStereoPanner === 'function') {
      const panner = offline.createStereoPanner()
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, v.pan ?? 0)), 0)
      vGain.connect(panner)
      panner.connect(masterGain)
    } else {
      vGain.connect(masterGain)
    }
    voiceBuses.set(v.id, vGain)
  }

  for (const n of timeline.notes) {
    const bus = voiceBuses.get(n.voiceId) ?? masterGain
    scheduleNoteUnified(bank, offline, bus, {
      program: n.program,
      isPercussion: n.isPercussion,
      midi: n.midi,
      velocity: n.velocity,
      startTime: 0.04 + n.startSec,
      durationSec: n.durationSec,
    })
  }

  return offline.startRendering()
}
