import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseSf2 } from '../sf2Player'
import { compilePlaybackTimeline, expandMeasureOrder } from '../timeline'
import { migrateScoreSnapshot, type ScoreSnapshot } from '../types'

describe('music/timeline & sf2Player', () => {
  it('expands repeats, 1st/2nd voltas, and merges cross-barline ties', () => {
    const snap: ScoreSnapshot = migrateScoreSnapshot({
      title: 'Repeat Test',
      subtitle: '',
      composer: '',
      tempo: '120',
      pageCount: 1,
      voices: [{ id: 'v1', name: 'Piano', clef: 'treble', instrumentProgram: 0 }],
      measures: {
        'v1:0': [
          {
            id: 'e1',
            kind: 'note',
            step: -6,
            accidental: null,
            duration: 'whole',
            notes: [{ id: 'n1', step: -6, accidental: null, tieStart: true }],
          },
        ],
        'v1:1': [
          {
            id: 'e2',
            kind: 'note',
            step: -6,
            accidental: null,
            duration: 'whole',
            notes: [{ id: 'n2', step: -6, accidental: null, tieStop: true }],
          },
        ],
        'v1:2': [
          {
            id: 'e3',
            kind: 'note',
            step: -4,
            accidental: null,
            duration: 'whole',
          },
        ],
      },
      measureMeta: {
        0: { barlineLeft: 'repeatStart' },
        1: { barlineRight: 'repeatEnd', volta: { numbers: [1] } },
        2: { volta: { numbers: [2] } },
      },
    })

    const order = expandMeasureOrder(snap, 0, 2)
    // Pass 1: m0, m1 -> repeat back to m0 -> Pass 2: m0, skip m1 (volta 1), play m2 (volta 2)
    expect(order).toEqual([0, 1, 0, 2])

    const tl = compilePlaybackTimeline(snap, { fromMeasure: 0, toMeasure: 1, metronome: true, countIn: true })
    // Count-in (4 beats = 2s at 120 BPM) + m0 + m1
    expect(tl.countInDurationSec).toBeCloseTo(2.0, 2)
    expect(tl.clicks.length).toBeGreaterThanOrEqual(8)
    // First pass m0+m1 tied whole+whole -> merged duration ~ 4s (8 beats at 120 BPM)
    expect(tl.notes[0].durationSec).toBeGreaterThan(3.5)
  })

  it('applies articulations (staccato vs tenuto) and dynamics', () => {
    const snap = migrateScoreSnapshot({
      title: 'Articulation Test',
      subtitle: '',
      composer: '',
      tempo: '120',
      pageCount: 1,
      voices: [{ id: 'v1', name: 'Violin', clef: 'treble', instrumentProgram: 40 }],
      measures: {
        'v1:0': [
          { id: 'a', kind: 'note', step: 0, accidental: null, duration: 'quarter', articulations: ['staccato'] },
          { id: 'b', kind: 'note', step: 0, accidental: null, duration: 'quarter', articulations: ['tenuto'] },
        ],
      },
      staffMeasureMeta: {
        'v1:0': {
          dynamics: [
            { beatOffset: 0, value: 'pp' },
            { beatOffset: 1, value: 'ff' },
          ],
        },
      },
    })

    const tl = compilePlaybackTimeline(snap)
    expect(tl.notes).toHaveLength(2)
    expect(tl.notes[0].durationSec).toBeLessThan(tl.notes[1].durationSec)
    expect(tl.notes[0].velocity).toBeLessThan(tl.notes[1].velocity)
  })

  it('parses the bundled offline TimGM6mb.sf2 SoundFont with GM presets and percussion bank', () => {
    const sf2Path = resolve(process.cwd(), 'public/soundfonts/TimGM6mb.sf2')
    const nodeBuf = readFileSync(sf2Path)
    const ab = nodeBuf.buffer.slice(nodeBuf.byteOffset, nodeBuf.byteOffset + nodeBuf.byteLength)
    const bank = parseSf2(ab)
    expect(bank.sampleHeaders.length).toBeGreaterThan(100)
    expect(bank.presets.has('0:0')).toBe(true) // Acoustic Grand Piano
    expect(bank.presets.has('0:40')).toBe(true) // Violin
    expect(bank.presets.has('128:0')).toBe(true) // Standard Percussion Kit
  })
})
