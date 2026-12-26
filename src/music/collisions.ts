import { LINE_GAP } from './beaming'
import type { PitchNote } from './types'

export interface PositionedChordNote {
  note: PitchNote
  /** Horizontal offset in px from the chord's center X (non-zero for seconds) */
  dx: number
  /** Vertical staff Y coordinate */
  y: number
  /** Accidental X offset (left of chord center, stacked into columns to prevent overlap) */
  accidentalDx: number | null
  /** Augmentation dot Y coordinate (shifted off staff lines and avoiding chord collisions) */
  dotY: number
}

const HEAD_WIDTH = 11.4
const ACC_COL_WIDTH = 10.5
/** Minimum vertical separation (in staff steps) before two accidentals collide in the same column */
const ACC_MIN_STEP_GAP = 4

/**
 * Computes collision-free horizontal/vertical positions for all noteheads, accidentals,
 * and augmentation dots within a single chord (or single note).
 */
export function layoutChordNotes(
  rawNotes: PitchNote[],
  middleY: number,
  stemUp: boolean,
  halfHeadW: number,
): PositionedChordNote[] {
  // Fast path for single-note events (avoids array copy, sort, Set/Map allocations)
  if (rawNotes.length === 1) {
    const n = rawNotes[0]
    const y = middleY - n.step * (LINE_GAP / 2)
    const dotStep = n.step % 2 === 0 ? n.step + 1 : n.step
    return [
      {
        note: n,
        dx: 0,
        y,
        accidentalDx: n.accidental ? -(halfHeadW + 9.5) : null,
        dotY: middleY - dotStep * (LINE_GAP / 2),
      },
    ]
  }

  const sorted = [...rawNotes].sort((a, b) => a.step - b.step)
  const displaced = new Set<string>()

  // Detect seconds (adjacent diatonic steps):
  // - stemUp: walk bottom-to-top; displace upper note of each second to the right (+HEAD_WIDTH)
  // - stemDown: walk top-to-bottom; displace lower note of each second to the left (-HEAD_WIDTH)
  if (stemUp) {
    let lastNonDisplacedStep: number | null = null
    for (const n of sorted) {
      if (lastNonDisplacedStep !== null && n.step - lastNonDisplacedStep === 1) {
        displaced.add(n.id)
      } else {
        lastNonDisplacedStep = n.step
      }
    }
  } else {
    let lastNonDisplacedStep: number | null = null
    for (let i = sorted.length - 1; i >= 0; i--) {
      const n = sorted[i]
      if (lastNonDisplacedStep !== null && lastNonDisplacedStep - n.step === 1) {
        displaced.add(n.id)
      } else {
        lastNonDisplacedStep = n.step
      }
    }
  }

  const hasLeftDisplaced = !stemUp && displaced.size > 0
  const baseAccOffset = -(halfHeadW + (hasLeftDisplaced ? HEAD_WIDTH : 0) + 9.5)

  // Stack accidentals into columns from top note downward
  const columns: number[][] = []
  const accOffsets = new Map<string, number>()
  for (let i = sorted.length - 1; i >= 0; i--) {
    const n = sorted[i]
    if (!n.accidental) continue
    let assignedCol = -1
    for (let c = 0; c < columns.length; c++) {
      const collides = columns[c].some((s) => Math.abs(s - n.step) < ACC_MIN_STEP_GAP)
      if (!collides) {
        assignedCol = c
        columns[c].push(n.step)
        break
      }
    }
    if (assignedCol === -1) {
      assignedCol = columns.length
      columns.push([n.step])
    }
    accOffsets.set(n.id, baseAccOffset - assignedCol * ACC_COL_WIDTH)
  }

  // Place augmentation dots avoiding staff lines and colliding dot slots
  const usedDotSteps = new Set<number>()
  return sorted.map((n) => {
    const isDisp = displaced.has(n.id)
    const dx = isDisp ? (stemUp ? HEAD_WIDTH : -HEAD_WIDTH) : 0
    const y = middleY - n.step * (LINE_GAP / 2)

    // Prefer upper space if note sits on a line (even step)
    let dotStep = n.step % 2 === 0 ? n.step + 1 : n.step
    if (usedDotSteps.has(dotStep)) {
      const alt = n.step % 2 === 0 ? n.step - 1 : dotStep + 2
      if (!usedDotSteps.has(alt)) dotStep = alt
    }
    usedDotSteps.add(dotStep)
    const dotY = middleY - dotStep * (LINE_GAP / 2)

    return {
      note: n,
      dx,
      y,
      accidentalDx: accOffsets.get(n.id) ?? null,
      dotY,
    }
  })
}
