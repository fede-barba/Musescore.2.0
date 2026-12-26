import { describe, expect, it } from 'vitest'
import {
  buildCompactScoreContext,
  executeScoreTool,
  getToolDefinitionsForMode,
  sanitizePlanQuestionBatch,
  sanitizeProposedPlan,
  type ScoreController,
} from '../../components/aiTools'
import {
  isMeaningfulScore,
  serializeMessagesForStorage,
} from '../../storage/scoreDb'
import { exportToMidiBytes, importFromMidiBytes } from '../io/midiFile'
import { exportToMusicXml } from '../io/musicXml'
import { deserializeScoreJson, serializeScoreJson } from '../io/nativeJson'
import { encodeAudioBufferToWav } from '../io/wavExport'
import { migrateScoreSnapshot, type ScoreSnapshot } from '../types'

function createMockController(initial: ScoreSnapshot): ScoreController {
  let state = migrateScoreSnapshot(initial)
  return {
    getState: () => structuredClone(state),
    mutateDraft: (updater) => {
      state = updater(structuredClone(state))
      return structuredClone(state)
    },
    playScore: () => ({
      started: true,
      fromMeasure: 0,
      toMeasure: 0,
      tempoBpm: 120,
      voiceCount: state.voices.length,
      estimatedDurationSec: 2,
      message: 'ok',
    }),
    stopPlayback: () => ({ stopped: true }),
    previewNotes: () => ({ played: 1, estimatedDurationSec: 0.5 }),
  }
}

describe('music/io & extended AI tools', () => {
  it('round-trips .ms2.json, exports valid MusicXML 4.0, MIDI SMF Type 1, and WAV PCM', () => {
    const snap = migrateScoreSnapshot({
      title: 'Notturno in Sol',
      subtitle: 'Op. 1',
      composer: 'Test',
      tempo: '96',
      keySignature: 1,
      timeSignature: { numerator: 3, denominator: 4 },
      pageCount: 1,
      voices: [
        { id: 'v1', name: 'Piano RH', clef: 'treble', groupId: 'p', staffBracket: 'brace', instrumentProgram: 0 },
        { id: 'v2', name: 'Piano LH', clef: 'bass', groupId: 'p', staffBracket: 'brace', instrumentProgram: 0 },
      ],
      measures: {
        'v1:0': [
          {
            id: 'c1',
            kind: 'note',
            step: -2,
            accidental: null,
            notes: [
              { id: 'c1-a', step: -2, accidental: null },
              { id: 'c1-b', step: 0, accidental: null },
              { id: 'c1-c', step: 2, accidental: null },
            ],
            duration: 'half',
            dots: 1,
            articulations: ['accent'],
            lyrics: { 1: { text: 'Not-', syllabic: 'begin' } },
          },
        ],
        'v2:0': [
          { id: 'b1', kind: 'note', step: -4, accidental: null, duration: 'half', dots: 1 },
        ],
      },
      measureMeta: {
        0: { barlineLeft: 'repeatStart', chordSymbols: [{ beatOffset: 0, text: 'Gmaj7' }] },
      },
      staffMeasureMeta: {
        'v1:0': { dynamics: [{ beatOffset: 0, value: 'mf' }] },
      },
    })

    // 1. Native JSON round-trip
    const json = serializeScoreJson(snap)
    const restored = deserializeScoreJson(json)
    expect(restored.title).toBe('Notturno in Sol')
    expect(restored.keySignature).toBe(1)
    expect(restored.timeSignature).toEqual({ numerator: 3, denominator: 4 })
    expect(restored.measures['v1:0'][0].kind).toBe('note')

    // 2. MusicXML export verification
    const xml = exportToMusicXml(snap)
    expect(xml).toContain('<score-partwise version="4.0">')
    expect(xml).toContain('<fifths>1</fifths>')
    expect(xml).toContain('<beats>3</beats><beat-type>4</beat-type>')
    expect(xml).toContain('<chord/>')
    expect(xml).toContain('<accent/>')
    expect(xml).toContain('<mf/>')
    expect(xml).toContain('<harmony>')
    expect(xml).toContain('<repeat direction="forward"/>')

    // 3. MIDI SMF Type 1 export -> import round-trip
    const midiBytes = exportToMidiBytes(snap)
    expect(String.fromCharCode(...midiBytes.slice(0, 4))).toBe('MThd')
    const fromMidi = importFromMidiBytes(midiBytes, 'notturno.mid')
    expect(fromMidi.voices.length).toBeGreaterThanOrEqual(2)
    expect(Number(fromMidi.tempo)).toBe(96)

    // 4. WAV 16-bit PCM RIFF header
    const fakeBuf = {
      numberOfChannels: 2,
      sampleRate: 44100,
      length: 100,
      getChannelData: () => new Float32Array(100),
    } as unknown as AudioBuffer
    const wav = new Uint8Array(encodeAudioBufferToWav(fakeBuf))
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF')
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE')
    expect(wav.byteLength).toBe(44 + 100 * 4)
  })

  it('executes extended AI tools (chords, layers, key/time meta, chromatic transpose, dynamic validation)', () => {
    const ctrl = createMockController({
      title: 'AI Test',
      subtitle: '',
      composer: '',
      tempo: '120',
      pageCount: 1,
      voices: [{ id: 'v1', name: 'Piano', clef: 'treble' }],
      measures: {},
    })

    // Set 3/4 and D major (+2)
    const metaRes = executeScoreTool(
      'set_score_metadata',
      { keySignature: 2, timeSignature: { numerator: 3, denominator: 4 } },
      ctrl,
    )
    expect(metaRes.ok).toBe(true)

    // Write a 3-beat chord in layer 1
    const writeRes = executeScoreTool(
      'write_measures',
      {
        edits: [
          {
            voiceId: 'v1',
            measureIndex: 0,
            layer: 1,
            events: [
              {
                kind: 'note',
                duration: 'half',
                dots: 1,
                notes: [{ step: -5 }, { step: -3 }, { step: -1 }],
                articulations: ['tenuto'],
              },
            ],
          },
        ],
      },
      ctrl,
    )
    expect(writeRes.ok).toBe(true)

    // Validate dynamically against 3/4 (3 beats) -> valid!
    const valRes = executeScoreTool('validate_score', {}, ctrl)
    expect(valRes.data.valid).toBe(true)

    // Chromatic transposition +2 semitones
    const trRes = executeScoreTool(
      'transpose_measures',
      { voiceId: 'v1', fromMeasure: 0, toMeasure: 0, chromaticSemitones: 2 },
      ctrl,
    )
    expect(trRes.ok).toBe(true)
    expect(trRes.data.transposedNotes).toBe(3)
  })

  it('restricts Plan mode tools to read-only + planning and sanitizes questions/plans', () => {
    const planTools = getToolDefinitionsForMode('plan').map((t) => t.name)
    expect(planTools).toContain('get_score_state')
    expect(planTools).toContain('get_measures')
    expect(planTools).toContain('validate_score')
    expect(planTools).toContain('ask_plan_questions')
    expect(planTools).toContain('propose_plan')
    expect(planTools).not.toContain('write_measures')
    expect(planTools).not.toContain('set_score_metadata')
    expect(planTools).not.toContain('add_voice')

    const execTools = getToolDefinitionsForMode('execute').map((t) => t.name)
    expect(execTools).toContain('write_measures')
    expect(execTools).not.toContain('ask_plan_questions')

    const batch = sanitizePlanQuestionBatch({
      intro: 'Qualche dettaglio prima di iniziare:',
      questions: [
        {
          id: 'key',
          question: 'Che tonalità preferisci?',
          options: [
            { label: 'Do maggiore', description: 'Luminosa e semplice' },
            { label: 'La minore' },
          ],
        },
        {
          id: 'empty',
          question: '',
          options: [{ label: 'Ignorata' }],
        },
      ],
    })
    expect(batch).not.toBeNull()
    expect(batch!.questions).toHaveLength(1)
    expect(batch!.questions[0].options).toHaveLength(2)

    const plan = sanitizeProposedPlan({
      title: 'Valzer in La minore',
      summary: '8 battute per pianoforte solo in 3/4',
      steps: ['Imposta 3/4 e La minore', 'Aggiungi Grand Staff Piano', 'Scrivi 8 battute'],
    })
    expect(plan).not.toBeNull()
    expect(plan!.steps).toHaveLength(3)
  })

  it('supports single-turn voiceId creation, inline write_measures validation, compact context, and slim message storage', () => {
    const ctrl = createMockController({
      title: 'Studio Veloce',
      subtitle: '',
      composer: '',
      tempo: '120',
      pageCount: 1,
      voices: [{ id: 'v1', name: 'Soprano', clef: 'treble' }],
      measures: {},
    })

    const addRes = executeScoreTool(
      'add_voice',
      { voiceId: 'bass', name: 'Basso', clef: 'bass' },
      ctrl,
    )
    expect(addRes.ok).toBe(true)
    expect(addRes.data.voiceId).toBe('bass')

    const writeRes = executeScoreTool(
      'write_measures',
      {
        edits: [
          {
            voiceId: 'bass',
            measureIndex: 0,
            events: [{ kind: 'note', step: 0, duration: 'whole' }],
          },
          {
            voiceId: 'Soprano',
            measureIndex: 0,
            events: [{ kind: 'note', step: 0, duration: 'half' }],
          },
        ],
      },
      ctrl,
    )
    expect(writeRes.ok).toBe(true)
    expect(writeRes.data.valid).toBe(false)
    expect(Array.isArray(writeRes.data.issues)).toBe(true)

    const compact = buildCompactScoreContext(ctrl.getState())
    expect(compact.title).toBe('Studio Veloce')
    expect(compact.measures).toBeDefined()
    expect(isMeaningfulScore(ctrl.getState())).toBe(true)

    const slim = serializeMessagesForStorage([
      {
        id: 'm1',
        role: 'user',
        content: 'Analizza',
        createdAt: 1000,
        attachments: [
          {
            id: 'a1',
            kind: 'video',
            name: 'clip.mp4',
            size: 500000,
            mimeType: 'video/mp4',
            dataUrl: 'data:video/mp4;base64,AAA',
            frames: [{ timestampSec: 0, timestampLabel: '0:00', dataUrl: 'data:image/jpeg;base64,BBB' }],
            previewUrl: 'data:image/jpeg;base64,SMALL',
          },
        ],
      },
    ])
    expect(slim[0].attachments?.[0].frames).toBeUndefined()
    expect(slim[0].attachments?.[0].dataUrl).toBeUndefined()
    expect(slim[0].attachments?.[0].previewUrl).toBe('data:image/jpeg;base64,SMALL')
  })
})
