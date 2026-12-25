import {
  accidentalToSemitones,
  getEffectiveClef,
  getEffectiveKeySignature,
  getEffectiveTimeSignature,
  semitonesToAccidental,
  stepToDiatonic,
} from '../theory'
import {
  CLEF_META,
  computeTotalMeasures,
  getEventBeats,
  getEventNotes,
  measureKey,
  migrateScoreSnapshot,
  normalizeNoteEvent,
  type Accidental,
  type ClefType,
  type DotsCount,
  type Duration,
  type KeySignature,
  type LayerIndex,
  type PitchNote,
  type ScoreEvent,
  type ScoreSnapshot,
  type TimeSignature,
  type Voice,
} from '../types'

const DIVISIONS = 48 // Quarter note = 48 divisions (divisible by 2, 3, 4, 6, 8, 12, 16)
const STEP_LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const

const DURATION_TO_XML_TYPE: Record<Duration, string> = {
  sixtyFourth: '64th',
  thirtySecond: '32nd',
  sixteenth: '16th',
  eighth: 'eighth',
  quarter: 'quarter',
  half: 'half',
  whole: 'whole',
  breve: 'breve',
}

const XML_TYPE_TO_DURATION: Record<string, Duration> = {
  '64th': 'sixtyFourth',
  '32nd': 'thirtySecond',
  '16th': 'sixteenth',
  eighth: 'eighth',
  quarter: 'quarter',
  half: 'half',
  whole: 'whole',
  breve: 'breve',
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function clefToXml(clef: ClefType): string {
  switch (clef) {
    case 'treble':
      return '<clef><sign>G</sign><line>2</line></clef>'
    case 'treble8va':
      return '<clef><sign>G</sign><line>2</line><clef-octave-change>1</clef-octave-change></clef>'
    case 'treble8vb':
      return '<clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>'
    case 'alto':
      return '<clef><sign>C</sign><line>3</line></clef>'
    case 'tenor':
      return '<clef><sign>C</sign><line>4</line></clef>'
    case 'bass':
      return '<clef><sign>F</sign><line>4</line></clef>'
    case 'bass8vb':
      return '<clef><sign>F</sign><line>4</line><clef-octave-change>-1</clef-octave-change></clef>'
    case 'percussion':
      return '<clef><sign>percussion</sign><line>2</line></clef>'
  }
}

function xmlToClef(sign: string, line: number, octChange: number): ClefType {
  if (sign === 'percussion') return 'percussion'
  if (sign === 'F') return octChange <= -1 ? 'bass8vb' : 'bass'
  if (sign === 'C') return line === 4 ? 'tenor' : 'alto'
  if (octChange >= 1) return 'treble8va'
  if (octChange <= -1) return 'treble8vb'
  return 'treble'
}

/**
 * Exports a ScoreSnapshot to MusicXML 4.0 `<score-partwise>` string.
 */
export function exportToMusicXml(snapshot: ScoreSnapshot): string {
  const snap = migrateScoreSnapshot(snapshot)
  const totalMeasures = computeTotalMeasures(snap.pageCount, snap.voices.length)
  // Export up to last non-empty measure (at least 4)
  let lastUsed = 3
  for (const [k, list] of Object.entries(snap.measures)) {
    if (!list?.length) continue
    const match = k.match(/:(\d+)(?::L[1-4])?$/)
    if (match) lastUsed = Math.max(lastUsed, Number(match[1]))
  }
  const measureCount = Math.min(totalMeasures, lastUsed + 1)
  const bpm = Math.max(30, Math.min(300, Number(snap.tempo) || 120))

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    '  <work>',
    `    <work-title>${escapeXml(snap.title)}</work-title>`,
    '  </work>',
    '  <identification>',
    `    <creator type="composer">${escapeXml(snap.composer)}</creator>`,
    '    <encoding><software>MuseScore 2.0</software></encoding>',
    '  </identification>',
    '  <part-list>',
  ]

  snap.voices.forEach((v, idx) => {
    const pid = `P${idx + 1}`
    lines.push(`    <score-part id="${pid}">`)
    lines.push(`      <part-name>${escapeXml(v.name)}</part-name>`)
    lines.push(
      `      <midi-instrument id="${pid}-I1"><midi-channel>${v.isPercussion ? 10 : (idx % 15) + 1}</midi-channel><midi-program>${(v.instrumentProgram ?? 0) + 1}</midi-program></midi-instrument>`,
    )
    lines.push('    </score-part>')
  })
  lines.push('  </part-list>')

  snap.voices.forEach((voice, vIdx) => {
    const pid = `P${vIdx + 1}`
    lines.push(`  <part id="${pid}">`)

    for (let m = 0; m < measureCount; m++) {
      lines.push(`    <measure number="${m + 1}">`)
      const mMeta = snap.measureMeta?.[m]
      const smMeta = snap.staffMeasureMeta?.[measureKey(voice.id, m)]
      const effClef = getEffectiveClef(snap, voice.id, m)
      const effKey = getEffectiveKeySignature(snap, m)
      const effTime = getEffectiveTimeSignature(snap, m)

      if (mMeta?.barlineLeft === 'repeatStart') {
        lines.push('      <barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>')
      }

      if (m === 0 || mMeta?.keySignature !== undefined || mMeta?.timeSignature || smMeta?.clefChange) {
        lines.push('      <attributes>')
        if (m === 0) lines.push(`        <divisions>${DIVISIONS}</divisions>`)
        if (m === 0 || mMeta?.keySignature !== undefined) {
          lines.push(`        <key><fifths>${effKey}</fifths></key>`)
        }
        if (m === 0 || mMeta?.timeSignature) {
          lines.push(
            `        <time><beats>${effTime.numerator}</beats><beat-type>${effTime.denominator}</beat-type></time>`,
          )
        }
        if (m === 0 || smMeta?.clefChange) {
          lines.push(`        ${clefToXml(effClef)}`)
        }
        if (m === 0 && voice.transposeSemitones) {
          lines.push(
            `        <transpose><diatonic>0</diatonic><chromatic>${voice.transposeSemitones}</chromatic></transpose>`,
          )
        }
        lines.push('      </attributes>')
      }

      if (m === 0 && vIdx === 0) {
        lines.push(
          `      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type><sound tempo="${bpm}"/></direction>`,
        )
      }

      if (mMeta?.chordSymbols && vIdx === 0) {
        for (const cs of mMeta.chordSymbols) {
          const rootStep = cs.text[0]?.toUpperCase() || 'C'
          lines.push(
            `      <harmony><root><root-step>${escapeXml(rootStep)}</root-step></root><kind text="${escapeXml(cs.text.slice(1))}">major</kind></harmony>`,
          )
        }
      }

      if (smMeta?.dynamics) {
        for (const dyn of smMeta.dynamics) {
          lines.push(
            `      <direction placement="below"><direction-type><dynamics><${dyn.value}/></dynamics></direction-type></direction>`,
          )
        }
      }

      const layer1 = snap.measures[measureKey(voice.id, m, 1)] ?? []
      const allLayers: LayerIndex[] = [1, 2, 3, 4].filter(
        (l) => (snap.measures[measureKey(voice.id, m, l as LayerIndex)] ?? []).length > 0,
      ) as LayerIndex[]

      if (allLayers.length === 0) {
        const capDiv = Math.round(((effTime.numerator * 4) / effTime.denominator) * DIVISIONS)
        lines.push(
          `      <note><rest measure="yes"/><duration>${capDiv}</duration><voice>1</voice></note>`,
        )
      } else {
        allLayers.forEach((layer, lIdx) => {
          if (lIdx > 0 && layer1.length > 0) {
            const backDiv = Math.round(
              layer1.reduce((s, e) => s + getEventBeats(e), 0) * DIVISIONS,
            )
            lines.push(`      <backup><duration>${backDiv}</duration></backup>`)
          }
          const events = snap.measures[measureKey(voice.id, m, layer)] ?? []
          for (const ev of events) {
            const durDiv = Math.max(1, Math.round(getEventBeats(ev) * DIVISIONS))
            const xmlType = DURATION_TO_XML_TYPE[ev.duration]
            const dotsXml = '<dot/>'.repeat(ev.dots ?? 0)
            const tupXml = ev.tuplet
              ? `<time-modification><actual-notes>${ev.tuplet.actual}</actual-notes><normal-notes>${ev.tuplet.normal}</normal-notes></time-modification>`
              : ''

            if (ev.kind === 'rest') {
              lines.push(
                `      <note><rest/><duration>${durDiv}</duration><voice>${layer}</voice><type>${xmlType}</type>${dotsXml}${tupXml}</note>`,
              )
            } else {
              const pNotes = getEventNotes(ev)
              pNotes.forEach((pn, nIdx) => {
                const { octave, degree } = stepToDiatonic(pn.step, effClef)
                const alter = accidentalToSemitones(pn.accidental)
                const chordTag = nIdx > 0 ? '<chord/>' : ''
                const alterTag = alter !== 0 ? `<alter>${alter}</alter>` : ''
                const tieTags = `${pn.tieStop ? '<tie type="stop"/>' : ''}${pn.tieStart ? '<tie type="start"/>' : ''}`

                let notations = ''
                if (pn.tieStop || pn.tieStart || (nIdx === 0 && (ev.articulations?.length || ev.ornaments?.length))) {
                  const parts: string[] = []
                  if (pn.tieStop) parts.push('<tied type="stop"/>')
                  if (pn.tieStart) parts.push('<tied type="start"/>')
                  if (nIdx === 0 && ev.articulations?.length) {
                    const artTags = ev.articulations
                      .filter((a) => a !== 'fermata')
                      .map((a) => `<${a === 'marcato' ? 'strong-accent' : a}/>`)
                      .join('')
                    if (artTags) parts.push(`<articulations>${artTags}</articulations>`)
                    if (ev.articulations.includes('fermata')) parts.push('<fermata/>')
                  }
                  if (nIdx === 0 && ev.ornaments?.length) {
                    const ornTags = ev.ornaments
                      .filter((o) => o !== 'arpeggio')
                      .map((o) => `<${o === 'trill' ? 'trill-mark' : o === 'invertedMordent' ? 'inverted-mordent' : o}/>`)
                      .join('')
                    if (ornTags) parts.push(`<ornaments>${ornTags}</ornaments>`)
                  }
                  notations = `<notations>${parts.join('')}</notations>`
                }

                let lyricXml = ''
                if (nIdx === 0 && ev.lyrics) {
                  for (const [vNum, syl] of Object.entries(ev.lyrics)) {
                    lyricXml += `<lyric number="${vNum}"><syllabic>${syl.syllabic ?? 'single'}</syllabic><text>${escapeXml(syl.text)}</text></lyric>`
                  }
                }

                lines.push(
                  `      <note>${chordTag}<pitch><step>${STEP_LETTERS[degree]}</step>${alterTag}<octave>${octave}</octave></pitch><duration>${durDiv}</duration>${tieTags}<voice>${layer}</voice><type>${xmlType}</type>${dotsXml}${tupXml}${notations}${lyricXml}</note>`,
                )
              })
            }
          }
        })
      }

      if (mMeta?.barlineRight === 'repeatEnd') {
        lines.push('      <barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward"/></barline>')
      } else if (mMeta?.barlineRight === 'double') {
        lines.push('      <barline location="right"><bar-style>light-light</bar-style></barline>')
      }

      lines.push('    </measure>')
    }

    lines.push('  </part>')
  })

  lines.push('</score-partwise>')
  return lines.join('\n')
}

/**
 * Imports a MusicXML `<score-partwise>` document into a normalized ScoreSnapshot.
 */
export function importFromMusicXml(xmlText: string): ScoreSnapshot {
  const parser = new DOMParser()
  const doc = parser.parseFromString(xmlText, 'application/xml')
  const root = doc.querySelector('score-partwise')
  if (!root) {
    throw new Error('Documento MusicXML non valido (manca <score-partwise>).')
  }

  const title =
    doc.querySelector('work > work-title')?.textContent?.trim() ||
    doc.querySelector('movement-title')?.textContent?.trim() ||
    'Importato MusicXML'
  const composer =
    doc.querySelector('identification > creator[type="composer"]')?.textContent?.trim() || ''

  const partNames = new Map<string, { name: string; program: number; isPerc: boolean }>()
  doc.querySelectorAll('part-list > score-part').forEach((sp) => {
    const id = sp.getAttribute('id') || ''
    const name = sp.querySelector('part-name')?.textContent?.trim() || id || 'Voce'
    const progText = sp.querySelector('midi-instrument > midi-program')?.textContent
    const chanText = sp.querySelector('midi-instrument > midi-channel')?.textContent
    partNames.set(id, {
      name,
      program: progText ? Math.max(0, Number(progText) - 1) : 0,
      isPerc: Number(chanText) === 10,
    })
  })

  const voices: Voice[] = []
  const measures: Record<string, ScoreEvent[]> = {}
  const measureMeta: ScoreSnapshot['measureMeta'] = {}
  const staffMeasureMeta: ScoreSnapshot['staffMeasureMeta'] = {}
  let globalKey: KeySignature = 0
  let globalTime: TimeSignature = { numerator: 4, denominator: 4 }
  let tempo = '120'
  let maxMeasures = 4

  const parts = Array.from(doc.querySelectorAll('score-partwise > part'))
  parts.forEach((partEl, pIdx) => {
    const partId = partEl.getAttribute('id') || `P${pIdx + 1}`
    const info = partNames.get(partId) ?? { name: `Voce ${pIdx + 1}`, program: 0, isPerc: false }
    const voiceId = `xml-voice-${pIdx + 1}`
    let activeClef: ClefType = info.isPerc ? 'percussion' : 'treble'
    let initialClefSet = false

    const measureEls = Array.from(partEl.querySelectorAll(':scope > measure'))
    maxMeasures = Math.max(maxMeasures, measureEls.length)

    measureEls.forEach((mEl, mIdx) => {
      // Attributes
      const attrEl = mEl.querySelector(':scope > attributes')
      if (attrEl) {
        const fifthsEl = attrEl.querySelector('key > fifths')
        if (fifthsEl?.textContent) {
          const ks = Math.max(-7, Math.min(7, Number(fifthsEl.textContent))) as KeySignature
          if (mIdx === 0 && pIdx === 0) globalKey = ks
          else if (pIdx === 0) {
            measureMeta[mIdx] = { ...(measureMeta[mIdx] ?? {}), keySignature: ks }
          }
        }
        const beatsEl = attrEl.querySelector('time > beats')
        const beatTypeEl = attrEl.querySelector('time > beat-type')
        if (beatsEl?.textContent && beatTypeEl?.textContent) {
          const ts: TimeSignature = {
            numerator: Math.max(1, Number(beatsEl.textContent) || 4),
            denominator: ([1, 2, 4, 8, 16].includes(Number(beatTypeEl.textContent))
              ? Number(beatTypeEl.textContent)
              : 4) as TimeSignature['denominator'],
          }
          if (mIdx === 0 && pIdx === 0) globalTime = ts
          else if (pIdx === 0) {
            measureMeta[mIdx] = { ...(measureMeta[mIdx] ?? {}), timeSignature: ts }
          }
        }
        const clefEl = attrEl.querySelector('clef')
        if (clefEl) {
          const sign = clefEl.querySelector('sign')?.textContent?.trim() || 'G'
          const line = Number(clefEl.querySelector('line')?.textContent || 2)
          const oct = Number(clefEl.querySelector('clef-octave-change')?.textContent || 0)
          const parsedClef = xmlToClef(sign, line, oct)
          if (!initialClefSet) {
            activeClef = parsedClef
            initialClefSet = true
          } else if (parsedClef !== activeClef) {
            activeClef = parsedClef
            const smk = measureKey(voiceId, mIdx)
            staffMeasureMeta[smk] = { ...(staffMeasureMeta[smk] ?? {}), clefChange: parsedClef }
          }
        }
      }

      // Tempo sound
      const soundTempo = mEl.querySelector('sound[tempo]')?.getAttribute('tempo')
      if (soundTempo && mIdx === 0) {
        tempo = String(Math.max(30, Math.min(300, Math.round(Number(soundTempo) || 120))))
      }

      // Repeats / Barlines
      mEl.querySelectorAll(':scope > barline').forEach((bl) => {
        const rep = bl.querySelector('repeat')?.getAttribute('direction')
        if (rep === 'forward') {
          measureMeta[mIdx] = { ...(measureMeta[mIdx] ?? {}), barlineLeft: 'repeatStart' }
        } else if (rep === 'backward') {
          measureMeta[mIdx] = { ...(measureMeta[mIdx] ?? {}), barlineRight: 'repeatEnd' }
        }
      })

      // Notes & Rests
      const noteEls = Array.from(mEl.querySelectorAll(':scope > note'))
      const layerLists = new Map<LayerIndex, ScoreEvent[]>()

      for (const nEl of noteEls) {
        const isGrace = Boolean(nEl.querySelector('grace'))
        if (isGrace) continue
        const layerNum = Math.max(1, Math.min(4, Number(nEl.querySelector('voice')?.textContent || 1))) as LayerIndex
        let list = layerLists.get(layerNum)
        if (!list) {
          list = []
          layerLists.set(layerNum, list)
        }

        const xmlType = nEl.querySelector('type')?.textContent?.trim() || 'quarter'
        const duration: Duration = XML_TYPE_TO_DURATION[xmlType] ?? 'quarter'
        const dotCount = Math.min(2, nEl.querySelectorAll('dot').length) as DotsCount
        const tm = nEl.querySelector('time-modification')
        const tuplet = tm
          ? {
              actual: Number(tm.querySelector('actual-notes')?.textContent || 3),
              normal: Number(tm.querySelector('normal-notes')?.textContent || 2),
            }
          : undefined

        const restEl = nEl.querySelector('rest')
        if (restEl) {
          if (restEl.getAttribute('measure') === 'yes') continue
          list.push({
            id: `xml-r-${mIdx}-${list.length}-${Math.random().toString(36).slice(2, 6)}`,
            kind: 'rest',
            duration,
            dots: dotCount,
            tuplet,
          })
          continue
        }

        const pitchEl = nEl.querySelector('pitch')
        if (!pitchEl) continue
        const stepChar = pitchEl.querySelector('step')?.textContent?.trim().toUpperCase() || 'C'
        const octave = Number(pitchEl.querySelector('octave')?.textContent || 4)
        const alter = Number(pitchEl.querySelector('alter')?.textContent || 0)
        const degree = Math.max(0, STEP_LETTERS.indexOf(stepChar as (typeof STEP_LETTERS)[number]))
        const diatonic = octave * 7 + degree
        const step = diatonic - CLEF_META[activeClef].middleLineDiatonic
        const accidental: Accidental | null = semitonesToAccidental(alter)

        const tieStart = Array.from(nEl.querySelectorAll('tie')).some((t) => t.getAttribute('type') === 'start')
        const tieStop = Array.from(nEl.querySelectorAll('tie')).some((t) => t.getAttribute('type') === 'stop')

        const isChord = Boolean(nEl.querySelector('chord'))
        if (isChord && list.length > 0) {
          const prev = list[list.length - 1]
          if (prev.kind === 'note') {
            const pNotes: PitchNote[] = [
              ...getEventNotes(prev),
              {
                id: `${prev.id}-c${getEventNotes(prev).length}`,
                step,
                accidental,
                tieStart,
                tieStop,
              },
            ]
            list[list.length - 1] = normalizeNoteEvent({ ...prev, notes: pNotes })
            continue
          }
        }

        const lyricText = nEl.querySelector('lyric > text')?.textContent?.trim()
        const id = `xml-n-${mIdx}-${list.length}-${Math.random().toString(36).slice(2, 6)}`
        list.push(
          normalizeNoteEvent({
            id,
            kind: 'note',
            step,
            accidental,
            notes: [{ id: `${id}-n0`, step, accidental, tieStart, tieStop }],
            duration,
            dots: dotCount,
            tuplet,
            lyrics: lyricText ? { 1: { text: lyricText, syllabic: 'single' } } : undefined,
          }),
        )
      }

      for (const [layerNum, list] of layerLists.entries()) {
        if (list.length > 0) {
          measures[measureKey(voiceId, mIdx, layerNum)] = list
        }
      }
    })

    voices.push({
      id: voiceId,
      name: info.name,
      clef: activeClef,
      instrumentProgram: info.program,
      isPercussion: info.isPerc,
      volume: 0.85,
      pan: 0,
    })
  })

  if (voices.length === 0) {
    voices.push({ id: 'voice-1', name: 'Voce 1', clef: 'treble' })
  }

  const perPage = voices.length <= 1 ? 20 : voices.length === 2 ? 12 : voices.length === 3 ? 8 : 4
  const pageCount = Math.max(1, Math.min(20, Math.ceil(maxMeasures / perPage)))

  return migrateScoreSnapshot({
    title,
    subtitle: '',
    composer,
    tempo,
    pageCount,
    keySignature: globalKey,
    timeSignature: globalTime,
    voices,
    measures,
    measureMeta,
    staffMeasureMeta,
  })
}
