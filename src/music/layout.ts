import { LINE_GAP, STAFF_HEIGHT } from './beaming'
import {
  getEffectiveKeySignature,
  getEffectiveTimeSignature,
  getKeySignatureGlyphPositions,
  getMeasureCapacityBeats,
} from './theory'
import {
  getEventBeats,
  getEventNotes,
  measureKey,
  type LayerIndex,
  type ScoreEvent,
  type ScoreSnapshot,
  type Voice,
} from './types'

export const STAFF_SPACING_NORMAL = 44
export const STAFF_SPACING_GRAND = 28

/**
 * Computes vertical Y top offsets for each voice, tightening spacing inside Grand Staff pairs.
 */
export function computeVoiceTopYs(voices: Voice[], topPad: number): number[] {
  const ys: number[] = []
  let y = topPad
  for (let i = 0; i < voices.length; i++) {
    ys.push(y)
    if (i < voices.length - 1) {
      const curr = voices[i]
      const next = voices[i + 1]
      const sameGrandGroup =
        Boolean(curr.groupId) &&
        curr.groupId === next.groupId &&
        curr.staffBracket === 'brace'
      y += STAFF_HEIGHT + (sameGrandGroup ? STAFF_SPACING_GRAND : STAFF_SPACING_NORMAL)
    }
  }
  return ys
}

/**
 * Returns horizontal prefix width (in SVG px) required at the start of a measure
 * for mid-score clef, key signature, or time signature changes.
 */
export function computeMeasurePrefixWidth(
  snapshot: ScoreSnapshot,
  measureIndex: number,
  isFirstInSystem: boolean,
): number {
  let extra = 0
  const meta = snapshot.measureMeta?.[measureIndex]
  const prevKs = measureIndex > 0 ? getEffectiveKeySignature(snapshot, measureIndex - 1) : 0
  const currKs = getEffectiveKeySignature(snapshot, measureIndex)

  // Key signature drawn on system start OR whenever key changes mid-system
  if (isFirstInSystem || (meta?.keySignature !== undefined && currKs !== prevKs)) {
    const count = Math.abs(currKs)
    if (count > 0) extra += count * 8.5 + 8
  }

  // Time signature drawn on measure 0 OR whenever time signature changes
  if (measureIndex === 0 || meta?.timeSignature) {
    extra += 26
  }

  // Mid-score clef changes in any voice
  if (measureIndex > 0 && !isFirstInSystem) {
    const hasClefChange = snapshot.voices.some(
      (v) => snapshot.staffMeasureMeta?.[measureKey(v.id, measureIndex)]?.clefChange,
    )
    if (hasClefChange) extra += 26
  }

  return extra
}

/**
 * Computes proportional X coordinates for every rhythmic beat onset inside a measure,
 * unified across ALL voices and ALL layers so simultaneous beats align vertically.
 */
export function computeCrossStaffMeasureXMap(
  snapshot: ScoreSnapshot,
  measureIndex: number,
  contentLeftX: number,
  contentWidth: number,
): {
  beatToX: (beatOffset: number) => number
  onsets: number[]
} {
  const onsetSet = new Set<number>([0])

  for (const voice of snapshot.voices) {
    for (const layer of [1, 2, 3, 4] as LayerIndex[]) {
      const list = snapshot.measures[measureKey(voice.id, measureIndex, layer)]
      if (!list || list.length === 0) continue
      let cursor = 0
      for (const ev of list) {
        const rounded = Math.round(cursor * 10000) / 10000
        onsetSet.add(rounded)
        cursor += getEventBeats(ev)
      }
    }
  }

  const onsets = Array.from(onsetSet).sort((a, b) => a - b)
  const capacity = Math.max(0.5, getMeasureCapacityBeats(snapshot, measureIndex))
  const padLeft = Math.min(18, contentWidth * 0.12)
  const padRight = Math.min(16, contentWidth * 0.1)
  const usableW = Math.max(20, contentWidth - padLeft - padRight)

  if (onsets.length <= 1) {
    const centerX = contentLeftX + padLeft + usableW * 0.18
    return {
      onsets,
      beatToX: (b) =>
        contentLeftX +
        padLeft +
        Math.min(1, Math.max(0, b / capacity)) * usableW * 0.85 +
        (b === 0 ? centerX - (contentLeftX + padLeft) : 0),
    }
  }

  // Logarithmic duration weighting (engraving standard: 16ths get more relative room than wholes)
  const weights: number[] = []
  let totalWeight = 0
  for (let i = 0; i < onsets.length; i++) {
    const nextBeat = i + 1 < onsets.length ? onsets[i + 1] : Math.max(capacity, onsets[i] + 0.5)
    const delta = Math.max(0.0625, nextBeat - onsets[i])
    const w = 0.55 + Math.log2(delta * 16 + 1) * 0.45
    weights.push(w)
    totalWeight += w
  }

  const onsetXs: number[] = []
  let running = 0
  for (let i = 0; i < onsets.length; i++) {
    onsetXs.push(contentLeftX + padLeft + (running / Math.max(0.001, totalWeight)) * usableW)
    running += weights[i]
  }

  const beatToX = (beatOffset: number): number => {
    const target = Math.round(beatOffset * 10000) / 10000
    const exactIdx = onsets.indexOf(target)
    if (exactIdx !== -1) return onsetXs[exactIdx]

    // Interpolate between surrounding onsets
    for (let i = 0; i < onsets.length - 1; i++) {
      if (target >= onsets[i] && target <= onsets[i + 1]) {
        const ratio = (target - onsets[i]) / Math.max(0.0001, onsets[i + 1] - onsets[i])
        return onsetXs[i] + ratio * (onsetXs[i + 1] - onsetXs[i])
      }
    }
    return onsetXs[onsetXs.length - 1]
  }

  return { beatToX, onsets }
}

/**
 * Estimates the minimum horizontal width needed for a measure based on event density,
 * accidentals, lyrics, and attribute prefixes.
 */
export function estimateMeasureMinWidth(
  snapshot: ScoreSnapshot,
  measureIndex: number,
  isFirstInSystem: boolean,
): number {
  let maxEvents = 0
  let accidentalBonus = 0

  for (const voice of snapshot.voices) {
    for (const layer of [1, 2, 3, 4] as LayerIndex[]) {
      const list = snapshot.measures[measureKey(voice.id, measureIndex, layer)]
      if (!list || list.length === 0) continue
      maxEvents = Math.max(maxEvents, list.length)
      for (const ev of list) {
        if (ev.kind === 'note') {
          const accCount = getEventNotes(ev).filter((n) => n.accidental !== null).length
          if (accCount > 0) accidentalBonus += Math.min(2, accCount) * 6
        }
      }
    }
  }

  const prefix = computeMeasurePrefixWidth(snapshot, measureIndex, isFirstInSystem)
  const eventSpace = Math.max(105, maxEvents * 24 + Math.min(48, accidentalBonus))
  return prefix + eventSpace
}

/**
 * Computes proportional measure widths for a system of `measureIndices` so dense measures
 * automatically receive more horizontal breathing room while filling `availableWidth`.
 */
export function computeSystemMeasureWidths(
  snapshot: ScoreSnapshot,
  measureIndices: number[],
  availableWidth: number,
): number[] {
  const mins = measureIndices.map((mIdx, localIdx) =>
    estimateMeasureMinWidth(snapshot, mIdx, localIdx === 0),
  )
  const totalMin = mins.reduce((a, b) => a + b, 0)
  if (totalMin <= 0) {
    const eq = availableWidth / Math.max(1, measureIndices.length)
    return measureIndices.map(() => eq)
  }
  return mins.map((w) => (w / totalMin) * availableWidth)
}

export function computeEventBeatOffsets(events: ScoreEvent[]): number[] {
  const out: number[] = []
  let cursor = 0
  for (const ev of events) {
    out.push(Math.round(cursor * 10000) / 10000)
    cursor += getEventBeats(ev)
  }
  return out
}

export function getKeySigDisplayWidth(
  snapshot: ScoreSnapshot,
  measureIndex: number,
): number {
  const ks = getEffectiveKeySignature(snapshot, measureIndex)
  if (ks === 0) return 0
  const pos = getKeySignatureGlyphPositions(ks, 'treble')
  return pos ? pos.steps.length * 8.5 + 8 : 0
}

export function getMeasureTimeSig(snapshot: ScoreSnapshot, measureIndex: number) {
  return getEffectiveTimeSignature(snapshot, measureIndex)
}

export function stepToY(step: number, topY: number): number {
  return topY + LINE_GAP * 2 - step * (LINE_GAP / 2)
}
