import { SMUFL } from './smufl'

export { SMUFL } from './smufl'

export type ClefType =
  | 'treble'
  | 'treble8va'
  | 'treble8vb'
  | 'alto'
  | 'tenor'
  | 'bass'
  | 'bass8vb'
  | 'percussion'

export type Duration =
  | 'sixtyFourth'
  | 'thirtySecond'
  | 'sixteenth'
  | 'eighth'
  | 'quarter'
  | 'half'
  | 'whole'
  | 'breve'

export type DotsCount = 0 | 1 | 2

export type Accidental =
  | 'doubleFlat'
  | 'flat'
  | 'natural'
  | 'sharp'
  | 'doubleSharp'

/** Circle of fifths: -7 (Cb major / Ab minor) to +7 (C# major / A# minor). */
export type KeySignature =
  | -7 | -6 | -5 | -4 | -3 | -2 | -1
  | 0
  | 1 | 2 | 3 | 4 | 5 | 6 | 7

export interface TimeSignature {
  numerator: number
  denominator: 1 | 2 | 4 | 8 | 16
  symbol?: 'common' | 'cut'
}

export interface TupletInfo {
  actual: number
  normal: number
  id?: string
  nestedLevel?: number
}

export type ArticulationType =
  | 'staccato'
  | 'staccatissimo'
  | 'accent'
  | 'tenuto'
  | 'marcato'
  | 'fermata'

export type OrnamentType =
  | 'trill'
  | 'mordent'
  | 'invertedMordent'
  | 'turn'
  | 'arpeggio'

export type DynamicType =
  | 'ppp'
  | 'pp'
  | 'p'
  | 'mp'
  | 'mf'
  | 'f'
  | 'ff'
  | 'fff'
  | 'fp'
  | 'sfz'

export type BarlineType =
  | 'single'
  | 'double'
  | 'final'
  | 'repeatStart'
  | 'repeatEnd'
  | 'repeatBoth'

export type NavigationMarkType =
  | 'segno'
  | 'coda'
  | 'dc'
  | 'dcAlFine'
  | 'ds'
  | 'dsAlFine'
  | 'dsAlCoda'
  | 'fine'
  | 'toCoda'

export type LayerIndex = 1 | 2 | 3 | 4

export interface GraceNote {
  step: number
  accidental: Accidental | null
  duration: 'eighth' | 'sixteenth'
  /** True = acciaccatura (slashed), false = appoggiatura */
  slash: boolean
}

export interface PitchNote {
  id: string
  /** Diatonic step relative to middle staff line (line 3 = 0, top line = +4, bottom line = -4) */
  step: number
  accidental: Accidental | null
  courtesyAccidental?: boolean
  tieStart?: boolean
  tieStop?: boolean
}

export interface LyricSyllable {
  text: string
  syllabic?: 'single' | 'begin' | 'middle' | 'end'
}

export interface NoteScoreEvent {
  id: string
  kind: 'note'
  /** Primary step kept synchronized with notes[0].step for backward compatibility */
  step: number
  /** Primary accidental kept synchronized with notes[0].accidental for backward compatibility */
  accidental: Accidental | null
  /** Full chord pitches (1 item = single note, 2+ = chord). Always populated in normalized scores. */
  notes?: PitchNote[]
  duration: Duration
  dots?: DotsCount
  tuplet?: TupletInfo
  articulations?: ArticulationType[]
  ornaments?: OrnamentType[]
  graceNotes?: GraceNote[]
  lyrics?: Record<number, LyricSyllable>
  glissandoToNext?: boolean
}

export interface RestScoreEvent {
  id: string
  kind: 'rest'
  duration: Duration
  dots?: DotsCount
  tuplet?: TupletInfo
  fermata?: boolean
}

export type ScoreEvent = NoteScoreEvent | RestScoreEvent

export interface Voice {
  id: string
  name: string
  shortName?: string
  clef: ClefType
  /** Optional group id for Grand Staff (e.g. Piano RH + LH) */
  groupId?: string
  staffBracket?: 'brace' | 'bracket' | 'none'
  /** General MIDI program number 0–127 (0 = Acoustic Grand Piano) */
  instrumentProgram?: number
  /** Written-to-sounding semitone offset (e.g. -2 for Bb Clarinet, -7 for Horn in F) */
  transposeSemitones?: number
  isPercussion?: boolean
  /** Mixer controls */
  volume?: number
  pan?: number
  muted?: boolean
  solo?: boolean
}

export interface TempoChange {
  bpm?: number
  text?: string
  gradual?: 'rit' | 'accel'
}

export interface VoltaBracket {
  numbers: number[]
  spanMeasures?: number
}

export interface ChordSymbolMark {
  beatOffset: number
  text: string
}

export interface DynamicMark {
  beatOffset: number
  value: DynamicType
}

export interface ExpressionTextMark {
  beatOffset: number
  text: string
}

export interface MeasureMeta {
  timeSignature?: TimeSignature
  keySignature?: KeySignature
  pickupBeats?: number
  tempoChange?: TempoChange
  barlineLeft?: BarlineType
  barlineRight?: BarlineType
  volta?: VoltaBracket
  navigation?: NavigationMarkType[]
  chordSymbols?: ChordSymbolMark[]
}

export interface StaffMeasureMeta {
  clefChange?: ClefType
  dynamics?: DynamicMark[]
  expressionTexts?: ExpressionTextMark[]
}

export interface SlurSpan {
  id: string
  voiceId: string
  layer?: LayerIndex
  startMeasure: number
  startEventId: string
  endMeasure: number
  endEventId: string
  placement?: 'above' | 'below'
}

export interface HairpinSpan {
  id: string
  voiceId: string
  kind: 'crescendo' | 'diminuendo'
  startMeasure: number
  startBeat: number
  endMeasure: number
  endBeat: number
}

export interface OttavaSpan {
  id: string
  voiceId: string
  kind: '8va' | '8vb' | '15ma' | '15mb'
  startMeasure: number
  startBeat: number
  endMeasure: number
  endBeat: number
}

export interface PedalSpan {
  id: string
  voiceId: string
  startMeasure: number
  startBeat: number
  endMeasure: number
  endBeat: number
}

export interface ScoreSpanners {
  slurs: SlurSpan[]
  hairpins: HairpinSpan[]
  ottavas: OttavaSpan[]
  pedals: PedalSpan[]
}

export interface ScoreSnapshot {
  schemaVersion?: number
  title: string
  subtitle: string
  composer: string
  tempo: string
  pageCount: number
  /** Global initial key signature (default 0 = C major / A minor) */
  keySignature?: KeySignature
  /** Global initial time signature (default 4/4) */
  timeSignature?: TimeSignature
  voices: Voice[]
  /**
   * Key format:
   * - Layer 1 (default): `${voiceId}:${measureIndex}`
   * - Layers 2–4: `${voiceId}:${measureIndex}:L${layer}`
   */
  measures: Record<string, ScoreEvent[]>
  /** Global measure attributes keyed by measureIndex */
  measureMeta?: Record<number, MeasureMeta>
  /** Per-staff measure attributes keyed by `${voiceId}:${measureIndex}` */
  staffMeasureMeta?: Record<string, StaffMeasureMeta>
  /** Cross-measure musical spanners */
  spanners?: ScoreSpanners
}

export const DEFAULT_TIME_SIGNATURE: TimeSignature = {
  numerator: 4,
  denominator: 4,
}

export const DEFAULT_KEY_SIGNATURE: KeySignature = 0

export const CLEF_ORDER: ClefType[] = [
  'treble',
  'treble8va',
  'treble8vb',
  'alto',
  'tenor',
  'bass',
  'bass8vb',
  'percussion',
]

export const CLEF_META: Record<
  ClefType,
  {
    glyph: string
    label: string
    lineOffset: number
    /** Diatonic index (octave * 7 + degree, C0 = 0) of staff middle line (step = 0) */
    middleLineDiatonic: number
    /** Additional octave transposition in semitones (e.g. -12 for treble8vb, +12 for treble8va) */
    octaveShiftSemitones: number
  }
> = {
  treble: {
    glyph: SMUFL.gClef,
    label: 'Chiave di violino',
    lineOffset: 3,
    middleLineDiatonic: 4 * 7 + 6, // B4
    octaveShiftSemitones: 0,
  },
  treble8va: {
    glyph: SMUFL.gClef8va,
    label: 'Chiave di violino 8va alta',
    lineOffset: 3,
    middleLineDiatonic: 4 * 7 + 6, // written B4, sounds B5
    octaveShiftSemitones: 12,
  },
  treble8vb: {
    glyph: SMUFL.gClef8vb,
    label: 'Chiave di violino 8vb bassa (Tenore)',
    lineOffset: 3,
    middleLineDiatonic: 4 * 7 + 6, // written B4, sounds B3
    octaveShiftSemitones: -12,
  },
  alto: {
    glyph: SMUFL.cClef,
    label: 'Chiave di contralto (Do 3ª linea)',
    lineOffset: 2,
    middleLineDiatonic: 4 * 7 + 0, // C4
    octaveShiftSemitones: 0,
  },
  tenor: {
    glyph: SMUFL.cClef,
    label: 'Chiave di tenore (Do 4ª linea)',
    lineOffset: 1,
    middleLineDiatonic: 3 * 7 + 5, // A3 on line 3 (C4 is on line 4 = step +2)
    octaveShiftSemitones: 0,
  },
  bass: {
    glyph: SMUFL.fClef,
    label: 'Chiave di basso',
    lineOffset: 1,
    middleLineDiatonic: 3 * 7 + 1, // D3
    octaveShiftSemitones: 0,
  },
  bass8vb: {
    glyph: SMUFL.fClef8vb,
    label: 'Chiave di basso 8vb bassa',
    lineOffset: 1,
    middleLineDiatonic: 3 * 7 + 1, // written D3, sounds D2
    octaveShiftSemitones: -12,
  },
  percussion: {
    glyph: SMUFL.unpitchedPercussionClef1,
    label: 'Chiave di percussioni',
    lineOffset: 2,
    middleLineDiatonic: 3 * 7 + 1,
    octaveShiftSemitones: 0,
  },
}

export const DURATION_ORDER: Duration[] = [
  'sixtyFourth',
  'thirtySecond',
  'sixteenth',
  'eighth',
  'quarter',
  'half',
  'whole',
  'breve',
]

export const DURATION_META: Record<
  Duration,
  {
    label: string
    shortcut: string
    headGlyph: string
    restGlyph: string
    beats: number
    hasStem: boolean
    hasFlag: boolean
    beamCount: number
    flagUpGlyph?: string
    flagDownGlyph?: string
    stemExtraLines?: number
    halfHeadW: number
  }
> = {
  sixtyFourth: {
    label: 'Semibiscroma',
    shortcut: '1',
    headGlyph: SMUFL.noteheadBlack,
    restGlyph: SMUFL.rest64th,
    beats: 0.0625,
    hasStem: true,
    hasFlag: true,
    beamCount: 4,
    flagUpGlyph: SMUFL.flag64thUp,
    flagDownGlyph: SMUFL.flag64thDown,
    stemExtraLines: 1.25,
    halfHeadW: 6.1,
  },
  thirtySecond: {
    label: 'Biscroma',
    shortcut: '2',
    headGlyph: SMUFL.noteheadBlack,
    restGlyph: SMUFL.rest32nd,
    beats: 0.125,
    hasStem: true,
    hasFlag: true,
    beamCount: 3,
    flagUpGlyph: SMUFL.flag32ndUp,
    flagDownGlyph: SMUFL.flag32ndDown,
    stemExtraLines: 0.65,
    halfHeadW: 6.1,
  },
  sixteenth: {
    label: 'Semicroma',
    shortcut: '3',
    headGlyph: SMUFL.noteheadBlack,
    restGlyph: SMUFL.rest16th,
    beats: 0.25,
    hasStem: true,
    hasFlag: true,
    beamCount: 2,
    flagUpGlyph: SMUFL.flag16thUp,
    flagDownGlyph: SMUFL.flag16thDown,
    halfHeadW: 6.1,
  },
  eighth: {
    label: 'Croma',
    shortcut: '4',
    headGlyph: SMUFL.noteheadBlack,
    restGlyph: SMUFL.rest8th,
    beats: 0.5,
    hasStem: true,
    hasFlag: true,
    beamCount: 1,
    flagUpGlyph: SMUFL.flag8thUp,
    flagDownGlyph: SMUFL.flag8thDown,
    halfHeadW: 6.1,
  },
  quarter: {
    label: 'Semiminima',
    shortcut: '5',
    headGlyph: SMUFL.noteheadBlack,
    restGlyph: SMUFL.restQuarter,
    beats: 1,
    hasStem: true,
    hasFlag: false,
    beamCount: 0,
    halfHeadW: 6.1,
  },
  half: {
    label: 'Minima',
    shortcut: '6',
    headGlyph: SMUFL.noteheadHalf,
    restGlyph: SMUFL.restHalf,
    beats: 2,
    hasStem: true,
    hasFlag: false,
    beamCount: 0,
    halfHeadW: 6.1,
  },
  whole: {
    label: 'Semibreve',
    shortcut: '7',
    headGlyph: SMUFL.noteheadWhole,
    restGlyph: SMUFL.restWhole,
    beats: 4,
    hasStem: false,
    hasFlag: false,
    beamCount: 0,
    halfHeadW: 8.2,
  },
  breve: {
    label: 'Breve',
    shortcut: '8',
    headGlyph: SMUFL.noteheadDoubleWhole,
    restGlyph: SMUFL.restDoubleWhole,
    beats: 8,
    hasStem: false,
    hasFlag: false,
    beamCount: 0,
    halfHeadW: 10.2,
  },
}

export const ACCIDENTAL_META: Record<
  Accidental,
  { glyph: string; label: string; semitones: number }
> = {
  doubleFlat: { glyph: SMUFL.accidentalDoubleFlat, label: 'Doppio bemolle', semitones: -2 },
  flat: { glyph: SMUFL.accidentalFlat, label: 'Bemolle', semitones: -1 },
  natural: { glyph: SMUFL.accidentalNatural, label: 'Bequadro', semitones: 0 },
  sharp: { glyph: SMUFL.accidentalSharp, label: 'Diesis', semitones: 1 },
  doubleSharp: { glyph: SMUFL.accidentalDoubleSharp, label: 'Doppio diesis', semitones: 2 },
}

export const DYNAMIC_META: Record<
  DynamicType,
  { glyph: string; label: string; velocity: number }
> = {
  ppp: { glyph: SMUFL.dynamicPPP, label: 'Pianississimo', velocity: 0.16 },
  pp: { glyph: SMUFL.dynamicPP, label: 'Pianissimo', velocity: 0.28 },
  p: { glyph: SMUFL.dynamicPiano, label: 'Piano', velocity: 0.42 },
  mp: { glyph: SMUFL.dynamicMP, label: 'Mezzopiano', velocity: 0.55 },
  mf: { glyph: SMUFL.dynamicMF, label: 'Mezzoforte', velocity: 0.68 },
  f: { glyph: SMUFL.dynamicForte, label: 'Forte', velocity: 0.82 },
  ff: { glyph: SMUFL.dynamicFF, label: 'Fortissimo', velocity: 0.92 },
  fff: { glyph: SMUFL.dynamicFFF, label: 'Fortississimo', velocity: 1.0 },
  fp: { glyph: SMUFL.dynamicFP, label: 'Fortepiano', velocity: 0.86 },
  sfz: { glyph: SMUFL.dynamicSFZ, label: 'Sforzando', velocity: 0.96 },
}

export const GM_INSTRUMENTS: ReadonlyArray<{
  program: number
  name: string
  family: 'piano' | 'strings' | 'woodwind' | 'brass' | 'choir' | 'guitar' | 'bass' | 'organ' | 'percussion'
  defaultClef: ClefType
  defaultTranspose?: number
  isPercussion?: boolean
}> = [
  { program: 0, name: 'Pianoforte', family: 'piano', defaultClef: 'treble' },
  { program: 6, name: 'Clavicembalo', family: 'piano', defaultClef: 'treble' },
  { program: 19, name: 'Organo a canne', family: 'organ', defaultClef: 'treble' },
  { program: 24, name: 'Chitarra classica', family: 'guitar', defaultClef: 'treble8vb' },
  { program: 32, name: 'Contrabbasso pizz.', family: 'bass', defaultClef: 'bass8vb' },
  { program: 40, name: 'Violino', family: 'strings', defaultClef: 'treble' },
  { program: 41, name: 'Viola', family: 'strings', defaultClef: 'alto' },
  { program: 42, name: 'Violoncello', family: 'strings', defaultClef: 'bass' },
  { program: 43, name: 'Contrabbasso', family: 'strings', defaultClef: 'bass8vb' },
  { program: 46, name: 'Arpa', family: 'guitar', defaultClef: 'treble' },
  { program: 48, name: 'Archi (Ensemble)', family: 'strings', defaultClef: 'treble' },
  { program: 52, name: 'Coro Aahs', family: 'choir', defaultClef: 'treble' },
  { program: 56, name: 'Tromba in Sib', family: 'brass', defaultClef: 'treble', defaultTranspose: -2 },
  { program: 57, name: 'Trombone', family: 'brass', defaultClef: 'bass' },
  { program: 58, name: 'Tuba', family: 'brass', defaultClef: 'bass' },
  { program: 60, name: 'Corno in Fa', family: 'brass', defaultClef: 'treble', defaultTranspose: -7 },
  { program: 65, name: 'Sax contralto in Mib', family: 'woodwind', defaultClef: 'treble', defaultTranspose: -9 },
  { program: 68, name: 'Oboe', family: 'woodwind', defaultClef: 'treble' },
  { program: 70, name: 'Fagotto', family: 'woodwind', defaultClef: 'bass' },
  { program: 71, name: 'Clarinetto in Sib', family: 'woodwind', defaultClef: 'treble', defaultTranspose: -2 },
  { program: 73, name: 'Flauto traverso', family: 'woodwind', defaultClef: 'treble' },
  { program: 128, name: 'Percussioni (GM)', family: 'percussion', defaultClef: 'percussion', isPercussion: true },
]

export const MEASURE_COUNT = 4
export const MIN_STEP = -21
export const MAX_STEP = 21
export const BEATS_PER_MEASURE = 4

export function getEventBeats(event: {
  duration: Duration
  dots?: DotsCount
  tuplet?: TupletInfo
}): number {
  let beats = DURATION_META[event.duration].beats
  if (event.dots === 1) beats *= 1.5
  else if (event.dots === 2) beats *= 1.75
  if (event.tuplet && event.tuplet.actual > 0 && event.tuplet.normal > 0) {
    beats *= event.tuplet.normal / event.tuplet.actual
  }
  return beats
}

export function getLedgerSteps(step: number): number[] {
  const lines: number[] = []
  if (step >= 6) {
    for (let s = 6; s <= step; s += 2) {
      lines.push(s)
    }
  } else if (step <= -6) {
    for (let s = -6; s >= step; s -= 2) {
      lines.push(s)
    }
  }
  return lines
}

export function measureKey(
  voiceId: string,
  measureIndex: number,
  layer: LayerIndex = 1,
): string {
  return layer === 1 ? `${voiceId}:${measureIndex}` : `${voiceId}:${measureIndex}:L${layer}`
}

export function parseMeasureKey(key: string): {
  voiceId: string
  measureIndex: number
  layer: LayerIndex
} | null {
  const layerMatch = key.match(/^(.*):(\d+):L([1-4])$/)
  if (layerMatch) {
    return {
      voiceId: layerMatch[1],
      measureIndex: Number(layerMatch[2]),
      layer: Number(layerMatch[3]) as LayerIndex,
    }
  }
  const sep = key.lastIndexOf(':')
  if (sep <= 0) return null
  const idx = Number(key.slice(sep + 1))
  if (!Number.isInteger(idx) || idx < 0) return null
  return {
    voiceId: key.slice(0, sep),
    measureIndex: idx,
    layer: 1,
  }
}

export function getEventNotes(event: NoteScoreEvent): PitchNote[] {
  if (event.notes && event.notes.length > 0) return event.notes
  return [
    {
      id: `${event.id}-n0`,
      step: event.step,
      accidental: event.accidental,
    },
  ]
}

export function normalizeNoteEvent(event: NoteScoreEvent): NoteScoreEvent {
  const notes = getEventNotes(event)
  const sorted = [...notes].sort((a, b) => a.step - b.step)
  return {
    ...event,
    step: sorted[0].step,
    accidental: sorted[0].accidental,
    notes: sorted,
  }
}

export function emptySpanners(): ScoreSpanners {
  return { slurs: [], hairpins: [], ottavas: [], pedals: [] }
}

export function migrateScoreSnapshot(raw: ScoreSnapshot): ScoreSnapshot {
  const measures: Record<string, ScoreEvent[]> = {}
  for (const [k, list] of Object.entries(raw.measures ?? {})) {
    measures[k] = (list ?? []).map((ev) => {
      if (ev.kind === 'note') {
        return normalizeNoteEvent({
          ...ev,
          tuplet: ev.tuplet ? { ...ev.tuplet } : undefined,
        })
      }
      return {
        ...ev,
        tuplet: ev.tuplet ? { ...ev.tuplet } : undefined,
      }
    })
  }
  return {
    schemaVersion: 2,
    title: raw.title ?? 'Senza titolo',
    subtitle: raw.subtitle ?? '',
    composer: raw.composer ?? '',
    tempo: raw.tempo ?? '120',
    pageCount: Math.max(1, raw.pageCount ?? 1),
    keySignature: raw.keySignature ?? DEFAULT_KEY_SIGNATURE,
    timeSignature: raw.timeSignature
      ? { ...raw.timeSignature }
      : { ...DEFAULT_TIME_SIGNATURE },
    voices: (raw.voices ?? []).map((v) => ({
      instrumentProgram: 0,
      transposeSemitones: 0,
      volume: 0.85,
      pan: 0,
      muted: false,
      solo: false,
      ...v,
    })),
    measures,
    measureMeta: raw.measureMeta ? structuredClone(raw.measureMeta) : {},
    staffMeasureMeta: raw.staffMeasureMeta ? structuredClone(raw.staffMeasureMeta) : {},
    spanners: raw.spanners ? structuredClone(raw.spanners) : emptySpanners(),
  }
}

export function systemsPerPage(voiceCount: number): number {
  if (voiceCount <= 1) return 5
  if (voiceCount === 2) return 3
  if (voiceCount === 3) return 2
  return 1
}

export function computeTotalMeasures(pageCount: number, voiceCount: number): number {
  return Math.max(1, pageCount) * systemsPerPage(voiceCount) * MEASURE_COUNT
}
