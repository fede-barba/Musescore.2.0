import {
  CLEF_ORDER,
  DURATION_ORDER,
  MAX_STEP,
  MIN_STEP,
  computeTotalMeasures,
  emptySpanners,
  getEffectiveClef,
  getEffectiveKeySignature,
  getEventBeats,
  getEventNotes,
  getMeasureCapacityBeats,
  measureKey,
  migrateScoreSnapshot,
  normalizeNoteEvent,
  parseMeasureKey,
  systemsPerPage,
  transposePitchChromatic,
  type Accidental,
  type ArticulationType,
  type BarlineType,
  type ClefType,
  type DotsCount,
  type Duration,
  type DynamicType,
  type KeySignature,
  type LayerIndex,
  type NavigationMarkType,
  type OrnamentType,
  type PitchNote,
  type ScoreEvent,
  type ScoreSnapshot,
  type TimeSignature,
  type TupletInfo,
} from './scoreTypes'

export type { ScoreSnapshot }

export interface PlayScoreOptions {
  fromMeasure?: number
  toMeasure?: number
  voiceIds?: string[]
  tempoBpm?: number
}

export interface PreviewNoteInput {
  step: number
  duration: Duration
  accidental?: Accidental | null
  dots?: DotsCount
  tuplet?: TupletInfo
}

export interface PlayScoreResult {
  started: boolean
  fromMeasure: number
  toMeasure: number
  tempoBpm: number
  voiceCount: number
  estimatedDurationSec: number
  message: string
}

export interface ScoreController {
  getState: () => ScoreSnapshot
  mutateDraft: (updater: (prev: ScoreSnapshot) => ScoreSnapshot) => ScoreSnapshot
  playScore: (options?: PlayScoreOptions) => PlayScoreResult
  stopPlayback: () => { stopped: boolean }
  previewNotes: (
    clef: ClefType,
    notes: PreviewNoteInput[],
    tempoBpm?: number,
  ) => { played: number; estimatedDurationSec: number }
}

export type AiMode = 'execute' | 'plan'

export interface PlanQuestionOption {
  label: string
  description?: string
}

export interface PlanQuestion {
  id: string
  question: string
  multiSelect?: boolean
  options: PlanQuestionOption[]
  freeTextPlaceholder?: string
}

export interface PlanQuestionBatch {
  intro?: string
  questions: PlanQuestion[]
}

export interface ProposedPlan {
  title: string
  summary: string
  steps: string[]
}

export interface AiToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface AiToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
}

export interface AiToolExecutionResult {
  ok: boolean
  mutated: boolean
  data: Record<string, unknown>
}

const VALID_DURATIONS = new Set<string>(DURATION_ORDER)
const VALID_ACCIDENTALS = new Set<string>(['doubleFlat', 'flat', 'natural', 'sharp', 'doubleSharp'])
const VALID_CLEFS = new Set<string>(CLEF_ORDER)
const VALID_ARTICULATIONS = new Set<string>([
  'staccato', 'staccatissimo', 'accent', 'tenuto', 'marcato', 'fermata',
])
const VALID_ORNAMENTS = new Set<string>([
  'trill', 'mordent', 'invertedMordent', 'turn', 'arpeggio',
])

export function cloneScoreSnapshot(snapshot: ScoreSnapshot): ScoreSnapshot {
  return migrateScoreSnapshot(structuredClone(snapshot))
}

function resolveVoiceId(voices: ScoreSnapshot['voices'], rawId: string): string | null {
  const trimmed = rawId.trim()
  if (!trimmed) return null
  const exact = voices.find((v) => v.id === trimmed)
  if (exact) return exact.id
  const lower = trimmed.toLowerCase()
  const byName = voices.find((v) => v.name.trim().toLowerCase() === lower)
  return byName ? byName.id : null
}

function compactEventForAi(ev: ScoreEvent): Record<string, unknown> {
  if (ev.kind === 'rest') {
    const out: Record<string, unknown> = { kind: 'rest', duration: ev.duration }
    if (ev.dots) out.dots = ev.dots
    if (ev.tuplet) out.tuplet = { actual: ev.tuplet.actual, normal: ev.tuplet.normal }
    if (ev.fermata) out.fermata = true
    return out
  }
  const notes = getEventNotes(ev)
  const out: Record<string, unknown> = { kind: 'note', duration: ev.duration }
  if (notes.length > 1) {
    out.notes = notes.map((n) => {
      const item: Record<string, unknown> = { step: n.step }
      if (n.accidental) item.accidental = n.accidental
      if (n.tieStart) item.tieStart = true
      if (n.tieStop) item.tieStop = true
      return item
    })
  } else {
    const n = notes[0]
    out.step = n?.step ?? ev.step
    if (n?.accidental) out.accidental = n.accidental
    if (n?.tieStart) out.tieStart = true
    if (n?.tieStop) out.tieStop = true
  }
  if (ev.dots) out.dots = ev.dots
  if (ev.tuplet) out.tuplet = { actual: ev.tuplet.actual, normal: ev.tuplet.normal }
  if (ev.articulations?.length) out.articulations = ev.articulations
  if (ev.ornaments?.length) out.ornaments = ev.ornaments
  if (ev.lyrics?.[1]?.text) out.lyric = ev.lyrics[1].text
  return out
}

/**
 * Produces a token-efficient snapshot for the AI agent, stripping random IDs,
 * default flags, and empty containers. Large scores (>24 filled buckets) omit
 * raw event arrays so the agent reads specific ranges via `get_measures`.
 */
export function buildCompactScoreContext(snapshot: ScoreSnapshot): Record<string, unknown> {
  const totalMeasures = computeTotalMeasures(snapshot.pageCount, snapshot.voices.length)
  const voices = snapshot.voices.map((v) => {
    const item: Record<string, unknown> = {
      id: v.id,
      name: v.name,
      clef: v.clef,
    }
    if (v.instrumentProgram) item.instrumentProgram = v.instrumentProgram
    if (v.transposeSemitones) item.transposeSemitones = v.transposeSemitones
    if (v.groupId) item.groupId = v.groupId
    return item
  })

  const nonEmptyEntries = Object.entries(snapshot.measures).filter(
    ([, list]) => Array.isArray(list) && list.length > 0,
  )

  const ctx: Record<string, unknown> = {
    title: snapshot.title,
    ...(snapshot.subtitle ? { subtitle: snapshot.subtitle } : {}),
    ...(snapshot.composer ? { composer: snapshot.composer } : {}),
    tempo: Number(snapshot.tempo) || 120,
    keySignature: snapshot.keySignature ?? 0,
    timeSignature: snapshot.timeSignature ?? { numerator: 4, denominator: 4 },
    pageCount: snapshot.pageCount,
    totalMeasures,
    voices,
  }

  if (snapshot.measureMeta && Object.keys(snapshot.measureMeta).length > 0) {
    ctx.measureMeta = snapshot.measureMeta
  }
  if (snapshot.staffMeasureMeta && Object.keys(snapshot.staffMeasureMeta).length > 0) {
    ctx.staffMeasureMeta = snapshot.staffMeasureMeta
  }
  if (
    snapshot.spanners &&
    (snapshot.spanners.hairpins.length > 0 ||
      snapshot.spanners.ottavas.length > 0 ||
      snapshot.spanners.pedals.length > 0 ||
      snapshot.spanners.slurs.length > 0)
  ) {
    ctx.spanners = snapshot.spanners
  }

  if (nonEmptyEntries.length === 0) {
    ctx.measures = {}
  } else if (nonEmptyEntries.length <= 24) {
    const compactMeasures: Record<string, Record<string, unknown>[]> = {}
    for (const [k, list] of nonEmptyEntries) {
      compactMeasures[k] = list.map(compactEventForAi)
    }
    ctx.measures = compactMeasures
  } else {
    const summary: Record<string, { events: number; beats: number }> = {}
    for (const [k, list] of nonEmptyEntries) {
      summary[k] = { events: list.length, beats: computeMeasureBeats(list) }
    }
    ctx.nonEmptyMeasuresSummary = summary
  }

  return ctx
}

export function sanitizeScoreEvent(raw: unknown): ScoreEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const kind = obj.kind
  const duration =
    typeof obj.duration === 'string' && VALID_DURATIONS.has(obj.duration)
      ? (obj.duration as Duration)
      : null
  if (!duration) return null

  const dotsRaw = obj.dots
  const dots: DotsCount = dotsRaw === 2 ? 2 : dotsRaw === 1 ? 1 : 0
  const tupletRaw = obj.tuplet as Record<string, unknown> | undefined
  const tuplet: TupletInfo | undefined =
    tupletRaw &&
    Number.isInteger(Number(tupletRaw.actual)) &&
    Number(tupletRaw.actual) >= 2 &&
    Number(tupletRaw.actual) <= 12 &&
    Number.isInteger(Number(tupletRaw.normal)) &&
    Number(tupletRaw.normal) >= 1 &&
    Number(tupletRaw.normal) <= 12
      ? {
          actual: Number(tupletRaw.actual),
          normal: Number(tupletRaw.normal),
          id: typeof tupletRaw.id === 'string' ? tupletRaw.id : undefined,
        }
      : undefined

  const id = `ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

  if (kind === 'rest') {
    return {
      id,
      kind: 'rest',
      duration,
      dots,
      tuplet,
      fermata: Boolean(obj.fermata),
    }
  }

  if (kind === 'note') {
    const rawNotes = Array.isArray(obj.notes) ? obj.notes : null
    const parsedNotes: PitchNote[] = []
    if (rawNotes && rawNotes.length > 0) {
      rawNotes.forEach((rn, idx) => {
        if (!rn || typeof rn !== 'object') return
        const nObj = rn as Record<string, unknown>
        const stepNum = Number(nObj.step)
        if (!Number.isFinite(stepNum)) return
        const step = Math.max(MIN_STEP, Math.min(MAX_STEP, Math.round(stepNum)))
        const accidental =
          typeof nObj.accidental === 'string' && VALID_ACCIDENTALS.has(nObj.accidental)
            ? (nObj.accidental as Accidental)
            : null
        parsedNotes.push({
          id: `${id}-n${idx}`,
          step,
          accidental,
          tieStart: Boolean(nObj.tieStart),
          tieStop: Boolean(nObj.tieStop),
        })
      })
    } else {
      const stepRaw = Number(obj.step)
      if (!Number.isFinite(stepRaw)) return null
      const step = Math.max(MIN_STEP, Math.min(MAX_STEP, Math.round(stepRaw)))
      const accidental =
        typeof obj.accidental === 'string' && VALID_ACCIDENTALS.has(obj.accidental)
          ? (obj.accidental as Accidental)
          : null
      parsedNotes.push({
        id: `${id}-n0`,
        step,
        accidental,
        tieStart: Boolean(obj.tieStart),
        tieStop: Boolean(obj.tieStop),
      })
    }
    if (parsedNotes.length === 0) return null

    const articulations = Array.isArray(obj.articulations)
      ? obj.articulations.filter(
          (a): a is ArticulationType => typeof a === 'string' && VALID_ARTICULATIONS.has(a),
        )
      : undefined
    const ornaments = Array.isArray(obj.ornaments)
      ? obj.ornaments.filter(
          (o): o is OrnamentType => typeof o === 'string' && VALID_ORNAMENTS.has(o),
        )
      : undefined
    const lyrics =
      typeof obj.lyric === 'string' && obj.lyric.trim()
        ? { 1: { text: obj.lyric.trim(), syllabic: 'single' as const } }
        : undefined

    return normalizeNoteEvent({
      id,
      kind: 'note',
      step: parsedNotes[0].step,
      accidental: parsedNotes[0].accidental,
      notes: parsedNotes,
      duration,
      dots,
      tuplet,
      articulations: articulations?.length ? articulations : undefined,
      ornaments: ornaments?.length ? ornaments : undefined,
      lyrics,
      glissandoToNext: Boolean(obj.glissandoToNext),
    })
  }

  return null
}

function roundBeats(value: number): number {
  return Math.round(value * 10000) / 10000
}

export function computeMeasureBeats(events: ScoreEvent[]): number {
  let sum = 0
  for (const ev of events) sum += getEventBeats(ev)
  return roundBeats(sum)
}

export interface MeasureValidationIssue {
  voiceId: string
  voiceName?: string
  measureIndex: number
  layer?: LayerIndex
  type:
    | 'underfull'
    | 'overfull'
    | 'incomplete_tuplet'
    | 'out_of_range'
    | 'unknown_voice'
  totalBeats?: number
  expectedBeats?: number
  detail: string
}

export function validateScoreMeasures(
  snapshot: ScoreSnapshot,
  fromMeasure?: number,
  toMeasure?: number,
): {
  valid: boolean
  totalMeasures: number
  checkedMeasures: number
  issues: MeasureValidationIssue[]
} {
  const totalMeasures = computeTotalMeasures(snapshot.pageCount, snapshot.voices.length)
  const voiceMap = new Map(snapshot.voices.map((v) => [v.id, v]))
  const issues: MeasureValidationIssue[] = []
  let checkedMeasures = 0
  const EPS = 0.005

  for (const [key, events] of Object.entries(snapshot.measures)) {
    if (!events || events.length === 0) continue
    const parsed = parseMeasureKey(key)
    if (!parsed) continue
    const { voiceId, measureIndex, layer } = parsed
    if (fromMeasure !== undefined && measureIndex < fromMeasure) continue
    if (toMeasure !== undefined && measureIndex > toMeasure) continue

    checkedMeasures++
    const voice = voiceMap.get(voiceId)
    if (!voice) {
      issues.push({
        voiceId,
        measureIndex,
        layer,
        type: 'unknown_voice',
        detail: `La voce "${voiceId}" non esiste nello spartito.`,
      })
      continue
    }

    if (measureIndex >= totalMeasures) {
      issues.push({
        voiceId,
        voiceName: voice.name,
        measureIndex,
        layer,
        type: 'out_of_range',
        detail: `Battuta ${measureIndex + 1} oltre le ${totalMeasures} battute disponibili.`,
      })
    }

    const expectedBeats = getMeasureCapacityBeats(snapshot, measureIndex)
    const totalBeats = computeMeasureBeats(events)
    if (totalBeats < expectedBeats - EPS) {
      issues.push({
        voiceId,
        voiceName: voice.name,
        measureIndex,
        layer,
        type: 'underfull',
        totalBeats,
        expectedBeats,
        detail: `Battuta ${measureIndex + 1} (${voice.name}, L${layer}) incompleta: ${totalBeats} / ${expectedBeats} beat.`,
      })
    } else if (totalBeats > expectedBeats + EPS) {
      issues.push({
        voiceId,
        voiceName: voice.name,
        measureIndex,
        layer,
        type: 'overfull',
        totalBeats,
        expectedBeats,
        detail: `Battuta ${measureIndex + 1} (${voice.name}, L${layer}) in eccesso: ${totalBeats} / ${expectedBeats} beat.`,
      })
    }

    // Generic tuplet completeness check
    let idx = 0
    while (idx < events.length) {
      const tup = events[idx].tuplet
      if (!tup) {
        idx++
        continue
      }
      let run = 0
      while (
        idx < events.length &&
        events[idx].tuplet?.actual === tup.actual &&
        events[idx].tuplet?.normal === tup.normal
      ) {
        run++
        idx++
      }
      if (run % tup.actual !== 0) {
        issues.push({
          voiceId,
          voiceName: voice.name,
          measureIndex,
          layer,
          type: 'incomplete_tuplet',
          detail: `Battuta ${measureIndex + 1} (${voice.name}) ha ${run} eventi in gruppo irregolare ${tup.actual}:${tup.normal} (attesi multipli di ${tup.actual}).`,
        })
      }
    }
  }

  return {
    valid: issues.length === 0,
    totalMeasures,
    checkedMeasures,
    issues,
  }
}

const EVENT_SCHEMA = {
  type: 'object',
  required: ['kind', 'duration'],
  properties: {
    kind: { type: 'string', enum: ['note', 'rest'] },
    step: {
      type: 'integer',
      minimum: MIN_STEP,
      maximum: MAX_STEP,
      description: 'Passo diatonico relativo alla 3a linea (0) per nota singola.',
    },
    accidental: {
      type: ['string', 'null'],
      enum: ['doubleFlat', 'flat', 'natural', 'sharp', 'doubleSharp', null],
    },
    notes: {
      type: 'array',
      description: 'Per accordi: array di { step, accidental?, tieStart?, tieStop? }.',
      items: {
        type: 'object',
        required: ['step'],
        properties: {
          step: { type: 'integer', minimum: MIN_STEP, maximum: MAX_STEP },
          accidental: {
            type: ['string', 'null'],
            enum: ['doubleFlat', 'flat', 'natural', 'sharp', 'doubleSharp', null],
          },
          tieStart: { type: 'boolean' },
          tieStop: { type: 'boolean' },
        },
      },
    },
    duration: { type: 'string', enum: DURATION_ORDER },
    dots: { type: 'integer', enum: [0, 1, 2] },
    tuplet: {
      type: 'object',
      properties: {
        actual: { type: 'integer', minimum: 2, maximum: 12 },
        normal: { type: 'integer', minimum: 1, maximum: 12 },
      },
      required: ['actual', 'normal'],
    },
    articulations: {
      type: 'array',
      items: {
        type: 'string',
        enum: ['staccato', 'staccatissimo', 'accent', 'tenuto', 'marcato', 'fermata'],
      },
    },
    ornaments: {
      type: 'array',
      items: {
        type: 'string',
        enum: ['trill', 'mordent', 'invertedMordent', 'turn', 'arpeggio'],
      },
    },
    lyric: { type: 'string' },
    tieStart: { type: 'boolean' },
    tieStop: { type: 'boolean' },
  },
}

export const AI_TOOL_DEFINITIONS: AiToolDefinition[] = [
  {
    name: 'get_score_state',
    description:
      'Legge stato completo dello spartito: metadati, tonalità globale, metro globale, voci (chiave, strumento GM, trasposizione, mixer), pagine, battute non vuote.',
    parameters: {
      type: 'object',
      properties: {
        includeMeasures: { type: 'boolean' },
      },
    },
  },
  {
    name: 'get_measures',
    description: 'Legge in dettaglio gli eventi per un intervallo di battute (0-indexed).',
    parameters: {
      type: 'object',
      required: ['fromMeasure', 'toMeasure'],
      properties: {
        voiceId: { type: 'string' },
        layer: { type: 'integer', enum: [1, 2, 3, 4] },
        fromMeasure: { type: 'integer', minimum: 0 },
        toMeasure: { type: 'integer', minimum: 0 },
      },
    },
  },
  {
    name: 'validate_score',
    description: 'Verifica la correttezza metrica dinamica, i gruppi irregolari e i limiti di pagina.',
    parameters: {
      type: 'object',
      properties: {
        fromMeasure: { type: 'integer', minimum: 0 },
        toMeasure: { type: 'integer', minimum: 0 },
      },
    },
  },
  {
    name: 'set_score_metadata',
    description: 'Aggiorna titolo, sottotitolo, compositore, tempo BPM, tonalità iniziale (-7..+7) o metro iniziale.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        subtitle: { type: 'string' },
        composer: { type: 'string' },
        tempo: { type: 'number', minimum: 30, maximum: 300 },
        keySignature: { type: 'integer', minimum: -7, maximum: 7 },
        timeSignature: {
          type: 'object',
          required: ['numerator', 'denominator'],
          properties: {
            numerator: { type: 'integer', minimum: 1, maximum: 16 },
            denominator: { type: 'integer', enum: [1, 2, 4, 8, 16] },
            symbol: { type: 'string', enum: ['common', 'cut'] },
          },
        },
      },
    },
  },
  {
    name: 'set_measure_attributes',
    description:
      'Imposta attributi su una battuta: cambio tonalità, cambio metro, levare (pickupBeats), cambio tempo/rit./accel., stanghette/ripetizioni, volta (1ª/2ª), navigazione (segno/coda/dc/ds), sigle accordali.',
    parameters: {
      type: 'object',
      required: ['measureIndex'],
      properties: {
        measureIndex: { type: 'integer', minimum: 0 },
        keySignature: { type: 'integer', minimum: -7, maximum: 7 },
        timeSignature: {
          type: 'object',
          properties: {
            numerator: { type: 'integer', minimum: 1, maximum: 16 },
            denominator: { type: 'integer', enum: [1, 2, 4, 8, 16] },
          },
        },
        pickupBeats: { type: 'number', minimum: 0.25, maximum: 8 },
        barlineLeft: { type: 'string', enum: ['single', 'repeatStart'] },
        barlineRight: { type: 'string', enum: ['single', 'double', 'final', 'repeatEnd', 'repeatBoth'] },
        voltaNumbers: { type: 'array', items: { type: 'integer' } },
        navigation: {
          type: 'array',
          items: { type: 'string', enum: ['segno', 'coda', 'dc', 'dcAlFine', 'ds', 'dsAlFine', 'dsAlCoda', 'fine', 'toCoda'] },
        },
        chordSymbols: {
          type: 'array',
          items: {
            type: 'object',
            required: ['beatOffset', 'text'],
            properties: {
              beatOffset: { type: 'number', minimum: 0 },
              text: { type: 'string' },
            },
          },
        },
        tempoChange: {
          type: 'object',
          properties: {
            bpm: { type: 'number', minimum: 30, maximum: 300 },
            text: { type: 'string' },
            gradual: { type: 'string', enum: ['rit', 'accel'] },
          },
        },
      },
    },
  },
  {
    name: 'set_staff_expression',
    description: 'Imposta cambio chiave, dinamiche (ppp..fff, sfz) o testo espressivo su una specifica voce e battuta.',
    parameters: {
      type: 'object',
      required: ['voiceId', 'measureIndex'],
      properties: {
        voiceId: { type: 'string' },
        measureIndex: { type: 'integer', minimum: 0 },
        clefChange: { type: 'string', enum: CLEF_ORDER },
        dynamics: {
          type: 'array',
          items: {
            type: 'object',
            required: ['beatOffset', 'value'],
            properties: {
              beatOffset: { type: 'number', minimum: 0 },
              value: { type: 'string', enum: ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'fp', 'sfz'] },
            },
          },
        },
        expressionTexts: {
          type: 'array',
          items: {
            type: 'object',
            required: ['beatOffset', 'text'],
            properties: {
              beatOffset: { type: 'number', minimum: 0 },
              text: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    name: 'add_spanner',
    description: 'Aggiunge una forcella (crescendo/diminuendo), ottava (8va/8vb) o pedale tra due battute.',
    parameters: {
      type: 'object',
      required: ['kind', 'voiceId', 'startMeasure', 'endMeasure'],
      properties: {
        kind: { type: 'string', enum: ['crescendo', 'diminuendo', '8va', '8vb', '15ma', '15mb', 'pedal'] },
        voiceId: { type: 'string' },
        startMeasure: { type: 'integer', minimum: 0 },
        startBeat: { type: 'number', minimum: 0 },
        endMeasure: { type: 'integer', minimum: 0 },
        endBeat: { type: 'number', minimum: 0 },
      },
    },
  },
  {
    name: 'set_page_count',
    description: 'Imposta il numero di pagine dello spartito (1-20).',
    parameters: {
      type: 'object',
      required: ['pageCount'],
      properties: { pageCount: { type: 'integer', minimum: 1, maximum: 20 } },
    },
  },
  {
    name: 'add_voice',
    description:
      'Aggiunge una nuova voce. Passa un voiceId esplicito (es. "soprano", "bass") per scriverci sopra subito nello stesso turno.',
    parameters: {
      type: 'object',
      required: ['name', 'clef'],
      properties: {
        voiceId: { type: 'string' },
        name: { type: 'string' },
        clef: { type: 'string', enum: CLEF_ORDER },
        instrumentProgram: { type: 'integer', minimum: 0, maximum: 127 },
        transposeSemitones: { type: 'integer', minimum: -24, maximum: 24 },
        groupId: { type: 'string' },
        staffBracket: { type: 'string', enum: ['brace', 'bracket', 'none'] },
      },
    },
  },
  {
    name: 'remove_voice',
    description: 'Rimuove una voce esistente tramite voiceId.',
    parameters: {
      type: 'object',
      required: ['voiceId'],
      properties: {
        voiceId: { type: 'string' },
        clearMeasures: { type: 'boolean' },
      },
    },
  },
  {
    name: 'update_voice',
    description: 'Aggiorna nome, chiave, strumento GM o trasposizione di una voce.',
    parameters: {
      type: 'object',
      required: ['voiceId'],
      properties: {
        voiceId: { type: 'string' },
        name: { type: 'string' },
        clef: { type: 'string', enum: CLEF_ORDER },
        instrumentProgram: { type: 'integer', minimum: 0, maximum: 127 },
        transposeSemitones: { type: 'integer', minimum: -24, maximum: 24 },
      },
    },
  },
  {
    name: 'write_measures',
    description: 'Scrive note, accordi e pause in una o più battute (supporta layer 1..4).',
    parameters: {
      type: 'object',
      required: ['edits'],
      properties: {
        autoExpandPages: { type: 'boolean' },
        edits: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            required: ['voiceId', 'measureIndex', 'events'],
            properties: {
              voiceId: { type: 'string' },
              measureIndex: { type: 'integer', minimum: 0 },
              layer: { type: 'integer', enum: [1, 2, 3, 4] },
              mode: { type: 'string', enum: ['replace', 'append'] },
              events: { type: 'array', items: EVENT_SCHEMA },
            },
          },
        },
      },
    },
  },
  {
    name: 'edit_measure_event',
    description: 'Modifica, inserisce o elimina un singolo evento in una battuta.',
    parameters: {
      type: 'object',
      required: ['voiceId', 'measureIndex', 'action', 'eventIndex'],
      properties: {
        voiceId: { type: 'string' },
        measureIndex: { type: 'integer', minimum: 0 },
        layer: { type: 'integer', enum: [1, 2, 3, 4] },
        action: { type: 'string', enum: ['update', 'insert', 'delete'] },
        eventIndex: { type: 'integer', minimum: 0 },
        event: EVENT_SCHEMA,
      },
    },
  },
  {
    name: 'clear_measures',
    description: 'Svuota una o più battute per una o tutte le voci.',
    parameters: {
      type: 'object',
      required: ['fromMeasure', 'toMeasure'],
      properties: {
        voiceId: { type: 'string' },
        fromMeasure: { type: 'integer', minimum: 0 },
        toMeasure: { type: 'integer', minimum: 0 },
      },
    },
  },
  {
    name: 'transpose_measures',
    description:
      'Trasporta le note di una voce (diatonicamente con diatonicSteps oppure cromaticamente con chromaticSemitones).',
    parameters: {
      type: 'object',
      required: ['voiceId', 'fromMeasure', 'toMeasure'],
      properties: {
        voiceId: { type: 'string' },
        fromMeasure: { type: 'integer', minimum: 0 },
        toMeasure: { type: 'integer', minimum: 0 },
        diatonicSteps: { type: 'integer', minimum: -21, maximum: 21 },
        chromaticSemitones: { type: 'integer', minimum: -24, maximum: 24 },
      },
    },
  },
  {
    name: 'play_score',
    description: 'Avvia la riproduzione audio dello spartito.',
    parameters: {
      type: 'object',
      properties: {
        fromMeasure: { type: 'integer', minimum: 0 },
        toMeasure: { type: 'integer', minimum: 0 },
        voiceIds: { type: 'array', items: { type: 'string' } },
        tempoBpm: { type: 'number', minimum: 30, maximum: 300 },
      },
    },
  },
  {
    name: 'stop_playback',
    description: 'Ferma la riproduzione audio.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'preview_notes',
    description: 'Riproduce una breve sequenza di anteprima senza modificare lo spartito.',
    parameters: {
      type: 'object',
      required: ['clef', 'notes'],
      properties: {
        clef: { type: 'string', enum: CLEF_ORDER },
        tempoBpm: { type: 'number', minimum: 30, maximum: 300 },
        notes: {
          type: 'array',
          minItems: 1,
          maxItems: 16,
          items: {
            type: 'object',
            required: ['step', 'duration'],
            properties: {
              step: { type: 'integer', minimum: MIN_STEP, maximum: MAX_STEP },
              duration: { type: 'string', enum: DURATION_ORDER },
              accidental: { type: ['string', 'null'] },
              dots: { type: 'integer', enum: [0, 1, 2] },
            },
          },
        },
      },
    },
  },
]

export const READ_ONLY_TOOL_NAMES = new Set<string>([
  'get_score_state',
  'get_measures',
  'validate_score',
])

export const PLAN_TOOL_DEFINITIONS: AiToolDefinition[] = [
  {
    name: 'ask_plan_questions',
    description:
      'Pone all’utente da 1 a 4 domande di chiarimento in modalità Plan. L’interfaccia mostra una domanda alla volta in un box con opzioni cliccabili e un campo per risposta libera.',
    parameters: {
      type: 'object',
      required: ['questions'],
      properties: {
        intro: {
          type: 'string',
          description: 'Breve frase introduttiva opzionale prima delle domande.',
        },
        questions: {
          type: 'array',
          minItems: 1,
          maxItems: 4,
          items: {
            type: 'object',
            required: ['id', 'question', 'options'],
            properties: {
              id: { type: 'string' },
              question: { type: 'string' },
              multiSelect: { type: 'boolean' },
              freeTextPlaceholder: { type: 'string' },
              options: {
                type: 'array',
                minItems: 2,
                maxItems: 5,
                items: {
                  type: 'object',
                  required: ['label'],
                  properties: {
                    label: { type: 'string' },
                    description: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  {
    name: 'propose_plan',
    description:
      'Presenta all’utente il piano musicale definitivo e strutturato da approvare ed eseguire sullo spartito.',
    parameters: {
      type: 'object',
      required: ['title', 'summary', 'steps'],
      properties: {
        title: { type: 'string' },
        summary: { type: 'string' },
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          items: { type: 'string' },
        },
      },
    },
  },
]

export function getToolDefinitionsForMode(mode: AiMode): AiToolDefinition[] {
  if (mode === 'plan') {
    const readOnlyTools = AI_TOOL_DEFINITIONS.filter((t) => READ_ONLY_TOOL_NAMES.has(t.name))
    return [...readOnlyTools, ...PLAN_TOOL_DEFINITIONS]
  }
  return AI_TOOL_DEFINITIONS
}

export function sanitizePlanQuestionBatch(raw: unknown): PlanQuestionBatch | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const rawList = Array.isArray(obj.questions) ? obj.questions : []
  const questions: PlanQuestion[] = []

  for (let i = 0; i < rawList.length && questions.length < 4; i++) {
    const item = rawList[i]
    if (!item || typeof item !== 'object') continue
    const q = item as Record<string, unknown>
    const questionText = typeof q.question === 'string' ? q.question.trim() : ''
    if (!questionText) continue

    const rawOpts = Array.isArray(q.options) ? q.options : []
    const options: PlanQuestionOption[] = []
    for (const ro of rawOpts) {
      if (options.length >= 6) break
      if (typeof ro === 'string' && ro.trim()) {
        options.push({ label: ro.trim() })
      } else if (ro && typeof ro === 'object') {
        const oObj = ro as Record<string, unknown>
        const label = typeof oObj.label === 'string' ? oObj.label.trim() : ''
        if (!label) continue
        const description =
          typeof oObj.description === 'string' && oObj.description.trim()
            ? oObj.description.trim()
            : undefined
        options.push({ label, description })
      }
    }
    if (options.length === 0) continue

    const id =
      typeof q.id === 'string' && q.id.trim() ? q.id.trim() : `q-${i + 1}`
    const freeTextPlaceholder =
      typeof q.freeTextPlaceholder === 'string' && q.freeTextPlaceholder.trim()
        ? q.freeTextPlaceholder.trim()
        : undefined

    questions.push({
      id,
      question: questionText,
      multiSelect: Boolean(q.multiSelect),
      options,
      freeTextPlaceholder,
    })
  }

  if (questions.length === 0) return null
  const intro =
    typeof obj.intro === 'string' && obj.intro.trim() ? obj.intro.trim() : undefined
  return { intro, questions }
}

export function sanitizeProposedPlan(raw: unknown): ProposedPlan | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const title =
    typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.trim()
      : 'Piano musicale proposto'
  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : ''
  const rawSteps = Array.isArray(obj.steps) ? obj.steps : []
  const steps = rawSteps
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .map((s) => s.trim())
    .slice(0, 12)

  if (steps.length === 0 && !summary) return null
  return { title, summary, steps }
}

function requiredPagesForMeasure(measureIndex: number, voiceCount: number): number {
  const perPageMeasures = systemsPerPage(voiceCount) * 4
  return Math.min(20, Math.max(1, Math.floor(measureIndex / perPageMeasures) + 1))
}

export function executeScoreTool(
  name: string,
  rawArgs: Record<string, unknown>,
  controller: ScoreController,
): AiToolExecutionResult {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {}

  switch (name) {
    case 'get_score_state': {
      const state = controller.getState()
      const totalMeasures = computeTotalMeasures(state.pageCount, state.voices.length)
      const includeMeasures = Boolean(args.includeMeasures)
      const nonEmptyMeasures: Record<
        string,
        { totalBeats: number; eventCount: number; events?: ScoreEvent[] }
      > = {}

      for (const [key, list] of Object.entries(state.measures)) {
        if (!list || list.length === 0) continue
        nonEmptyMeasures[key] = includeMeasures
          ? { totalBeats: computeMeasureBeats(list), eventCount: list.length, events: list }
          : { totalBeats: computeMeasureBeats(list), eventCount: list.length }
      }

      return {
        ok: true,
        mutated: false,
        data: {
          title: state.title,
          subtitle: state.subtitle,
          composer: state.composer,
          tempo: Number(state.tempo) || 120,
          keySignature: state.keySignature ?? 0,
          timeSignature: state.timeSignature ?? { numerator: 4, denominator: 4 },
          pageCount: state.pageCount,
          totalMeasures,
          voices: state.voices,
          measureMeta: state.measureMeta,
          nonEmptyMeasures,
        },
      }
    }

    case 'get_measures': {
      const state = controller.getState()
      const fromMeasure = Math.max(0, Math.floor(Number(args.fromMeasure ?? 0)))
      const toMeasure = Math.max(fromMeasure, Math.floor(Number(args.toMeasure ?? fromMeasure)))
      const requestedVoiceRaw =
        typeof args.voiceId === 'string' && args.voiceId.trim() ? args.voiceId.trim() : null
      const requestedVoiceId = requestedVoiceRaw
        ? resolveVoiceId(state.voices, requestedVoiceRaw)
        : null
      const layer = ([1, 2, 3, 4].includes(Number(args.layer)) ? Number(args.layer) : 1) as LayerIndex
      const targetVoices = requestedVoiceRaw
        ? requestedVoiceId
          ? state.voices.filter((v) => v.id === requestedVoiceId)
          : []
        : state.voices

      if (requestedVoiceRaw && targetVoices.length === 0) {
        return { ok: false, mutated: false, data: { error: `Voce "${requestedVoiceRaw}" non trovata.` } }
      }

      const result = []
      for (const voice of targetVoices) {
        for (let m = fromMeasure; m <= toMeasure; m++) {
          const list = state.measures[measureKey(voice.id, m, layer)] ?? []
          result.push({
            voiceId: voice.id,
            voiceName: voice.name,
            clef: getEffectiveClef(state, voice.id, m),
            measureIndex: m,
            layer,
            capacityBeats: getMeasureCapacityBeats(state, m),
            totalBeats: computeMeasureBeats(list),
            events: list.map((ev, index) => ({ ...ev, index })),
          })
        }
      }
      return { ok: true, mutated: false, data: { measures: result } }
    }

    case 'validate_score': {
      const state = controller.getState()
      const fromMeasure =
        args.fromMeasure !== undefined && Number.isFinite(Number(args.fromMeasure))
          ? Math.max(0, Math.floor(Number(args.fromMeasure)))
          : undefined
      const toMeasure =
        args.toMeasure !== undefined && Number.isFinite(Number(args.toMeasure))
          ? Math.max(0, Math.floor(Number(args.toMeasure)))
          : undefined
      return { ok: true, mutated: false, data: validateScoreMeasures(state, fromMeasure, toMeasure) }
    }

    case 'set_score_metadata': {
      const next = controller.mutateDraft((prev) => {
        const updated = { ...prev }
        if (typeof args.title === 'string') updated.title = args.title.trim() || 'Senza titolo'
        if (typeof args.subtitle === 'string') updated.subtitle = args.subtitle.trim()
        if (typeof args.composer === 'string') updated.composer = args.composer.trim()
        if (args.tempo !== undefined && Number.isFinite(Number(args.tempo))) {
          updated.tempo = String(Math.max(30, Math.min(300, Math.round(Number(args.tempo)))))
        }
        if (args.keySignature !== undefined && Number.isFinite(Number(args.keySignature))) {
          updated.keySignature = Math.max(-7, Math.min(7, Math.round(Number(args.keySignature)))) as KeySignature
        }
        if (args.timeSignature && typeof args.timeSignature === 'object') {
          const ts = args.timeSignature as Record<string, unknown>
          const num = Math.max(1, Math.min(16, Math.round(Number(ts.numerator) || 4)))
          const den = ([1, 2, 4, 8, 16].includes(Number(ts.denominator))
            ? Number(ts.denominator)
            : 4) as TimeSignature['denominator']
          updated.timeSignature = {
            numerator: num,
            denominator: den,
            symbol: ts.symbol === 'common' || ts.symbol === 'cut' ? ts.symbol : undefined,
          }
        }
        return updated
      })
      return {
        ok: true,
        mutated: true,
        data: {
          title: next.title,
          tempo: Number(next.tempo) || 120,
          keySignature: next.keySignature,
          timeSignature: next.timeSignature,
        },
      }
    }

    case 'set_measure_attributes': {
      const mIdx = Math.max(0, Math.floor(Number(args.measureIndex ?? 0)))
      controller.mutateDraft((prev) => {
        const metaMap = { ...(prev.measureMeta ?? {}) }
        const curr = { ...(metaMap[mIdx] ?? {}) }
        if (args.keySignature !== undefined && Number.isFinite(Number(args.keySignature))) {
          curr.keySignature = Math.max(-7, Math.min(7, Math.round(Number(args.keySignature)))) as KeySignature
        }
        if (args.timeSignature && typeof args.timeSignature === 'object') {
          const ts = args.timeSignature as Record<string, unknown>
          curr.timeSignature = {
            numerator: Math.max(1, Math.min(16, Math.round(Number(ts.numerator) || 4))),
            denominator: ([1, 2, 4, 8, 16].includes(Number(ts.denominator))
              ? Number(ts.denominator)
              : 4) as TimeSignature['denominator'],
          }
        }
        if (args.pickupBeats !== undefined && Number.isFinite(Number(args.pickupBeats))) {
          curr.pickupBeats = Math.max(0.25, Number(args.pickupBeats))
        }
        if (typeof args.barlineLeft === 'string') curr.barlineLeft = args.barlineLeft as BarlineType
        if (typeof args.barlineRight === 'string') curr.barlineRight = args.barlineRight as BarlineType
        if (Array.isArray(args.voltaNumbers)) {
          curr.volta = { numbers: args.voltaNumbers.map(Number).filter((n) => n >= 1) }
        }
        if (Array.isArray(args.navigation)) {
          curr.navigation = args.navigation.filter((n): n is NavigationMarkType => typeof n === 'string')
        }
        if (Array.isArray(args.chordSymbols)) {
          curr.chordSymbols = args.chordSymbols
            .filter((c): c is { beatOffset: number; text: string } => Boolean(c && typeof c === 'object'))
            .map((c) => ({ beatOffset: Math.max(0, Number(c.beatOffset) || 0), text: String(c.text || '') }))
            .filter((c) => c.text.trim().length > 0)
        }
        if (args.tempoChange && typeof args.tempoChange === 'object') {
          const tc = args.tempoChange as Record<string, unknown>
          curr.tempoChange = {
            bpm: tc.bpm !== undefined ? Number(tc.bpm) : undefined,
            text: typeof tc.text === 'string' ? tc.text : undefined,
            gradual: tc.gradual === 'rit' || tc.gradual === 'accel' ? tc.gradual : undefined,
          }
        }
        metaMap[mIdx] = curr
        return { ...prev, measureMeta: metaMap }
      })
      return { ok: true, mutated: true, data: { measureIndex: mIdx } }
    }

    case 'set_staff_expression': {
      const rawVoiceId = typeof args.voiceId === 'string' ? args.voiceId.trim() : ''
      const mIdx = Math.max(0, Math.floor(Number(args.measureIndex ?? 0)))
      const state = controller.getState()
      const voiceId = resolveVoiceId(state.voices, rawVoiceId)
      if (!voiceId) {
        return { ok: false, mutated: false, data: { error: `Voce "${rawVoiceId}" non trovata.` } }
      }
      controller.mutateDraft((prev) => {
        const smm = { ...(prev.staffMeasureMeta ?? {}) }
        const k = measureKey(voiceId, mIdx)
        const curr = { ...(smm[k] ?? {}) }
        if (typeof args.clefChange === 'string' && VALID_CLEFS.has(args.clefChange)) {
          curr.clefChange = args.clefChange as ClefType
        }
        if (Array.isArray(args.dynamics)) {
          curr.dynamics = args.dynamics.map((d: Record<string, unknown>) => ({
            beatOffset: Math.max(0, Number(d.beatOffset) || 0),
            value: String(d.value || 'mf') as DynamicType,
          }))
        }
        if (Array.isArray(args.expressionTexts)) {
          curr.expressionTexts = args.expressionTexts.map((e: Record<string, unknown>) => ({
            beatOffset: Math.max(0, Number(e.beatOffset) || 0),
            text: String(e.text || ''),
          }))
        }
        smm[k] = curr
        return { ...prev, staffMeasureMeta: smm }
      })
      return { ok: true, mutated: true, data: { voiceId, measureIndex: mIdx } }
    }

    case 'add_spanner': {
      const state = controller.getState()
      const rawVoiceId = typeof args.voiceId === 'string' ? args.voiceId.trim() : ''
      const voiceId = resolveVoiceId(state.voices, rawVoiceId) ?? rawVoiceId
      const kind = String(args.kind || '')
      const startMeasure = Math.max(0, Math.floor(Number(args.startMeasure ?? 0)))
      const endMeasure = Math.max(startMeasure, Math.floor(Number(args.endMeasure ?? startMeasure)))
      const startBeat = Math.max(0, Number(args.startBeat ?? 0))
      const endBeat = Math.max(0, Number(args.endBeat ?? 3))
      const id = `sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

      controller.mutateDraft((prev) => {
        const sp = prev.spanners ? structuredClone(prev.spanners) : emptySpanners()
        if (kind === 'crescendo' || kind === 'diminuendo') {
          sp.hairpins.push({ id, voiceId, kind, startMeasure, startBeat, endMeasure, endBeat })
        } else if (kind === '8va' || kind === '8vb' || kind === '15ma' || kind === '15mb') {
          sp.ottavas.push({ id, voiceId, kind, startMeasure, startBeat, endMeasure, endBeat })
        } else if (kind === 'pedal') {
          sp.pedals.push({ id, voiceId, startMeasure, startBeat, endMeasure, endBeat })
        }
        return { ...prev, spanners: sp }
      })
      return { ok: true, mutated: true, data: { id, kind, voiceId, startMeasure, endMeasure } }
    }

    case 'set_page_count': {
      const rawCount = Number(args.pageCount)
      if (!Number.isFinite(rawCount)) {
        return { ok: false, mutated: false, data: { error: 'pageCount non valido.' } }
      }
      const clamped = Math.max(1, Math.min(20, Math.round(rawCount)))
      const next = controller.mutateDraft((prev) => ({ ...prev, pageCount: clamped }))
      return {
        ok: true,
        mutated: true,
        data: { pageCount: next.pageCount, totalMeasures: computeTotalMeasures(next.pageCount, next.voices.length) },
      }
    }

    case 'add_voice': {
      const voiceName = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : ''
      const clef = typeof args.clef === 'string' && VALID_CLEFS.has(args.clef) ? (args.clef as ClefType) : null
      if (!voiceName || !clef) {
        return { ok: false, mutated: false, data: { error: 'name e clef validi sono obbligatori.' } }
      }
      const existingState = controller.getState()
      const requestedId =
        typeof args.voiceId === 'string'
          ? args.voiceId.trim().replace(/[^a-zA-Z0-9_-]/g, '')
          : ''
      const newId =
        requestedId && !existingState.voices.some((v) => v.id === requestedId)
          ? requestedId
          : `voice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const next = controller.mutateDraft((prev) => ({
        ...prev,
        voices: [
          ...prev.voices,
          {
            id: newId,
            name: voiceName,
            clef,
            instrumentProgram:
              args.instrumentProgram !== undefined ? Math.max(0, Math.min(127, Number(args.instrumentProgram))) : 0,
            transposeSemitones:
              args.transposeSemitones !== undefined ? Number(args.transposeSemitones) : 0,
            groupId: typeof args.groupId === 'string' ? args.groupId : undefined,
            staffBracket:
              args.staffBracket === 'brace' || args.staffBracket === 'bracket' || args.staffBracket === 'none'
                ? args.staffBracket
                : undefined,
            isPercussion: clef === 'percussion',
            volume: 0.85,
            pan: 0,
          },
        ],
      }))
      return { ok: true, mutated: true, data: { voiceId: newId, name: voiceName, clef, totalVoices: next.voices.length } }
    }

    case 'remove_voice': {
      const voiceId = typeof args.voiceId === 'string' ? args.voiceId.trim() : ''
      const state = controller.getState()
      if (!state.voices.some((v) => v.id === voiceId) || state.voices.length <= 1) {
        return { ok: false, mutated: false, data: { error: 'Impossibile rimuovere la voce.' } }
      }
      const clearMeasures = args.clearMeasures !== false
      const next = controller.mutateDraft((prev) => {
        const voices = prev.voices.filter((v) => v.id !== voiceId)
        if (!clearMeasures) return { ...prev, voices }
        const measures: Record<string, ScoreEvent[]> = {}
        const prefix = `${voiceId}:`
        for (const [k, list] of Object.entries(prev.measures)) {
          if (!k.startsWith(prefix)) measures[k] = list
        }
        return { ...prev, voices, measures }
      })
      return { ok: true, mutated: true, data: { removedVoiceId: voiceId, remainingVoices: next.voices } }
    }

    case 'update_voice': {
      const voiceId = typeof args.voiceId === 'string' ? args.voiceId.trim() : ''
      const state = controller.getState()
      const existing = state.voices.find((v) => v.id === voiceId)
      if (!existing) {
        return { ok: false, mutated: false, data: { error: `Voce "${voiceId}" non trovata.` } }
      }
      controller.mutateDraft((prev) => ({
        ...prev,
        voices: prev.voices.map((v) =>
          v.id === voiceId
            ? {
                ...v,
                name: typeof args.name === 'string' && args.name.trim() ? args.name.trim() : v.name,
                clef: typeof args.clef === 'string' && VALID_CLEFS.has(args.clef) ? (args.clef as ClefType) : v.clef,
                instrumentProgram:
                  args.instrumentProgram !== undefined ? Number(args.instrumentProgram) : v.instrumentProgram,
                transposeSemitones:
                  args.transposeSemitones !== undefined ? Number(args.transposeSemitones) : v.transposeSemitones,
              }
            : v,
        ),
      }))
      return { ok: true, mutated: true, data: { voiceId } }
    }

    case 'write_measures': {
      const rawEdits = Array.isArray(args.edits) ? args.edits : []
      if (rawEdits.length === 0) {
        return { ok: false, mutated: false, data: { error: 'edits deve essere un array non vuoto.' } }
      }
      const autoExpandPages = args.autoExpandPages !== false
      const state = controller.getState()

      const parsedEdits: Array<{
        voiceId: string
        measureIndex: number
        layer: LayerIndex
        mode: 'replace' | 'append'
        events: ScoreEvent[]
      }> = []

      for (const item of rawEdits as Array<Record<string, unknown>>) {
        if (!item || typeof item !== 'object') continue
        const rawVoiceId = typeof item.voiceId === 'string' ? item.voiceId.trim() : ''
        const voiceId = resolveVoiceId(state.voices, rawVoiceId)
        if (!voiceId) continue
        const measureIndex = Number(item.measureIndex)
        if (!Number.isInteger(measureIndex) || measureIndex < 0) continue
        const layer = ([1, 2, 3, 4].includes(Number(item.layer)) ? Number(item.layer) : 1) as LayerIndex
        const mode = item.mode === 'append' ? 'append' : 'replace'
        const events = (Array.isArray(item.events) ? item.events : [])
          .map(sanitizeScoreEvent)
          .filter((ev): ev is ScoreEvent => ev !== null)
        parsedEdits.push({ voiceId, measureIndex, layer, mode, events })
      }

      if (parsedEdits.length === 0) {
        return { ok: false, mutated: false, data: { error: 'Nessuna modifica valida.' } }
      }

      const minMeasureWritten = parsedEdits.reduce((min, e) => Math.min(min, e.measureIndex), Infinity)
      const maxMeasureWritten = parsedEdits.reduce((max, e) => Math.max(max, e.measureIndex), 0)
      const next = controller.mutateDraft((prev) => {
        const nextMeasures = { ...prev.measures }
        for (const edit of parsedEdits) {
          const key = measureKey(edit.voiceId, edit.measureIndex, edit.layer)
          nextMeasures[key] =
            edit.mode === 'append'
              ? [...(nextMeasures[key] ?? []), ...edit.events]
              : edit.events
        }
        const neededPages = autoExpandPages
          ? Math.max(prev.pageCount, requiredPagesForMeasure(maxMeasureWritten, prev.voices.length))
          : prev.pageCount
        return { ...prev, pageCount: neededPages, measures: nextMeasures }
      })

      const EPS = 0.005
      const writtenSummary = parsedEdits.map((edit) => {
        const key = measureKey(edit.voiceId, edit.measureIndex, edit.layer)
        const finalEvents = next.measures[key] ?? []
        const totalBeats = computeMeasureBeats(finalEvents)
        const expectedBeats = getMeasureCapacityBeats(next, edit.measureIndex)
        const status =
          finalEvents.length === 0
            ? 'empty'
            : totalBeats < expectedBeats - EPS
              ? 'underfull'
              : totalBeats > expectedBeats + EPS
                ? 'overfull'
                : 'ok'
        return { voiceId: edit.voiceId, measureIndex: edit.measureIndex, layer: edit.layer, totalBeats, expectedBeats, status }
      })

      const validation = validateScoreMeasures(
        next,
        Number.isFinite(minMeasureWritten) ? minMeasureWritten : 0,
        maxMeasureWritten,
      )

      return {
        ok: true,
        mutated: true,
        data: {
          appliedCount: parsedEdits.length,
          pageCount: next.pageCount,
          valid: validation.valid,
          ...(validation.issues.length > 0 ? { issues: validation.issues } : {}),
          written: writtenSummary,
        },
      }
    }

    case 'edit_measure_event': {
      const voiceId = typeof args.voiceId === 'string' ? args.voiceId.trim() : ''
      const measureIndex = Number(args.measureIndex)
      const layer = ([1, 2, 3, 4].includes(Number(args.layer)) ? Number(args.layer) : 1) as LayerIndex
      const action = typeof args.action === 'string' ? args.action : ''
      const eventIndex = Number(args.eventIndex)
      const state = controller.getState()
      if (!state.voices.some((v) => v.id === voiceId) || !Number.isInteger(measureIndex) || measureIndex < 0) {
        return { ok: false, mutated: false, data: { error: 'Parametri non validi.' } }
      }
      const key = measureKey(voiceId, measureIndex, layer)
      const currentList = state.measures[key] ?? []

      if (action === 'delete') {
        if (eventIndex >= currentList.length) {
          return { ok: false, mutated: false, data: { error: 'eventIndex fuori range.' } }
        }
        controller.mutateDraft((prev) => {
          const list = [...(prev.measures[key] ?? [])]
          list.splice(eventIndex, 1)
          return { ...prev, measures: { ...prev.measures, [key]: list } }
        })
        return { ok: true, mutated: true, data: { voiceId, measureIndex } }
      }

      const sanitized = sanitizeScoreEvent(args.event)
      if (!sanitized) return { ok: false, mutated: false, data: { error: 'event non valido.' } }

      controller.mutateDraft((prev) => {
        const list = [...(prev.measures[key] ?? [])]
        if (action === 'update' && eventIndex < list.length) list[eventIndex] = sanitized
        else if (action === 'insert') list.splice(Math.min(eventIndex, list.length), 0, sanitized)
        return { ...prev, measures: { ...prev.measures, [key]: list } }
      })
      return { ok: true, mutated: true, data: { voiceId, measureIndex } }
    }

    case 'clear_measures': {
      const state = controller.getState()
      const fromMeasure = Math.max(0, Math.floor(Number(args.fromMeasure ?? 0)))
      const toMeasure = Math.max(fromMeasure, Math.floor(Number(args.toMeasure ?? fromMeasure)))
      const voiceId = typeof args.voiceId === 'string' && args.voiceId.trim() ? args.voiceId.trim() : null
      const targetVoices = voiceId ? state.voices.filter((v) => v.id === voiceId) : state.voices
      let cleared = 0
      controller.mutateDraft((prev) => {
        const nextMeasures = { ...prev.measures }
        for (const voice of targetVoices) {
          for (let m = fromMeasure; m <= toMeasure; m++) {
            for (const l of [1, 2, 3, 4] as LayerIndex[]) {
              const key = measureKey(voice.id, m, l)
              if (nextMeasures[key]?.length) {
                delete nextMeasures[key]
                cleared++
              }
            }
          }
        }
        return { ...prev, measures: nextMeasures }
      })
      return { ok: true, mutated: cleared > 0, data: { clearedMeasures: cleared } }
    }

    case 'transpose_measures': {
      const voiceId = typeof args.voiceId === 'string' ? args.voiceId.trim() : ''
      const fromMeasure = Math.max(0, Math.floor(Number(args.fromMeasure ?? 0)))
      const toMeasure = Math.max(fromMeasure, Math.floor(Number(args.toMeasure ?? fromMeasure)))
      const diatonicSteps = args.diatonicSteps !== undefined ? Math.round(Number(args.diatonicSteps)) : 0
      const chromaticSemitones =
        args.chromaticSemitones !== undefined ? Math.round(Number(args.chromaticSemitones)) : 0
      const state = controller.getState()
      if (!state.voices.some((v) => v.id === voiceId) || (diatonicSteps === 0 && chromaticSemitones === 0)) {
        return { ok: false, mutated: false, data: { error: 'Parametri trasposizione non validi.' } }
      }

      let transposedNotes = 0
      controller.mutateDraft((prev) => {
        const nextMeasures = { ...prev.measures }
        for (let m = fromMeasure; m <= toMeasure; m++) {
          const clef = getEffectiveClef(prev, voiceId, m)
          const ks = getEffectiveKeySignature(prev, m)
          for (const l of [1, 2, 3, 4] as LayerIndex[]) {
            const key = measureKey(voiceId, m, l)
            const list = nextMeasures[key]
            if (!list || list.length === 0) continue
            nextMeasures[key] = list.map((ev) => {
              if (ev.kind !== 'note') return ev
              const nextNotes = getEventNotes(ev).map((n) => {
                transposedNotes++
                if (chromaticSemitones !== 0) {
                  const t = transposePitchChromatic(n.step, n.accidental, clef, chromaticSemitones, ks, ks)
                  return { ...n, step: t.step, accidental: t.accidental }
                }
                return { ...n, step: Math.max(MIN_STEP, Math.min(MAX_STEP, n.step + diatonicSteps)) }
              })
              return normalizeNoteEvent({ ...ev, notes: nextNotes })
            })
          }
        }
        return { ...prev, measures: nextMeasures }
      })
      return { ok: true, mutated: transposedNotes > 0, data: { voiceId, transposedNotes } }
    }

    case 'play_score': {
      const res = controller.playScore({
        fromMeasure: args.fromMeasure !== undefined ? Number(args.fromMeasure) : undefined,
        toMeasure: args.toMeasure !== undefined ? Number(args.toMeasure) : undefined,
        voiceIds: Array.isArray(args.voiceIds) ? args.voiceIds.map(String) : undefined,
        tempoBpm: args.tempoBpm !== undefined ? Number(args.tempoBpm) : undefined,
      })
      return { ok: res.started, mutated: false, data: { ...res } }
    }

    case 'stop_playback': {
      return { ok: true, mutated: false, data: controller.stopPlayback() }
    }

    case 'preview_notes': {
      const clef = typeof args.clef === 'string' && VALID_CLEFS.has(args.clef) ? (args.clef as ClefType) : 'treble'
      const tempoBpm = args.tempoBpm !== undefined ? Number(args.tempoBpm) : undefined
      const rawNotes = Array.isArray(args.notes) ? args.notes.slice(0, 16) : []
      const notes: PreviewNoteInput[] = []
      for (const item of rawNotes) {
        const sanitized = sanitizeScoreEvent({ ...(item as object), kind: 'note' })
        if (sanitized && sanitized.kind === 'note') {
          notes.push({
            step: sanitized.step,
            duration: sanitized.duration,
            accidental: sanitized.accidental,
            dots: sanitized.dots,
            tuplet: sanitized.tuplet,
          })
        }
      }
      if (notes.length === 0) return { ok: false, mutated: false, data: { error: 'Nessuna nota valida.' } }
      return { ok: true, mutated: false, data: controller.previewNotes(clef, notes, tempoBpm) }
    }

    default:
      return { ok: false, mutated: false, data: { error: `Tool sconosciuto: "${name}".` } }
  }
}
