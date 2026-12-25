import { describe, expect, it } from 'vitest'
import { computeMeasureGroups } from '../beaming'
import { layoutChordNotes } from '../collisions'
import {
  computeCrossStaffMeasureXMap,
  computeSystemMeasureWidths,
  computeVoiceTopYs,
  STAFF_SPACING_GRAND,
  STAFF_SPACING_NORMAL,
} from '../layout'
import { migrateScoreSnapshot, type PitchNote, type ScoreEvent } from '../types'

describe('music/beaming, collisions & layout', () => {
  it('beams 6/8 into groups of 3 eighths and 4/4 into groups of 4 eighths', () => {
    const sixEighths: ScoreEvent[] = Array.from({ length: 6 }, (_, i) => ({
      id: `e${i}`,
      kind: 'note',
      step: 0,
      accidental: null,
      duration: 'eighth',
    }))
    const xs = sixEighths.map((_, i) => 50 + i * 25)

    const in68 = computeMeasureGroups(sixEighths, xs, 40, new Set(), {
      timeSignature: { numerator: 6, denominator: 8 },
    })
    expect(in68.beamGroups).toHaveLength(2)
    expect(in68.beamGroups[0].indices).toEqual([0, 1, 2])
    expect(in68.beamGroups[1].indices).toEqual([3, 4, 5])

    const eightEighths: ScoreEvent[] = Array.from({ length: 8 }, (_, i) => ({
      id: `f${i}`,
      kind: 'note',
      step: 0,
      accidental: null,
      duration: 'eighth',
    }))
    const xs8 = eightEighths.map((_, i) => 50 + i * 20)
    const in44 = computeMeasureGroups(eightEighths, xs8, 40, new Set(), {
      timeSignature: { numerator: 4, denominator: 4 },
    })
    expect(in44.beamGroups).toHaveLength(2)
    expect(in44.beamGroups[0].indices).toEqual([0, 1, 2, 3])
    expect(in44.beamGroups[1].indices).toEqual([4, 5, 6, 7])
  })

  it('groups generic quintuplets (5:4) with numeral 5', () => {
    const quint: ScoreEvent[] = Array.from({ length: 5 }, (_, i) => ({
      id: `q${i}`,
      kind: 'note',
      step: -2,
      accidental: null,
      duration: 'sixteenth',
      tuplet: { actual: 5, normal: 4, id: 't1' },
    }))
    const xs = quint.map((_, i) => 50 + i * 18)
    const res = computeMeasureGroups(quint, xs, 40, new Set())
    expect(res.tupletGroups).toHaveLength(1)
    expect(res.tupletGroups[0].actual).toBe(5)
    expect(res.tupletGroups[0].indices).toHaveLength(5)
  })

  it('resolves chord second-interval notehead displacement and accidental stacking', () => {
    // C4 (-6), D4 (-5) [second], E4 (-4) [second from D4] — all with sharps
    const notes: PitchNote[] = [
      { id: 'c', step: -6, accidental: 'sharp' },
      { id: 'd', step: -5, accidental: 'sharp' },
      { id: 'e', step: -4, accidental: 'sharp' },
    ]
    const laid = layoutChordNotes(notes, 60, true, 6.1)
    // Bottom note stays at dx=0, middle (second) displaces right, top returns to dx=0
    expect(laid[0].dx).toBe(0)
    expect(laid[1].dx).toBeGreaterThan(0)
    expect(laid[2].dx).toBe(0)
    // All 3 sharps are within <4 steps of each other -> 3 distinct accidental columns
    const accCols = new Set(laid.map((l) => l.accidentalDx))
    expect(accCols.size).toBe(3)
  })

  it('aligns simultaneous beats vertically across different voices and gives denser measures more width', () => {
    const snap = migrateScoreSnapshot({
      title: 'Test',
      subtitle: '',
      composer: '',
      tempo: '120',
      pageCount: 1,
      voices: [
        { id: 'v1', name: 'Piano RH', clef: 'treble', groupId: 'piano', staffBracket: 'brace' },
        { id: 'v2', name: 'Piano LH', clef: 'bass', groupId: 'piano', staffBracket: 'brace' },
        { id: 'v3', name: 'Violin', clef: 'treble' },
      ],
      measures: {
        // Measure 0: v1 has 4 quarters, v2 has 2 halves -> beat 2 must map to exact same X
        'v1:0': [
          { id: 'a1', kind: 'note', step: 0, accidental: null, duration: 'quarter' },
          { id: 'a2', kind: 'note', step: 1, accidental: null, duration: 'quarter' },
          { id: 'a3', kind: 'note', step: 2, accidental: null, duration: 'quarter' },
          { id: 'a4', kind: 'note', step: 3, accidental: null, duration: 'quarter' },
        ],
        'v2:0': [
          { id: 'b1', kind: 'note', step: 0, accidental: null, duration: 'half' },
          { id: 'b2', kind: 'note', step: -2, accidental: null, duration: 'half' },
        ],
        // Measure 1: very dense (8 sixteenths)
        'v1:1': Array.from({ length: 8 }, (_, i) => ({
          id: `s${i}`,
          kind: 'note' as const,
          step: 0,
          accidental: 'sharp' as const,
          duration: 'sixteenth' as const,
        })),
      },
    })

    const xMap = computeCrossStaffMeasureXMap(snap, 0, 100, 200)
    expect(xMap.onsets).toEqual([0, 1, 2, 3])
    expect(xMap.beatToX(2)).toBeGreaterThan(xMap.beatToX(1))
    expect(xMap.beatToX(3)).toBeGreaterThan(xMap.beatToX(2))

    const widths = computeSystemMeasureWidths(snap, [0, 1, 2, 3], 600)
    expect(widths[1]).toBeGreaterThan(widths[2])
    expect(widths.reduce((a, b) => a + b, 0)).toBeCloseTo(600, 3)

    const ys = computeVoiceTopYs(snap.voices, 32)
    expect(ys[1] - ys[0]).toBeLessThan(ys[2] - ys[1])
    expect(ys[1] - ys[0]).toBe(42 + STAFF_SPACING_GRAND)
    expect(ys[2] - ys[1]).toBe(42 + STAFF_SPACING_NORMAL)
  })
})
