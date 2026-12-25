import {
  DURATION_META,
  getEventBeats,
  getEventNotes,
  type LayerIndex,
  type ScoreEvent,
  type TimeSignature,
} from './types'

export const LINE_GAP = 10.5
export const STAFF_HEIGHT = LINE_GAP * 4

export interface BeamOverride {
  stemUp: boolean
  tipY: number
}

export interface ComputedBeamGroup {
  indices: number[]
  stemUp: boolean
  stemXs: number[]
  tipYs: number[]
  beamCounts: number[]
  allSelected: boolean
}

export interface ComputedTupletGroup {
  indices: number[]
  actual: number
  normal: number
  x1: number
  x2: number
  y: number
  above: boolean
  isFullyBeamed: boolean
}

/**
 * Returns the beat group boundaries (in quarter-note beats) for meter-aware beaming.
 * - 6/8, 9/8, 12/8: compound groups of 1.5 quarter beats (dotted quarter = 3 eighths)
 * - 4/4, 2/2: groups of 2 quarter beats (beats 1-2, beats 3-4)
 * - 3/4, 2/4, 5/4, others: groups of 1 quarter beat (or denominator beat)
 */
export function getBeamGroupSizeBeats(ts: TimeSignature): number {
  if (ts.denominator === 8 && ts.numerator >= 6 && ts.numerator % 3 === 0) {
    return 1.5
  }
  if ((ts.numerator === 4 && ts.denominator === 4) || (ts.numerator === 2 && ts.denominator === 2)) {
    return 2
  }
  if (ts.denominator === 8) {
    return 1
  }
  return 4 / ts.denominator
}

function getBeamBucket(beatOffset: number, groupSize: number): number {
  return Math.floor((beatOffset + 0.0001) / groupSize)
}

/**
 * Computes beam groups and generic tuplet brackets for a single layer in a measure.
 */
export function computeMeasureGroups(
  events: ScoreEvent[],
  xs: number[],
  topY: number,
  selectedEventIds: Set<string>,
  options?: {
    timeSignature?: TimeSignature
    layer?: LayerIndex
    hasMultipleLayers?: boolean
  },
): {
  beamOverrides: Record<number, BeamOverride>
  beamGroups: ComputedBeamGroup[]
  tupletGroups: ComputedTupletGroup[]
} {
  const middleY = topY + LINE_GAP * 2
  const ts = options?.timeSignature ?? { numerator: 4, denominator: 4 }
  const groupSize = getBeamGroupSizeBeats(ts)
  const layer = options?.layer ?? 1
  const forceStemDir: boolean | null = options?.hasMultipleLayers
    ? layer % 2 === 1
    : null

  // Precompute beat offsets for each event
  const beatOffsets: number[] = []
  let accBeats = 0
  for (const ev of events) {
    beatOffsets.push(accBeats)
    accBeats += getEventBeats(ev)
  }

  const beamOverrides: Record<number, BeamOverride> = {}
  const beamGroups: ComputedBeamGroup[] = []
  const indexToBeamGroup = new Map<number, ComputedBeamGroup>()

  let i = 0
  while (i < events.length) {
    const ev = events[i]
    const bc = ev.kind === 'note' ? DURATION_META[ev.duration].beamCount : 0
    if (ev.kind !== 'note' || bc === 0) {
      i++
      continue
    }

    const startTuplet = ev.tuplet
    const startBucket = getBeamBucket(beatOffsets[i], groupSize)
    const run: number[] = []

    while (i < events.length) {
      const curr = events[i]
      if (curr.kind !== 'note') break
      const currBc = DURATION_META[curr.duration].beamCount
      if (currBc === 0) break

      // Do not mix different tuplets
      const sameTuplet =
        Boolean(curr.tuplet) === Boolean(startTuplet) &&
        curr.tuplet?.actual === startTuplet?.actual &&
        curr.tuplet?.normal === startTuplet?.normal &&
        curr.tuplet?.id === startTuplet?.id
      if (!sameTuplet) break

      if (startTuplet) {
        if (run.length >= startTuplet.actual) break
        run.push(i)
        i++
      } else {
        const currBucket = getBeamBucket(beatOffsets[i], groupSize)
        if (run.length > 0 && currBucket !== startBucket) break
        // Cap single beam group at 4 eighth-equivalent notes unless 16ths inside same beat
        if (run.length >= 8) break
        run.push(i)
        i++
      }
    }

    if (run.length >= 2) {
      let furthestStep = 0
      let maxBeams = 1
      for (const idx of run) {
        const n = events[idx]
        if (n.kind !== 'note') continue
        for (const p of getEventNotes(n)) {
          if (Math.abs(p.step) > Math.abs(furthestStep)) furthestStep = p.step
        }
        maxBeams = Math.max(maxBeams, DURATION_META[n.duration].beamCount)
      }
      const stemUp = forceStemDir !== null ? forceStemDir : furthestStep < 0
      const baseStemLen = LINE_GAP * (3.45 + Math.max(0, (maxBeams - 2) * 0.6))
      const minStemLen = LINE_GAP * (2.6 + Math.max(0, (maxBeams - 2) * 0.55))

      const stemXs = run.map((idx) => (stemUp ? xs[idx] + 5.5 : xs[idx] - 5.5))
      // For chords, use the notehead closest to the beam for clearance
      const anchorYs = run.map((idx) => {
        const n = events[idx]
        if (n.kind !== 'note') return middleY
        const pitches = getEventNotes(n)
        const extremeStep = stemUp
          ? Math.max(...pitches.map((p) => p.step))
          : Math.min(...pitches.map((p) => p.step))
        return middleY - extremeStep * (LINE_GAP / 2)
      })

      const firstX = stemXs[0]
      const lastX = stemXs[stemXs.length - 1]
      const spanX = Math.max(1, lastX - firstX)
      const rawY0 = anchorYs[0] + (stemUp ? -baseStemLen : baseStemLen)
      const rawY1 = anchorYs[anchorYs.length - 1] + (stemUp ? -baseStemLen : baseStemLen)
      const maxDy = LINE_GAP * 1.15
      const dy = Math.max(-maxDy, Math.min(maxDy, rawY1 - rawY0))
      const slope = dy / spanX

      let shift = 0
      for (let k = 0; k < run.length; k++) {
        const lineY = rawY0 + slope * (stemXs[k] - firstX)
        if (stemUp) {
          const needed = anchorYs[k] - minStemLen
          if (lineY > needed) shift = Math.min(shift, needed - lineY)
        } else {
          const needed = anchorYs[k] + minStemLen
          if (lineY < needed) shift = Math.max(shift, needed - lineY)
        }
      }

      const tipYs = run.map((_, k) => rawY0 + shift + slope * (stemXs[k] - firstX))
      const beamCounts = run.map((idx) => DURATION_META[events[idx].duration].beamCount)
      const allSelected =
        selectedEventIds.size > 0 &&
        run.every((idx) => selectedEventIds.has(events[idx].id))

      const group: ComputedBeamGroup = {
        indices: run,
        stemUp,
        stemXs,
        tipYs,
        beamCounts,
        allSelected,
      }
      beamGroups.push(group)
      for (let k = 0; k < run.length; k++) {
        beamOverrides[run[k]] = { stemUp, tipY: tipYs[k] }
        indexToBeamGroup.set(run[k], group)
      }
    }
  }

  // Generic tuplet groups (triplets, duplets, quintuplets, sextuplets, septuplets, etc.)
  const tupletGroups: ComputedTupletGroup[] = []
  let t = 0
  while (t < events.length) {
    const tup = events[t].tuplet
    if (!tup || tup.actual < 2) {
      t++
      continue
    }
    const chunk: number[] = []
    while (
      t < events.length &&
      events[t].tuplet?.actual === tup.actual &&
      events[t].tuplet?.normal === tup.normal &&
      events[t].tuplet?.id === tup.id &&
      chunk.length < tup.actual
    ) {
      chunk.push(t)
      t++
    }
    if (chunk.length >= 2) {
      const firstBg = indexToBeamGroup.get(chunk[0])
      const isFullyBeamed =
        Boolean(firstBg) && chunk.every((idx) => indexToBeamGroup.get(idx) === firstBg)

      if (isFullyBeamed && firstBg) {
        const above = firstBg.stemUp
        const firstIdx = firstBg.indices.indexOf(chunk[0])
        const lastIdx = firstBg.indices.indexOf(chunk[chunk.length - 1])
        const x1 = firstBg.stemXs[firstIdx]
        const x2 = firstBg.stemXs[lastIdx]
        const yEdge = above
          ? Math.min(firstBg.tipYs[firstIdx], firstBg.tipYs[lastIdx]) - 9
          : Math.max(firstBg.tipYs[firstIdx], firstBg.tipYs[lastIdx]) + 15
        tupletGroups.push({
          indices: chunk,
          actual: tup.actual,
          normal: tup.normal,
          x1,
          x2,
          y: yEdge,
          above,
          isFullyBeamed: true,
        })
      } else {
        const x1 = xs[chunk[0]] - 7
        const x2 = xs[chunk[chunk.length - 1]] + 7
        let minTop = topY - 12
        for (const idx of chunk) {
          const ev = events[idx]
          if (ev.kind === 'note') {
            const topStep = Math.max(...getEventNotes(ev).map((p) => p.step))
            const ny = middleY - topStep * (LINE_GAP / 2)
            const ov = beamOverrides[idx]
            const topEdge = ov ? Math.min(ny, ov.tipY) : ny - LINE_GAP * 3.2
            minTop = Math.min(minTop, topEdge - 10)
          }
        }
        tupletGroups.push({
          indices: chunk,
          actual: tup.actual,
          normal: tup.normal,
          x1,
          x2,
          y: minTop,
          above: true,
          isFullyBeamed: false,
        })
      }
    }
  }

  return { beamOverrides, beamGroups, tupletGroups }
}
