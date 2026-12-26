import { describe, expect, it } from 'vitest'
import {
  autoFillMeasureWithRests,
  getEffectiveClef,
  getEffectiveKeySignature,
  getEffectiveTimeSignature,
  getKeySignatureAlterMap,
  getKeySignatureGlyphPositions,
  getMeasureCapacityBeats,
  insertEventIntoScore,
  resolveMeasureAccidentals,
  respellEnharmonic,
  splitNoteAcrossBarline,
  stepToMidi,
  timeSignatureToQuarterBeats,
  transposePitchChromatic,
} from '../theory'
import {
  getEventBeats,
  measureKey,
  migrateScoreSnapshot,
  parseMeasureKey,
  type NoteScoreEvent,
  type ScoreEvent,
  type ScoreSnapshot,
} from '../types'

describe('music/theory', () => {
  it('computes MIDI numbers accurately across all clefs and transpositions', () => {
    // Treble: step 0 = B4 (71), step -6 = C4 (60)
    expect(stepToMidi(0, 'treble')).toBe(71)
    expect(stepToMidi(-6, 'treble')).toBe(60)
    // Treble 8va & 8vb
    expect(stepToMidi(-6, 'treble8va')).toBe(72)
    expect(stepToMidi(-6, 'treble8vb')).toBe(48)
    // Alto clef: step 0 = C4 (60)
    expect(stepToMidi(0, 'alto')).toBe(60)
    // Tenor clef: step +2 = C4 (60), step 0 = A3 (57)
    expect(stepToMidi(2, 'tenor')).toBe(60)
    expect(stepToMidi(0, 'tenor')).toBe(57)
    // Bass clef: step 0 = D3 (50), step +6 = C4 (60)
    expect(stepToMidi(0, 'bass')).toBe(50)
    expect(stepToMidi(6, 'bass')).toBe(60)
    // Bass 8vb
    expect(stepToMidi(0, 'bass8vb')).toBe(38)
    // Bb Clarinet (-2 semitones): written C4 sounds Bb3 (58)
    expect(stepToMidi(-6, 'treble', null, { transposeSemitones: -2 })).toBe(58)
    // Double sharp / double flat
    expect(stepToMidi(-6, 'treble', 'doubleSharp')).toBe(62)
    expect(stepToMidi(0, 'treble', 'doubleFlat')).toBe(69)
  })

  it('applies key signatures and in-measure accidental persistence per octave', () => {
    // G major (+1): F is sharp
    expect(getKeySignatureAlterMap(1)[3]).toBe(1)
    expect(getKeySignatureGlyphPositions(1, 'treble')).toEqual({
      accidental: 'sharp',
      steps: [4],
    })
    // Bb major (-2): B and E are flat
    const bbMap = getKeySignatureAlterMap(-2)
    expect(bbMap[6]).toBe(-1)
    expect(bbMap[2]).toBe(-1)

    // In-measure accidental persistence:
    // Measure in G major (F#):
    // 1) F#5 (step 4, acc null -> +1 from key)
    // 2) F5 natural (step 4, acc natural -> 0)
    // 3) F5 no acc (step 4, acc null -> stays 0 in same octave)
    // 4) F4 no acc (step -3, acc null -> still +1 from key in different octave)
    const events: ScoreEvent[] = [
      { id: 'e1', kind: 'note', step: 4, accidental: null, duration: 'quarter', notes: [{ id: 'n1', step: 4, accidental: null }] },
      { id: 'e2', kind: 'note', step: 4, accidental: 'natural', duration: 'quarter', notes: [{ id: 'n2', step: 4, accidental: 'natural' }] },
      { id: 'e3', kind: 'note', step: 4, accidental: null, duration: 'quarter', notes: [{ id: 'n3', step: 4, accidental: null }] },
      { id: 'e4', kind: 'note', step: -3, accidental: null, duration: 'quarter', notes: [{ id: 'n4', step: -3, accidental: null }] },
    ]
    const resolved = resolveMeasureAccidentals(events, 'treble', 1)
    expect(resolved.get('n1')).toBe(1)
    expect(resolved.get('n2')).toBe(0)
    expect(resolved.get('n3')).toBe(0)
    expect(resolved.get('n4')).toBe(1)
  })

  it('transposes chromatically with key-aware spelling and respells enharmonically', () => {
    // C4 (+2 semitones) in D major (+2) -> D4 (step -5, null)
    const up2 = transposePitchChromatic(-6, null, 'treble', 2, 0, 2)
    expect(stepToMidi(up2.step, 'treble', up2.accidental, { keySignature: 2 })).toBe(62)
    expect(up2.accidental).toBeNull()

    // C#4 respelled enharmonically -> Db4
    const respelled = respellEnharmonic(-6, 'sharp', 'treble', 0)
    expect(stepToMidi(respelled.step, 'treble', respelled.accidental)).toBe(61)
    expect(respelled.step).toBe(-5)
    expect(respelled.accidental).toBe('flat')
  })

  it('handles arbitrary time signatures, pickups, tuplets, auto-fill and barline splits', () => {
    expect(timeSignatureToQuarterBeats({ numerator: 6, denominator: 8 })).toBe(3)
    expect(timeSignatureToQuarterBeats({ numerator: 3, denominator: 4 })).toBe(3)
    expect(timeSignatureToQuarterBeats({ numerator: 5, denominator: 4 })).toBe(5)
    expect(timeSignatureToQuarterBeats({ numerator: 2, denominator: 2 })).toBe(4)

    // Quintuplet 5:4 of sixteenths = 0.25 * 4/5 = 0.2 beats each -> 5 = 1 beat
    expect(
      getEventBeats({ duration: 'sixteenth', tuplet: { actual: 5, normal: 4 } }) * 5,
    ).toBeCloseTo(1, 5)

    const snap: ScoreSnapshot = migrateScoreSnapshot({
      title: 'Test',
      subtitle: '',
      composer: '',
      tempo: '120',
      pageCount: 1,
      keySignature: 0,
      timeSignature: { numerator: 3, denominator: 4 },
      voices: [{ id: 'v1', name: 'Piano', clef: 'treble' }],
      measures: {},
      measureMeta: {
        0: { pickupBeats: 1 },
        2: { timeSignature: { numerator: 6, denominator: 8 }, keySignature: -3 },
      },
      staffMeasureMeta: {
        'v1:1': { clefChange: 'bass' },
      },
    })
    expect(getMeasureCapacityBeats(snap, 0)).toBe(1)
    expect(getMeasureCapacityBeats(snap, 1)).toBe(3)
    expect(getEffectiveTimeSignature(snap, 2)).toEqual({ numerator: 6, denominator: 8 })
    expect(getEffectiveKeySignature(snap, 2)).toBe(-3)
    expect(getEffectiveClef(snap, 'v1', 0)).toBe('treble')
    expect(getEffectiveClef(snap, 'v1', 2)).toBe('bass')

    // Auto-fill 1 quarter in 3/4 -> adds half rest
    const filled = autoFillMeasureWithRests(
      [{ id: 'a', kind: 'note', step: 0, accidental: null, duration: 'quarter' }],
      3,
    )
    expect(filled.reduce((s, e) => s + getEventBeats(e), 0)).toBeCloseTo(3, 4)

    // Split a half note across 1 remaining beat -> two tied quarter notes
    const halfNote: NoteScoreEvent = {
      id: 'h1',
      kind: 'note',
      step: 0,
      accidental: null,
      duration: 'half',
    }
    const [p1, p2] = splitNoteAcrossBarline(halfNote, 1)
    expect(p1.duration).toBe('quarter')
    expect(p1.notes?.[0].tieStart).toBe(true)
    expect(p2?.duration).toBe('quarter')
    expect(p2?.notes?.[0].tieStop).toBe(true)
  })

  it('encodes and parses multi-layer measure keys cleanly', () => {
    expect(measureKey('v1', 3, 1)).toBe('v1:3')
    expect(measureKey('v1', 3, 2)).toBe('v1:3:L2')
    expect(parseMeasureKey('v1:3')).toEqual({ voiceId: 'v1', measureIndex: 3, layer: 1 })
    expect(parseMeasureKey('v1:3:L2')).toEqual({ voiceId: 'v1', measureIndex: 3, layer: 2 })
  })

  it('enforces measure capacity on insert, auto-advances, splits ties across barlines, and expands pages', () => {
    let snap: ScoreSnapshot = migrateScoreSnapshot({
      title: 'CapTest',
      subtitle: '',
      composer: '',
      tempo: '120',
      pageCount: 1,
      timeSignature: { numerator: 4, denominator: 4 },
      voices: [{ id: 'v1', name: 'Voce 1', clef: 'treble' }],
      measures: {},
    })

    // Insert 20 sixteenth notes targeting measure 0 -> first 16 fill measure 0, next 4 advance to measure 1
    for (let i = 0; i < 20; i++) {
      const res = insertEventIntoScore(snap, 'v1', 0, 1, {
        id: `s${i}`,
        kind: 'note',
        step: 0,
        accidental: null,
        duration: 'sixteenth',
      })
      snap = res.snapshot
      if (i < 16) {
        expect(res.measureIndex).toBe(0)
        expect(res.advancedMeasure).toBe(false)
      } else {
        expect(res.measureIndex).toBe(1)
        expect(res.advancedMeasure).toBe(true)
      }
    }

    const m0Beats = (snap.measures['v1:0'] ?? []).reduce((s, e) => s + getEventBeats(e), 0)
    const m1Beats = (snap.measures['v1:1'] ?? []).reduce((s, e) => s + getEventBeats(e), 0)
    expect(snap.measures['v1:0']).toHaveLength(16)
    expect(m0Beats).toBeCloseTo(4, 4)
    expect(snap.measures['v1:1']).toHaveLength(4)
    expect(m1Beats).toBeCloseTo(1, 4)

    // Fill measure 2 with 3 quarters, then insert a half note -> tied quarter across barline into measure 3
    for (let i = 0; i < 3; i++) {
      snap = insertEventIntoScore(snap, 'v1', 2, 1, {
        id: `q${i}`,
        kind: 'note',
        step: -2,
        accidental: null,
        duration: 'quarter',
      }).snapshot
    }
    const splitRes = insertEventIntoScore(snap, 'v1', 2, 1, {
      id: 'split-half',
      kind: 'note',
      step: 1,
      accidental: 'sharp',
      duration: 'half',
    })
    snap = splitRes.snapshot
    expect(splitRes.splitAcrossBarline).toBe(true)
    expect(splitRes.measureIndex).toBe(3)
    const m2Last = snap.measures['v1:2']![snap.measures['v1:2']!.length - 1]
    const m3First = snap.measures['v1:3']![0]
    expect(m2Last.kind === 'note' && m2Last.notes?.[0].tieStart).toBe(true)
    expect(m3First.kind === 'note' && m3First.notes?.[0].tieStop).toBe(true)
    expect(
      (snap.measures['v1:2'] ?? []).reduce((s, e) => s + getEventBeats(e), 0),
    ).toBeCloseTo(4, 4)
    expect(
      (snap.measures['v1:3'] ?? []).reduce((s, e) => s + getEventBeats(e), 0),
    ).toBeCloseTo(1, 4)

    // Inserting past the last measure of page 1 (measure 19 full -> measure 20) automatically adds page 2
    snap = insertEventIntoScore(snap, 'v1', 19, 1, {
      id: 'w19',
      kind: 'note',
      step: 0,
      accidental: null,
      duration: 'whole',
    }).snapshot
    expect(snap.pageCount).toBe(1)
    const overflowPageRes = insertEventIntoScore(snap, 'v1', 19, 1, {
      id: 'w20',
      kind: 'note',
      step: 0,
      accidental: null,
      duration: 'quarter',
    })
    expect(overflowPageRes.measureIndex).toBe(20)
    expect(overflowPageRes.snapshot.pageCount).toBe(2)
  })
})
