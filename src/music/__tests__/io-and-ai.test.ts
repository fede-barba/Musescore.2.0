import { describe, expect, it } from 'vitest'
import {
  buildCompactScoreContext,
  executeScoreTool,
  getToolDefinitionsForMode,
  sanitizePlanQuestionBatch,
  sanitizeProposedPlan,
  type ScoreController,
} from '../../components/aiTools'
import { inspectUniversalBytes } from '../../components/videoFrames'
import {
  isMeaningfulScore,
  serializeMessagesForStorage,
} from '../../storage/scoreDb'
import { exportToMidiBytes, importFromMidiBytes } from '../io/midiFile'
import { importFromMsczBytes } from '../io/musescoreFile'
import { exportToMusicXml } from '../io/musicXml'
import { deserializeScoreJson, serializeScoreJson } from '../io/nativeJson'
import { encodeAudioBufferToWav } from '../io/wavExport'
import { createStoredZipBytes } from '../io/zipReader'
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

  it('imports .mscz archives (STORED & DEFLATE, MuseScore 4 container.xml) and reads binary files universally for AI', async () => {
    const sampleMscx = `<?xml version="1.0" encoding="UTF-8"?>
<museScore version="4.70">
  <Score>
    <metaTag name="workTitle">Ciclo Corale</metaTag>
    <metaTag name="composer">R. Barbarisi</metaTag>
    <Part>
      <Staff><defaultClef>G</defaultClef></Staff>
      <trackName>Soprano</trackName>
      <Instrument>
        <longName>Soprano</longName>
        <Channel><program value="52"/></Channel>
      </Instrument>
    </Part>
    <Part>
      <Staff><defaultClef>G8vb</defaultClef></Staff>
      <trackName>Tenore</trackName>
      <Instrument>
        <longName>Tenore</longName>
        <Channel><program value="52"/></Channel>
      </Instrument>
    </Part>
    <Staff id="1">
      <VBox>
        <Text><style>title</style><text>V. Light</text></Text>
        <Text><style>subtitle</style><text>Ciclo Corale</text></Text>
      </VBox>
      <Measure>
        <voice>
          <KeySig><concertKey>1</concertKey></KeySig>
          <TimeSig><sigN>3</sigN><sigD>4</sigD></TimeSig>
          <Tempo><tempo>1.5</tempo></Tempo>
          <RehearsalMark><text>A</text></RehearsalMark>
          <Dynamic><subtype>mf</subtype></Dynamic>
          <Chord>
            <durationType>half</durationType>
            <Lyrics><syllabic>begin</syllabic><text>be</text></Lyrics>
            <Note><pitch>66</pitch><tpc>20</tpc></Note>
          </Chord>
          <Chord>
            <durationType>quarter</durationType>
            <Lyrics><syllabic>end</syllabic><text>come</text></Lyrics>
            <Note><pitch>65</pitch><tpc>13</tpc></Note>
          </Chord>
          <BarLine><subtype>end</subtype></BarLine>
        </voice>
      </Measure>
    </Staff>
    <Staff id="2">
      <Measure>
        <voice>
          <Rest><durationType>half</durationType></Rest>
          <Dynamic><subtype>p</subtype></Dynamic>
          <Chord>
            <durationType>quarter</durationType>
            <Note><pitch>59</pitch><tpc>19</tpc></Note>
          </Chord>
        </voice>
      </Measure>
    </Staff>
  </Score>
</museScore>`

    // Helper to build a real DEFLATE-compressed ZIP (compression method 8) like MuseScore 4
    async function deflateRaw(input: Uint8Array): Promise<Uint8Array> {
      const cs = new CompressionStream('deflate-raw')
      const writer = cs.writable.getWriter()
      const copy = new Uint8Array(input.byteLength)
      copy.set(input)
      const wp = writer.write(copy).then(() => writer.close())
      const chunks: Uint8Array[] = []
      let total = 0
      const reader = cs.readable.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          chunks.push(value)
          total += value.byteLength
        }
      }
      await wp
      const out = new Uint8Array(total)
      let off = 0
      for (const c of chunks) {
        out.set(c, off)
        off += c.byteLength
      }
      return out
    }

    async function createDeflatedZip(
      files: Array<{ name: string; data: string }>,
    ): Promise<Uint8Array> {
      const enc = new TextEncoder()
      const locals: Uint8Array[] = []
      const cds: Uint8Array[] = []
      let offset = 0
      for (const f of files) {
        const nb = enc.encode(f.name)
        const raw = enc.encode(f.data)
        const comp = await deflateRaw(raw)
        const local = new Uint8Array(30 + nb.length + comp.length)
        const lv = new DataView(local.buffer)
        lv.setUint32(0, 0x04034b50, true)
        lv.setUint16(4, 20, true)
        lv.setUint16(8, 8, true) // DEFLATE
        lv.setUint32(18, comp.length, true)
        lv.setUint32(22, raw.length, true)
        lv.setUint16(26, nb.length, true)
        local.set(nb, 30)
        local.set(comp, 30 + nb.length)
        locals.push(local)

        const cd = new Uint8Array(46 + nb.length)
        const cv = new DataView(cd.buffer)
        cv.setUint32(0, 0x02014b50, true)
        cv.setUint16(4, 20, true)
        cv.setUint16(6, 20, true)
        cv.setUint16(10, 8, true)
        cv.setUint32(20, comp.length, true)
        cv.setUint32(24, raw.length, true)
        cv.setUint16(28, nb.length, true)
        cv.setUint32(42, offset, true)
        cd.set(nb, 46)
        cds.push(cd)
        offset += local.length
      }
      const cdSize = cds.reduce((s, p) => s + p.length, 0)
      const eocd = new Uint8Array(22)
      const ev = new DataView(eocd.buffer)
      ev.setUint32(0, 0x06054b50, true)
      ev.setUint16(8, files.length, true)
      ev.setUint16(10, files.length, true)
      ev.setUint32(12, cdSize, true)
      ev.setUint32(16, offset, true)
      const out = new Uint8Array(offset + cdSize + 22)
      let pos = 0
      for (const p of locals) { out.set(p, pos); pos += p.length }
      for (const p of cds) { out.set(p, pos); pos += p.length }
      out.set(eocd, pos)
      return out
    }

    // MuseScore 4 lists score_style.mss BEFORE the .mscx in container.xml
    const containerXml = `<container><rootfiles><rootfile full-path="score_style.mss"/><rootfile full-path="score.mscx"/></rootfiles></container>`
    const msczBytes = await createDeflatedZip([
      { name: 'score_style.mss', data: '<museScore version="4.70"><Style/></museScore>' },
      { name: 'META-INF/container.xml', data: containerXml },
      { name: 'score.mscx', data: sampleMscx },
    ])

    // 1. Direct editor import of DEFLATE .mscz
    const imported = await importFromMsczBytes(msczBytes, 'preludio.mscz')
    expect(imported.title).toBe('V. Light')
    expect(imported.subtitle).toBe('Ciclo Corale')
    expect(imported.composer).toBe('R. Barbarisi')
    expect(imported.tempo).toBe('90')
    expect(imported.keySignature).toBe(1)
    expect(imported.timeSignature).toEqual({ numerator: 3, denominator: 4 })
    expect(imported.measureMeta?.[0]?.barlineRight).toBe('final')
    expect(imported.staffMeasureMeta?.[`${imported.voices[0].id}:0`]?.expressionTexts).toEqual([
      { beatOffset: 0, text: '[A]' },
    ])
    expect(imported.voices).toHaveLength(2)
    expect(imported.voices[0].clef).toBe('treble')
    expect(imported.voices[1].clef).toBe('treble8vb')

    const sopEvents = imported.measures[`${imported.voices[0].id}:0`]
    expect(sopEvents).toHaveLength(2)
    if (sopEvents[0].kind === 'note' && sopEvents[1].kind === 'note') {
      // F#4 in G major (1#) -> null accidental (covered by key sig), lyrics syllabic begin
      expect(sopEvents[0].step).toBe(-3)
      expect(sopEvents[0].accidental).toBeNull()
      expect(sopEvents[0].lyrics?.[1]).toEqual({ text: 'be', syllabic: 'begin' })
      // F4 natural in G major -> explicit 'natural' accidental, lyrics syllabic end
      expect(sopEvents[1].step).toBe(-3)
      expect(sopEvents[1].accidental).toBe('natural')
      expect(sopEvents[1].lyrics?.[1]).toEqual({ text: 'come', syllabic: 'end' })
    }

    // Tenor treble8vb: sounding B3 (pitch 59) must be written on step 0 (B4) with beatOffset 2 dynamic
    const tenEvents = imported.measures[`${imported.voices[1].id}:0`]
    expect(tenEvents).toHaveLength(2)
    expect(tenEvents[1].kind).toBe('note')
    if (tenEvents[1].kind === 'note') {
      expect(tenEvents[1].step).toBe(0)
      expect(tenEvents[1].accidental).toBeNull()
    }
    expect(imported.staffMeasureMeta?.[`${imported.voices[1].id}:0`]?.dynamics).toEqual([
      { beatOffset: 2, value: 'p' },
    ])

    // 2. Also verify STORED zip helper still works with universal AI inspection
    const storedMscz = createStoredZipBytes([
      { name: 'META-INF/container.xml', data: containerXml },
      { name: 'score_style.mss', data: '<museScore><Style/></museScore>' },
      { name: 'score.mscx', data: sampleMscx },
    ])
    const aiMscz = await inspectUniversalBytes(storedMscz, 'preludio.mscz')
    expect(aiMscz.detectedFormat).toBe('MuseScore (.mscz)')
    expect(aiMscz.text).toContain('V. Light')
    expect(aiMscz.text).toContain('SPARTITO DECODIFICATO')

    // 3. Universal AI inspection of binary MIDI
    const midiBytes = exportToMidiBytes(imported)
    const aiMidi = await inspectUniversalBytes(midiBytes, 'preludio.mid')
    expect(aiMidi.detectedFormat).toBe('MIDI (.mid)')
    expect(aiMidi.text).toContain('File MIDI decodificato')

    // 4. Universal AI inspection of unknown/proprietary binary file (never throws)
    const binHeader = new TextEncoder().encode('\x18FICHIER GUITAR PRO v5.00\0\0\0My Riff Title\0Lead Guitar\0')
    const aiBin = await inspectUniversalBytes(binHeader, 'riff.gp5', 'application/octet-stream')
    expect(aiBin.detectedFormat).toContain('Guitar Pro')
    expect(aiBin.text).toContain('HEADER HEX')
    expect(aiBin.text).toContain('My Riff Title')
    expect(aiBin.text).toContain('Lead Guitar')
  })
})
