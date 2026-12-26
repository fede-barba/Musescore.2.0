import {
  ACCIDENTAL_META,
  CLEF_META,
  DEFAULT_KEY_SIGNATURE,
  DEFAULT_TIME_SIGNATURE,
  DURATION_META,
  DURATION_ORDER,
  MAX_STEP,
  MIN_STEP,
  computeTotalMeasures,
  getEventBeats,
  getEventNotes,
  measureKey,
  normalizeNoteEvent,
  type Accidental,
  type ClefType,
  type Duration,
  type KeySignature,
  type LayerIndex,
  type NoteScoreEvent,
  type PitchNote,
  type RestScoreEvent,
  type ScoreEvent,
  type ScoreSnapshot,
  type TimeSignature,
} from './types'

/** Semitone offsets from C for diatonic scale degree: C=0, D=1, E=2, F=3, G=4, A=5, B=6 */
export const DIATONIC_TO_SEMITONE = [0, 2, 4, 5, 7, 9, 11] as const

/** Order of sharps by diatonic degree: F, C, G, D, A, E, B */
export const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6] as const

/** Order of flats by diatonic degree: B, E, A, D, G, C, F */
export const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3] as const

/** Standard staff steps for key signature glyphs in each clef */
const SHARP_STEPS_BY_CLEF: Record<ClefType, readonly number[]> = {
  treble: [4, 1, 5, 2, -1, 3, 0],
  treble8va: [4, 1, 5, 2, -1, 3, 0],
  treble8vb: [4, 1, 5, 2, -1, 3, 0],
  alto: [3, 0, 4, 1, -2, 2, -1],
  tenor: [-2, 2, -1, 3, 0, 4, 1],
  bass: [2, -1, 3, 0, -3, 1, -2],
  bass8vb: [2, -1, 3, 0, -3, 1, -2],
  percussion: [],
}

const FLAT_STEPS_BY_CLEF: Record<ClefType, readonly number[]> = {
  treble: [0, 3, -1, 2, -2, 1, -3],
  treble8va: [0, 3, -1, 2, -2, 1, -3],
  treble8vb: [0, 3, -1, 2, -2, 1, -3],
  alto: [-1, 2, -2, 1, -3, 0, -4],
  tenor: [1, 4, 0, 3, -1, 2, -2],
  bass: [-2, 1, -3, 0, -4, -1, -5],
  bass8vb: [-2, 1, -3, 0, -4, -1, -5],
  percussion: [],
}

export const KEY_SIGNATURE_LABELS: Record<KeySignature, string> = {
  [-7]: 'Do♭ magg. / La♭ min. (7♭)',
  [-6]: 'Sol♭ magg. / Mi♭ min. (6♭)',
  [-5]: 'Re♭ magg. / Si♭ min. (5♭)',
  [-4]: 'La♭ magg. / Fa min. (4♭)',
  [-3]: 'Mi♭ magg. / Do min. (3♭)',
  [-2]: 'Si♭ magg. / Sol min. (2♭)',
  [-1]: 'Fa magg. / Re min. (1♭)',
  [0]: 'Do magg. / La min.',
  [1]: 'Sol magg. / Mi min. (1♯)',
  [2]: 'Re magg. / Si min. (2♯)',
  [3]: 'La magg. / Fa♯ min. (3♯)',
  [4]: 'Mi magg. / Do♯ min. (4♯)',
  [5]: 'Si magg. / Sol♯ min. (5♯)',
  [6]: 'Fa♯ magg. / Re♯ min. (6♯)',
  [7]: 'Do♯ magg. / La♯ min. (7♯)',
}

/** Precomputed immutable alteration tables for all 15 key signatures (-7..+7) */
const KEY_SIG_ALTER_CACHE: Record<number, readonly number[]> = (() => {
  const table: Record<number, readonly number[]> = {}
  for (let fifths = -7; fifths <= 7; fifths++) {
    const alters = [0, 0, 0, 0, 0, 0, 0]
    if (fifths > 0) {
      for (let i = 0; i < fifths; i++) alters[SHARP_ORDER[i]] = 1
    } else if (fifths < 0) {
      for (let i = 0; i < -fifths; i++) alters[FLAT_ORDER[i]] = -1
    }
    table[fifths] = alters
  }
  return table
})()

/**
 * Returns a map from diatonic degree (0=C .. 6=B) to semitone alteration (-1, 0, +1)
 * implied by the given key signature.
 */
export function getKeySignatureAlterMap(fifths: KeySignature): readonly number[] {
  const clamped = Math.max(-7, Math.min(7, fifths | 0))
  return KEY_SIG_ALTER_CACHE[clamped]
}

/**
 * Returns the staff steps and accidental kind to draw for a key signature in a given clef.
 */
export function getKeySignatureGlyphPositions(
  fifths: KeySignature,
  clef: ClefType,
): { accidental: 'sharp' | 'flat'; steps: number[] } | null {
  if (fifths === 0 || clef === 'percussion') return null
  if (fifths > 0) {
    return {
      accidental: 'sharp',
      steps: SHARP_STEPS_BY_CLEF[clef].slice(0, Math.min(7, fifths)),
    }
  }
  return {
    accidental: 'flat',
    steps: FLAT_STEPS_BY_CLEF[clef].slice(0, Math.min(7, -fifths)),
  }
}

export function stepToDiatonic(step: number, clef: ClefType): {
  diatonic: number
  octave: number
  degree: number
} {
  const diatonic = CLEF_META[clef].middleLineDiatonic + step
  const octave = Math.floor(diatonic / 7)
  const degree = ((diatonic % 7) + 7) % 7
  return { diatonic, octave, degree }
}

export function accidentalToSemitones(acc: Accidental | null | undefined): number {
  if (!acc) return 0
  return ACCIDENTAL_META[acc].semitones
}

export function semitonesToAccidental(alter: number): Accidental | null {
  if (alter === -2) return 'doubleFlat'
  if (alter === -1) return 'flat'
  if (alter === 1) return 'sharp'
  if (alter === 2) return 'doubleSharp'
  return null
}

/**
 * Convert staff diatonic step to sounding MIDI note number.
 * Uses explicit accidental if provided, otherwise falls back to key signature alteration.
 */
export function stepToMidi(
  step: number,
  clef: ClefType,
  accidental: Accidental | null = null,
  options?: {
    keySignature?: KeySignature
    transposeSemitones?: number
    /** If provided, overrides keySignature + accidental with an exact resolved semitone alter (-2..+2) */
    resolvedAlter?: number
  },
): number {
  if (clef === 'percussion') {
    // Standard GM percussion mapping by staff step
    const percMap: Record<number, number> = {
      [-3]: 36, // Bass drum
      [-1]: 38, // Acoustic snare
      [0]: 38,  // Snare
      [1]: 47,  // Low-mid tom
      [2]: 48,  // Hi-mid tom
      [3]: 50,  // High tom
      [4]: 42,  // Closed hi-hat
      [5]: 49,  // Crash cymbal
      [6]: 51,  // Ride cymbal
    }
    return percMap[step] ?? Math.max(35, Math.min(81, 38 + step * 2))
  }

  const { octave, degree } = stepToDiatonic(step, clef)
  let alter: number
  if (options?.resolvedAlter !== undefined) {
    alter = options.resolvedAlter
  } else if (accidental !== null) {
    alter = accidentalToSemitones(accidental)
  } else {
    const keyMap = getKeySignatureAlterMap(options?.keySignature ?? 0)
    alter = keyMap[degree]
  }

  const midi =
    (octave + 1) * 12 +
    DIATONIC_TO_SEMITONE[degree] +
    alter +
    CLEF_META[clef].octaveShiftSemitones +
    (options?.transposeSemitones ?? 0)

  return Math.max(0, Math.min(127, midi))
}

/**
 * Resolves the effective sounding alteration (-2..+2) for every PitchNote in a measure,
 * accounting for key signature, in-measure accidental persistence per exact diatonic pitch
 * (degree + octave), and optional tied alterations carried from the previous measure.
 */
export function resolveMeasureAccidentals(
  events: ScoreEvent[],
  clef: ClefType,
  keySignature: KeySignature = 0,
  carriedTiedAlters?: Map<number, number>,
): Map<string, number> {
  const keyMap = getKeySignatureAlterMap(keySignature)
  // Maps exact diatonic index -> active semitone alter in this measure
  const activeAlters = new Map<number, number>()
  const result = new Map<string, number>()

  for (const ev of events) {
    if (ev.kind !== 'note') continue
    const notes = getEventNotes(ev)
    for (const note of notes) {
      const { diatonic, degree } = stepToDiatonic(note.step, clef)
      let alter: number
      if (note.accidental !== null) {
        alter = accidentalToSemitones(note.accidental)
        activeAlters.set(diatonic, alter)
      } else if (activeAlters.has(diatonic)) {
        alter = activeAlters.get(diatonic)!
      } else if (note.tieStop && carriedTiedAlters?.has(diatonic)) {
        alter = carriedTiedAlters.get(diatonic)!
      } else {
        alter = keyMap[degree]
      }
      result.set(note.id, alter)
    }
  }
  return result
}

/**
 * Chromatically transposes a single pitch by `semitones` and chooses clean enharmonic spelling
 * biased toward the target key signature (sharps for fifths >= 0, flats for fifths < 0).
 */
export function transposePitchChromatic(
  step: number,
  accidental: Accidental | null,
  clef: ClefType,
  semitones: number,
  sourceKey: KeySignature = 0,
  targetKey: KeySignature = sourceKey,
): { step: number; accidental: Accidental | null } {
  const midi = stepToMidi(step, clef, accidental, { keySignature: sourceKey })
  const targetMidi = Math.max(12, Math.min(115, midi + semitones)) - CLEF_META[clef].octaveShiftSemitones
  const pitchClass = ((targetMidi % 12) + 12) % 12
  const octave = Math.floor(targetMidi / 12) - 1
  const keyMap = getKeySignatureAlterMap(targetKey)
  const preferFlats = targetKey < 0

  // First try exact diatonic match in target key (requires no explicit accidental)
  for (let deg = 0; deg < 7; deg++) {
    const pc = (DIATONIC_TO_SEMITONE[deg] + keyMap[deg] + 12) % 12
    if (pc === pitchClass) {
      const diatonic = octave * 7 + deg
      const newStep = Math.max(
        MIN_STEP,
        Math.min(MAX_STEP, diatonic - CLEF_META[clef].middleLineDiatonic),
      )
      return { step: newStep, accidental: null }
    }
  }

  // Otherwise pick sharp or flat spelling according to key bias
  const sharpTable: Array<[number, Accidental | null]> = [
    [0, null], [0, 'sharp'], [1, null], [1, 'sharp'], [2, null],
    [3, null], [3, 'sharp'], [4, null], [4, 'sharp'], [5, null],
    [5, 'sharp'], [6, null],
  ]
  const flatTable: Array<[number, Accidental | null]> = [
    [0, null], [1, 'flat'], [1, null], [2, 'flat'], [2, null],
    [3, null], [4, 'flat'], [4, null], [5, 'flat'], [5, null],
    [6, 'flat'], [6, null],
  ]

  const [deg, rawAcc] = (preferFlats ? flatTable : sharpTable)[pitchClass]
  const diatonic = octave * 7 + deg
  const newStep = Math.max(
    MIN_STEP,
    Math.min(MAX_STEP, diatonic - CLEF_META[clef].middleLineDiatonic),
  )
  const neededAlter = accidentalToSemitones(rawAcc)
  const keyAlter = keyMap[deg]
  const finalAcc: Accidental | null =
    neededAlter === keyAlter
      ? null
      : neededAlter === 0
        ? 'natural'
        : semitonesToAccidental(neededAlter)

  return { step: newStep, accidental: finalAcc }
}

/**
 * Respells a pitch enharmonically (e.g. C# -> Db, Fb -> E, E# -> F).
 */
export function respellEnharmonic(
  step: number,
  accidental: Accidental | null,
  clef: ClefType,
  keySignature: KeySignature = 0,
): { step: number; accidental: Accidental | null } {
  const { diatonic, degree } = stepToDiatonic(step, clef)
  const keyMap = getKeySignatureAlterMap(keySignature)
  const currentAlter =
    accidental !== null ? accidentalToSemitones(accidental) : keyMap[degree]
  const targetMidi =
    (Math.floor(diatonic / 7) + 1) * 12 + DIATONIC_TO_SEMITONE[degree] + currentAlter

  // Try +1 diatonic step first, then -1 diatonic step
  for (const delta of [1, -1]) {
    const candDiatonic = diatonic + delta
    const candOctave = Math.floor(candDiatonic / 7)
    const candDeg = ((candDiatonic % 7) + 7) % 7
    const baseMidi = (candOctave + 1) * 12 + DIATONIC_TO_SEMITONE[candDeg]
    const diff = targetMidi - baseMidi
    if (diff >= -2 && diff <= 2) {
      const candStep = Math.max(
        MIN_STEP,
        Math.min(MAX_STEP, candDiatonic - CLEF_META[clef].middleLineDiatonic),
      )
      const candAcc: Accidental | null =
        diff === keyMap[candDeg]
          ? null
          : diff === 0
            ? 'natural'
            : semitonesToAccidental(diff)
      return { step: candStep, accidental: candAcc }
    }
  }
  return { step, accidental }
}

/** Capacity of a time signature in quarter-note beats. */
export function timeSignatureToQuarterBeats(ts: TimeSignature): number {
  return (ts.numerator * 4) / ts.denominator
}

export function getEffectiveTimeSignature(
  snapshot: Pick<ScoreSnapshot, 'timeSignature' | 'measureMeta'>,
  measureIndex: number,
): TimeSignature {
  let active = snapshot.timeSignature ?? DEFAULT_TIME_SIGNATURE
  const meta = snapshot.measureMeta
  if (!meta) return active
  let bestM = -1
  for (const k in meta) {
    const ts = meta[k]?.timeSignature
    if (!ts) continue
    const m = Number(k)
    if (m <= measureIndex && m > bestM) {
      bestM = m
      active = ts
    }
  }
  return active
}

export function getEffectiveKeySignature(
  snapshot: Pick<ScoreSnapshot, 'keySignature' | 'measureMeta'>,
  measureIndex: number,
): KeySignature {
  let active = snapshot.keySignature ?? DEFAULT_KEY_SIGNATURE
  const meta = snapshot.measureMeta
  if (!meta) return active
  let bestM = -1
  for (const k in meta) {
    const ks = meta[k]?.keySignature
    if (ks === undefined) continue
    const m = Number(k)
    if (m <= measureIndex && m > bestM) {
      bestM = m
      active = ks
    }
  }
  return active
}

export function getEffectiveClef(
  snapshot: Pick<ScoreSnapshot, 'voices' | 'staffMeasureMeta'>,
  voiceId: string,
  measureIndex: number,
): ClefType {
  const voice = snapshot.voices.find((v) => v.id === voiceId)
  let active: ClefType = voice?.clef ?? 'treble'
  const smm = snapshot.staffMeasureMeta
  if (!smm) return active
  const prefix = `${voiceId}:`
  let bestM = -1
  for (const k in smm) {
    if (!k.startsWith(prefix)) continue
    const ch = smm[k]?.clefChange
    if (!ch) continue
    const m = Number(k.slice(prefix.length))
    if (m <= measureIndex && m > bestM) {
      bestM = m
      active = ch
    }
  }
  return active
}

export function getMeasureCapacityBeats(
  snapshot: Pick<ScoreSnapshot, 'timeSignature' | 'measureMeta'>,
  measureIndex: number,
): number {
  const pickup = snapshot.measureMeta?.[measureIndex]?.pickupBeats
  if (pickup !== undefined && pickup > 0) return pickup
  const ts = getEffectiveTimeSignature(snapshot, measureIndex)
  return timeSignatureToQuarterBeats(ts)
}

/**
 * Decomposes a beat duration into standard rest durations (largest first).
 */
export function beatsToRestDurations(
  beats: number,
): Array<{ duration: Duration; dots: 0 | 1 }> {
  const out: Array<{ duration: Duration; dots: 0 | 1 }> = []
  let rem = Math.round(beats * 10000) / 10000
  const candidates: Array<{ duration: Duration; dots: 0 | 1; val: number }> = []

  for (const dur of [...DURATION_ORDER].reverse()) {
    const base = DURATION_META[dur].beats
    if (dur !== 'breve') {
      candidates.push({ duration: dur, dots: 1, val: base * 1.5 })
    }
    candidates.push({ duration: dur, dots: 0, val: base })
  }
  candidates.sort((a, b) => b.val - a.val)

  let guard = 0
  while (rem > 0.05 && guard++ < 16) {
    const match = candidates.find((c) => c.val <= rem + 0.0005)
    if (!match) break
    out.push({ duration: match.duration, dots: match.dots })
    rem = Math.round((rem - match.val) * 10000) / 10000
  }
  return out
}

/**
 * Fills remaining beats of a measure with rests if underfull.
 */
export function autoFillMeasureWithRests(
  events: ScoreEvent[],
  capacityBeats: number,
): ScoreEvent[] {
  const used = events.reduce((acc, ev) => acc + getEventBeats(ev), 0)
  const remaining = capacityBeats - used
  if (remaining <= 0.05) return events
  const restSpecs = beatsToRestDurations(remaining)
  const added: ScoreEvent[] = restSpecs.map((spec, idx) => ({
    id: `rest-fill-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    kind: 'rest',
    duration: spec.duration,
    dots: spec.dots,
  }))
  return [...events, ...added]
}

/**
 * Splits a note event across a barline when its duration exceeds remaining beats in the current measure.
 * Returns [inCurrentMeasure, overflowForNextMeasure | null].
 */
export function splitNoteAcrossBarline(
  event: NoteScoreEvent,
  remainingBeats: number,
): [NoteScoreEvent, NoteScoreEvent | null] {
  const total = getEventBeats(event)
  if (total <= remainingBeats + 0.005 || remainingBeats < 0.0625) {
    return [normalizeNoteEvent(event), null]
  }
  const part1Spec = beatsToRestDurations(remainingBeats)[0]
  const overflowBeats = Math.max(0.0625, total - (part1Spec ? DURATION_META[part1Spec.duration].beats * (part1Spec.dots === 1 ? 1.5 : 1) : remainingBeats))
  const part2Spec = beatsToRestDurations(overflowBeats)[0]
  if (!part1Spec || !part2Spec) {
    return [normalizeNoteEvent(event), null]
  }

  const baseNotes = getEventNotes(event)
  const firstNotes: PitchNote[] = baseNotes.map((n) => ({
    ...n,
    tieStart: true,
  }))
  const secondNotes: PitchNote[] = baseNotes.map((n, i) => ({
    ...n,
    id: `${event.id}-tie-${i}`,
    accidental: null,
    tieStart: false,
    tieStop: true,
  }))

  const first: NoteScoreEvent = normalizeNoteEvent({
    ...event,
    duration: part1Spec.duration,
    dots: part1Spec.dots,
    tuplet: undefined,
    notes: firstNotes,
  })
  const second: NoteScoreEvent = normalizeNoteEvent({
    ...event,
    id: `${event.id}-cont`,
    duration: part2Spec.duration,
    dots: part2Spec.dots,
    tuplet: undefined,
    notes: secondNotes,
    graceNotes: undefined,
    lyrics: undefined,
  })
  return [first, second]
}

export function getActiveLayersInMeasure(
  measures: Record<string, ScoreEvent[]>,
  voiceId: string,
  measureIndex: number,
): LayerIndex[] {
  const layers: LayerIndex[] = []
  for (const l of [1, 2, 3, 4] as const) {
    const list = measures[measureKey(voiceId, measureIndex, l)]
    if (list && list.length > 0) layers.push(l)
  }
  return layers
}

const BEAT_EPS = 0.005

function getLayerUsedBeats(
  measures: Record<string, ScoreEvent[]>,
  voiceId: string,
  measureIndex: number,
  layer: LayerIndex,
): number {
  const list = measures[measureKey(voiceId, measureIndex, layer)]
  if (!list || list.length === 0) return 0
  return list.reduce((sum, ev) => sum + getEventBeats(ev), 0)
}

function ensurePageCountForMeasure(
  pageCount: number,
  voiceCount: number,
  measureIndex: number,
): number {
  let pages = Math.max(1, pageCount)
  const voices = Math.max(1, voiceCount)
  while (measureIndex >= computeTotalMeasures(pages, voices)) {
    pages += 1
  }
  return pages
}

export interface InsertEventResult {
  snapshot: ScoreSnapshot
  measureIndex: number
  eventId: string
  key: string
  advancedMeasure: boolean
  splitAcrossBarline: boolean
}

/**
 * Inserts a note or rest into a voice/layer while strictly enforcing each measure's beat capacity:
 * - If the target measure is full, automatically advances to the next measure with available beats
 *   (expanding `pageCount` when needed).
 * - If the event exceeds the remaining beats in the target measure, splits it cleanly across
 *   barlines (with ties for notes) without overflowing any measure.
 * - Tuplets are never split across a barline; if they don't fit, they advance to the next measure.
 */
export function insertEventIntoScore(
  snapshot: ScoreSnapshot,
  voiceId: string,
  startMeasureIndex: number,
  layer: LayerIndex,
  event: ScoreEvent,
): InsertEventResult {
  const evBeats = getEventBeats(event)
  const isTuplet = Boolean(event.tuplet)
  const startIdx = Math.max(0, Math.floor(startMeasureIndex))

  // 1. Find the first measure >= startIdx that can accept this event
  let targetMeasure = startIdx
  for (let guard = 0; guard < 256; guard++) {
    const cap = getMeasureCapacityBeats(snapshot, targetMeasure)
    const used = getLayerUsedBeats(snapshot.measures, voiceId, targetMeasure, layer)
    const remaining = cap - used

    if (isTuplet) {
      if (remaining >= evBeats - BEAT_EPS || (used <= BEAT_EPS && evBeats > cap)) {
        break
      }
    } else if (remaining > BEAT_EPS) {
      break
    }
    targetMeasure += 1
  }

  const targetKey = measureKey(voiceId, targetMeasure, layer)
  const targetCap = getMeasureCapacityBeats(snapshot, targetMeasure)
  const targetList = snapshot.measures[targetKey] ?? []
  const targetUsed = targetList.reduce((sum, ev) => sum + getEventBeats(ev), 0)
  const targetRemaining = Math.max(0, targetCap - targetUsed)

  // 2. Event fits completely in targetMeasure (or indivisible tuplet on empty measure)
  if (evBeats <= targetRemaining + BEAT_EPS || isTuplet) {
    const nextPageCount = ensurePageCountForMeasure(
      snapshot.pageCount,
      snapshot.voices.length,
      targetMeasure,
    )
    return {
      snapshot: {
        ...snapshot,
        pageCount: nextPageCount,
        measures: {
          ...snapshot.measures,
          [targetKey]: [...targetList, event],
        },
      },
      measureIndex: targetMeasure,
      eventId: event.id,
      key: targetKey,
      advancedMeasure: targetMeasure !== startIdx,
      splitAcrossBarline: false,
    }
  }

  // 3. Event exceeds remaining beats -> split cleanly across barline(s) without overflowing
  const nextMeasures: Record<string, ScoreEvent[]> = { ...snapshot.measures }
  let beatsLeft = Math.round(evBeats * 10000) / 10000
  let curMeasure = targetMeasure
  let isFirstPiece = true
  let lastMeasure = targetMeasure
  let lastEventId = event.id
  let lastKey = targetKey

  for (let stepGuard = 0; stepGuard < 8 && beatsLeft > BEAT_EPS; stepGuard++) {
    const curKey = measureKey(voiceId, curMeasure, layer)
    const curList = nextMeasures[curKey] ?? []
    const curCap = getMeasureCapacityBeats(snapshot, curMeasure)
    const curUsed = curList.reduce((sum, ev) => sum + getEventBeats(ev), 0)
    const curRem = Math.max(0, Math.round((curCap - curUsed) * 10000) / 10000)

    if (curRem <= BEAT_EPS) {
      break
    }

    const sliceTarget = Math.min(beatsLeft, curRem)
    const specs = beatsToRestDurations(sliceTarget)
    if (specs.length === 0) break

    const takenBeats = specs.reduce(
      (sum, spec) => sum + DURATION_META[spec.duration].beats * (spec.dots === 1 ? 1.5 : 1),
      0,
    )
    const remainingAfter = Math.round((beatsLeft - takenBeats) * 10000) / 10000
    const nextCap = getMeasureCapacityBeats(snapshot, curMeasure + 1)
    const nextUsed = getLayerUsedBeats(nextMeasures, voiceId, curMeasure + 1, layer)
    const canContinue = remainingAfter > BEAT_EPS && nextCap - nextUsed > BEAT_EPS

    const created: ScoreEvent[] = specs.map((spec, idx) => {
      const firstOverall = isFirstPiece && idx === 0
      const pieceId = firstOverall ? event.id : `${event.id}-p${curMeasure}-${idx}`
      if (event.kind === 'rest') {
        const restEv: RestScoreEvent = {
          id: pieceId,
          kind: 'rest',
          duration: spec.duration,
          dots: spec.dots,
        }
        return restEv
      }

      const baseNotes = getEventNotes(event)
      const hasTieForward = idx < specs.length - 1 || canContinue
      const hasTieBack = !firstOverall
      const notes: PitchNote[] = baseNotes.map((n, nIdx) => ({
        ...n,
        id: firstOverall ? n.id : `${pieceId}-n${nIdx}`,
        accidental: firstOverall ? n.accidental : null,
        tieStart: hasTieForward || Boolean(n.tieStart && !canContinue && idx === specs.length - 1),
        tieStop: hasTieBack || Boolean(firstOverall && n.tieStop),
      }))

      return normalizeNoteEvent({
        ...event,
        id: pieceId,
        duration: spec.duration,
        dots: spec.dots,
        tuplet: undefined,
        notes,
        graceNotes: firstOverall ? event.graceNotes : undefined,
        lyrics: firstOverall ? event.lyrics : undefined,
      })
    })

    // First slice appends to end of current measure; tied continuations prepend to start of next measure
    nextMeasures[curKey] = isFirstPiece ? [...curList, ...created] : [...created, ...curList]
    lastMeasure = curMeasure
    lastEventId = created[created.length - 1].id
    lastKey = curKey
    beatsLeft = remainingAfter
    isFirstPiece = false

    if (!canContinue) break
    curMeasure += 1
  }

  const nextPageCount = ensurePageCountForMeasure(
    snapshot.pageCount,
    snapshot.voices.length,
    lastMeasure,
  )

  return {
    snapshot: {
      ...snapshot,
      pageCount: nextPageCount,
      measures: nextMeasures,
    },
    measureIndex: lastMeasure,
    eventId: lastEventId,
    key: lastKey,
    advancedMeasure: lastMeasure !== startIdx,
    splitAcrossBarline: lastMeasure > targetMeasure,
  }
}
