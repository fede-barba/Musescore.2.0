import { midiToStaffPitch } from '../midiInput'
import { getKeySignatureAlterMap, semitonesToAccidental } from '../theory'
import {
  CLEF_META,
  MAX_STEP,
  MIN_STEP,
  getEventBeats,
  measureKey,
  migrateScoreSnapshot,
  normalizeNoteEvent,
  systemsPerPage,
  type Accidental,
  type ClefType,
  type DotsCount,
  type Duration,
  type DynamicType,
  type KeySignature,
  type LayerIndex,
  type LyricSyllable,
  type PitchNote,
  type ScoreEvent,
  type ScoreSnapshot,
  type TimeSignature,
  type TupletInfo,
  type Voice,
} from '../types'
import { importFromMusicXml } from './musicXml'
import { readZipEntries } from './zipReader'

interface XmlNode {
  tag: string
  attrs: Record<string, string>
  children: XmlNode[]
  text: string
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&amp;/g, '&')
}

function parseXmlAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '')
  }
  return attrs
}

/**
 * Lightweight pure-TS XML parser so `.mscx` / `.mscz` import works identically
 * in browsers, Tauri WebView, and Node Vitest without jsdom.
 */
function parseXmlTree(xml: string): XmlNode {
  const cleaned = xml
    .replace(/^\uFEFF/, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')

  const root: XmlNode = { tag: '__root__', attrs: {}, children: [], text: '' }
  const stack: XmlNode[] = [root]
  const tokenRe = /<!\[CDATA\[([\s\S]*?)\]\]>|<\/([A-Za-z_][\w:.-]*)\s*>|<([A-Za-z_][\w:.-]*)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g

  let match: RegExpExecArray | null
  while ((match = tokenRe.exec(cleaned)) !== null) {
    const parent = stack[stack.length - 1]
    if (match[1] !== undefined) {
      parent.text += match[1]
    } else if (match[2] !== undefined) {
      const closeTag = match[2]
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closeTag) {
          stack.length = i
          break
        }
      }
    } else if (match[3] !== undefined) {
      const node: XmlNode = {
        tag: match[3],
        attrs: match[4] ? parseXmlAttrs(match[4]) : {},
        children: [],
        text: '',
      }
      parent.children.push(node)
      if (match[5] !== '/') {
        stack.push(node)
      }
    } else if (match[6] !== undefined) {
      parent.text += decodeXmlEntities(match[6])
    }
  }

  return root
}

function findChild(node: XmlNode | undefined, tag: string): XmlNode | undefined {
  return node?.children.find((c) => c.tag === tag)
}

function findChildren(node: XmlNode | undefined, tag: string): XmlNode[] {
  return node ? node.children.filter((c) => c.tag === tag) : []
}

function getAllText(node: XmlNode | undefined): string {
  if (!node) return ''
  let out = node.text
  for (const child of node.children) {
    out += getAllText(child)
  }
  return out.trim()
}

function mapMscxClef(raw: string | undefined): ClefType {
  const s = (raw || '').trim().toUpperCase()
  if (s.startsWith('PERC')) return 'percussion'
  if (s === 'F8VB' || s === 'F15MB') return 'bass8vb'
  if (s.startsWith('F')) return 'bass'
  if (s === 'C4') return 'tenor'
  if (s.startsWith('C')) return 'alto'
  if (s === 'G8VA' || s === 'G15MA') return 'treble8va'
  if (s === 'G8VB' || s === 'G15MB') return 'treble8vb'
  return 'treble'
}

const MSCX_DURATION_MAP: Record<string, Duration> = {
  '64th': 'sixtyFourth',
  '32nd': 'thirtySecond',
  '16th': 'sixteenth',
  eighth: 'eighth',
  quarter: 'quarter',
  half: 'half',
  whole: 'whole',
  breve: 'breve',
  long: 'breve',
}

const VALID_DYNAMICS = new Set<string>([
  'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'fp', 'sfz',
])

const NATURAL_DEGREE_SEMITONES = [0, 2, 4, 5, 7, 9, 11]

function pitchAndTpcToStaff(
  midiPitch: number,
  tpc: number | null,
  clef: ClefType,
  keySig: KeySignature,
  measureActiveAlters?: Map<number, number>,
): { step: number; accidental: Accidental | null } {
  if (tpc !== null && Number.isFinite(tpc) && tpc >= -1 && tpc <= 33) {
    const degree = (((tpc - 14) * 4) % 7 + 7) % 7
    const alter = Math.floor((tpc - 13 + 70) / 7) - 10
    const natSemi = NATURAL_DEGREE_SEMITONES[degree]
    const writtenMidi = midiPitch - CLEF_META[clef].octaveShiftSemitones
    const octave = Math.round((writtenMidi - (natSemi + alter)) / 12) - 1
    const diatonic = octave * 7 + degree
    const step = Math.max(
      MIN_STEP,
      Math.min(MAX_STEP, diatonic - CLEF_META[clef].middleLineDiatonic),
    )
    const expectedAlter =
      measureActiveAlters?.get(diatonic) ?? getKeySignatureAlterMap(keySig)[degree]
    const accidental: Accidental | null =
      alter === expectedAlter
        ? null
        : alter === 0
          ? 'natural'
          : semitonesToAccidental(alter)
    if (accidental !== null) {
      measureActiveAlters?.set(diatonic, alter)
    }
    return { step, accidental }
  }
  const fallback = midiToStaffPitch(midiPitch, clef, keySig)
  return { step: fallback.step, accidental: fallback.accidental }
}

function findRootFilesFromContainer(containerXml: string): string[] {
  const tree = parseXmlTree(containerXml)
  const queue: XmlNode[] = [...tree.children]
  const paths: string[] = []
  while (queue.length > 0) {
    const n = queue.shift()!
    if (n.tag === 'rootfile') {
      const fp = n.attrs['full-path'] || n.attrs.path
      if (fp && fp.trim()) paths.push(fp.trim())
    }
    queue.push(...n.children)
  }
  return paths
}

/**
 * Extracts the `.mscx` XML string from a compressed `.mscz` (ZIP) archive.
 */
export async function extractMscxFromMsczBytes(bytes: Uint8Array): Promise<{
  mscxName: string
  mscxXml: string
  thumbnailDataUrl?: string
  entryNames: string[]
}> {
  const entries = readZipEntries(bytes)
  const entryNames = entries.map((e) => e.name)

  let targetName: string | null = null
  const containerEntry = entries.find(
    (e) => !e.isDirectory && e.name.toLowerCase() === 'meta-inf/container.xml',
  )
  if (containerEntry) {
    const containerXml = await containerEntry.readText()
    const rootPaths = findRootFilesFromContainer(containerXml)
    const mscxRoot = rootPaths.find(
      (p) => p.toLowerCase().endsWith('.mscx') && entries.some((e) => e.name === p),
    )
    if (mscxRoot) {
      targetName = mscxRoot
    }
  }

  const mscxEntry =
    (targetName ? entries.find((e) => e.name === targetName) : undefined) ??
    entries.find((e) => !e.isDirectory && e.name.toLowerCase().endsWith('.mscx'))

  if (!mscxEntry) {
    throw new Error('Archivio .mscz non valido: nessun file .mscx trovato al suo interno.')
  }

  const mscxXml = await mscxEntry.readText()

  let thumbnailDataUrl: string | undefined
  const thumbEntry = entries.find(
    (e) =>
      !e.isDirectory &&
      /thumbnail\.(png|jpe?g|webp)$/i.test(e.name) &&
      e.uncompressedSize > 0 &&
      e.uncompressedSize <= 120_000,
  )
  if (thumbEntry) {
    try {
      const thumbBytes = await thumbEntry.readBytes()
      let bin = ''
      for (let i = 0; i < thumbBytes.length; i++) {
        bin += String.fromCharCode(thumbBytes[i])
      }
      const mime = thumbEntry.name.toLowerCase().endsWith('.png')
        ? 'image/png'
        : thumbEntry.name.toLowerCase().endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg'
      thumbnailDataUrl = `data:${mime};base64,${btoa(bin)}`
    } catch {
      // thumbnail is optional
    }
  }

  return {
    mscxName: mscxEntry.name,
    mscxXml,
    thumbnailDataUrl,
    entryNames,
  }
}

/**
 * Strips bulky visual style/layout sections from `.mscx` XML so the AI receives
 * the musical content (metadata, parts, staves, measures, notes) compactly.
 */
export function compactMscxXmlForAi(mscxXml: string, maxChars = 32000): {
  text: string
  truncated: boolean
} {
  const stripped = mscxXml
    .replace(/<Style>[\s\S]*?<\/Style>/gi, '<Style>…</Style>')
    .replace(/<Order\b[\s\S]*?<\/Order>/gi, '')
    .replace(/<LayoutBreak>[\s\S]*?<\/LayoutBreak>/gi, '')
    .replace(/<eid>[^<]*<\/eid>/gi, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  if (stripped.length <= maxChars) {
    return { text: stripped, truncated: false }
  }
  return { text: stripped.slice(0, maxChars), truncated: true }
}

/**
 * Parses an uncompressed MuseScore `.mscx` XML document (MS 2/3/4) into a ScoreSnapshot.
 */
export function importFromMscxXml(xmlText: string, fallbackTitle = 'Importato MuseScore'): ScoreSnapshot {
  const tree = parseXmlTree(xmlText)
  const museScoreNode = findChild(tree, 'museScore') ?? tree
  const scoreNode = findChild(museScoreNode, 'Score')
  if (!scoreNode) {
    throw new Error('File MuseScore (.mscx/.mscz) non valido: manca il nodo <Score>.')
  }

  let metaTitle = ''
  let metaSubtitle = ''
  let metaComposer = ''

  for (const mt of findChildren(scoreNode, 'metaTag')) {
    const name = (mt.attrs.name || '').toLowerCase()
    const val = getAllText(mt)
    if (!val) continue
    if (name === 'worktitle' && !metaTitle) metaTitle = val
    else if (name === 'subtitle' && !metaSubtitle) metaSubtitle = val
    else if (name === 'composer' && !metaComposer) metaComposer = val
  }

  let title = ''
  let subtitle = ''
  let composer = ''

  interface StaffMeta {
    staffId: string
    name: string
    shortName?: string
    clef: ClefType
    instrumentProgram: number
    groupId?: string
    staffBracket?: 'brace' | 'bracket' | 'none'
    isPercussion: boolean
  }

  const staffMetas = new Map<string, StaffMeta>()
  const partNodes = findChildren(scoreNode, 'Part')
  let autoStaffId = 1

  partNodes.forEach((partNode, pIdx) => {
    const partStaves = findChildren(partNode, 'Staff')
    const trackName = getAllText(findChild(partNode, 'trackName'))
    const instNode = findChild(partNode, 'Instrument')
    const longName = getAllText(findChild(instNode, 'longName')) || trackName || `Voce ${pIdx + 1}`
    const shortName = getAllText(findChild(instNode, 'shortName')) || undefined

    let program = 0
    const channelNode = findChild(instNode, 'Channel')
    const progNode = findChild(channelNode, 'program')
    if (progNode?.attrs.value !== undefined) {
      const parsed = Number(progNode.attrs.value)
      if (Number.isFinite(parsed)) program = Math.max(0, Math.min(127, Math.round(parsed)))
    }

    const isGrandStaff = partStaves.length >= 2
    const groupId = isGrandStaff ? `mscz-group-${pIdx + 1}` : undefined

    partStaves.forEach((sNode, sIdx) => {
      const sid = sNode.attrs.id || String(autoStaffId)
      autoStaffId++
      const stGroup = (findChild(sNode, 'StaffType')?.attrs.group || '').toLowerCase()
      const isPercussion = stGroup === 'percussion'
      const rawClef =
        getAllText(findChild(sNode, 'defaultConcertClef')) ||
        getAllText(findChild(sNode, 'defaultClef')) ||
        (isPercussion ? 'PERC' : isGrandStaff && sIdx === 1 ? 'F' : 'G')
      const clef: ClefType = isPercussion ? 'percussion' : mapMscxClef(rawClef)

      staffMetas.set(sid, {
        staffId: sid,
        name: sIdx === 0 ? longName : '',
        shortName: sIdx === 0 ? shortName : '',
        clef,
        instrumentProgram: program,
        groupId,
        staffBracket: isGrandStaff ? 'brace' : undefined,
        isPercussion,
      })
    })
  })

  const scoreStaves = findChildren(scoreNode, 'Staff')
  const voices: Voice[] = []
  const measures: Record<string, ScoreEvent[]> = {}
  const measureMeta: NonNullable<ScoreSnapshot['measureMeta']> = {}
  const staffMeasureMeta: NonNullable<ScoreSnapshot['staffMeasureMeta']> = {}

  let globalKey: KeySignature = 0
  let globalTime: TimeSignature = { numerator: 4, denominator: 4 }
  let tempoBpm = 120
  let maxMeasures = 4

  scoreStaves.forEach((staffNode, sIdx) => {
    // Extract VBox title/subtitle/composer if present on first staff
    if (sIdx === 0) {
      for (const vbox of findChildren(staffNode, 'VBox')) {
        for (const textEl of findChildren(vbox, 'Text')) {
          const style = getAllText(findChild(textEl, 'style')).toLowerCase()
          const content = getAllText(findChild(textEl, 'text'))
          if (!content) continue
          if (style === 'title' && !title) title = content
          else if (style === 'subtitle' && !subtitle) subtitle = content
          else if (style === 'composer' && !composer) composer = content
        }
      }
    }

    const sid = staffNode.attrs.id || String(sIdx + 1)
    const meta = staffMetas.get(sid) ?? {
      staffId: sid,
      name: `Voce ${sIdx + 1}`,
      clef: 'treble' as ClefType,
      instrumentProgram: 0,
      isPercussion: false,
    }
    const voiceId = `mscz-voice-${sIdx + 1}`
    let activeClef: ClefType = meta.clef
    let activeKey: KeySignature = globalKey
    let initialClefAssigned = false

    const measureNodes = findChildren(staffNode, 'Measure')
    maxMeasures = Math.max(maxMeasures, measureNodes.length)

    measureNodes.forEach((mNode, mIdx) => {
      if (findChild(mNode, 'startRepeat')) {
        measureMeta[mIdx] = { ...(measureMeta[mIdx] ?? {}), barlineLeft: 'repeatStart' }
      }
      if (findChild(mNode, 'endRepeat')) {
        measureMeta[mIdx] = { ...(measureMeta[mIdx] ?? {}), barlineRight: 'repeatEnd' }
      }

      const voiceNodes = findChildren(mNode, 'voice')
      const containers = voiceNodes.length > 0 ? voiceNodes : [mNode]

      containers.forEach((vNode, vIdx) => {
        const layer = Math.min(4, Math.max(1, vIdx + 1)) as LayerIndex
        const events: ScoreEvent[] = []
        let activeTuplet: TupletInfo | undefined
        let currentBeat = 0
        const measureActiveAlters = new Map<number, number>()
        let pendingFermata = false

        for (const child of vNode.children) {
          switch (child.tag) {
            case 'KeySig': {
              const rawKey =
                getAllText(findChild(child, 'concertKey')) ||
                getAllText(findChild(child, 'accidental'))
              if (rawKey !== '') {
                const ks = Math.max(-7, Math.min(7, Math.round(Number(rawKey) || 0))) as KeySignature
                activeKey = ks
                if (mIdx === 0 && sIdx === 0) globalKey = ks
                else if (sIdx === 0) {
                  measureMeta[mIdx] = { ...(measureMeta[mIdx] ?? {}), keySignature: ks }
                }
              }
              break
            }
            case 'TimeSig': {
              const sigN = Math.max(1, Math.min(16, Math.round(Number(getAllText(findChild(child, 'sigN'))) || 4)))
              const rawD = Math.round(Number(getAllText(findChild(child, 'sigD'))) || 4)
              const sigD = ([1, 2, 4, 8, 16].includes(rawD) ? rawD : 4) as TimeSignature['denominator']
              const ts: TimeSignature = { numerator: sigN, denominator: sigD }
              if (mIdx === 0 && sIdx === 0) globalTime = ts
              else if (sIdx === 0) {
                measureMeta[mIdx] = { ...(measureMeta[mIdx] ?? {}), timeSignature: ts }
              }
              break
            }
            case 'Clef': {
              const rawClef =
                getAllText(findChild(child, 'concertClefType')) ||
                getAllText(findChild(child, 'transposingClefType'))
              if (rawClef) {
                const parsed = mapMscxClef(rawClef)
                if (!initialClefAssigned && mIdx === 0) {
                  activeClef = parsed
                  initialClefAssigned = true
                } else if (parsed !== activeClef) {
                  activeClef = parsed
                  const smk = measureKey(voiceId, mIdx)
                  staffMeasureMeta[smk] = { ...(staffMeasureMeta[smk] ?? {}), clefChange: parsed }
                }
              }
              break
            }
            case 'Tempo': {
              const bps = Number(getAllText(findChild(child, 'tempo')))
              if (Number.isFinite(bps) && bps > 0) {
                const bpm = Math.max(30, Math.min(300, Math.round(bps * 60)))
                if (mIdx === 0) tempoBpm = bpm
                else {
                  measureMeta[mIdx] = {
                    ...(measureMeta[mIdx] ?? {}),
                    tempoChange: { bpm },
                  }
                }
              }
              break
            }
            case 'RehearsalMark':
            case 'StaffText': {
              const txt = getAllText(findChild(child, 'text'))
              if (txt) {
                const smk = measureKey(voiceId, mIdx)
                const curr = staffMeasureMeta[smk] ?? {}
                const label = child.tag === 'RehearsalMark' ? `[${txt}]` : txt
                staffMeasureMeta[smk] = {
                  ...curr,
                  expressionTexts: [
                    ...(curr.expressionTexts ?? []),
                    { beatOffset: Math.round(currentBeat * 100) / 100, text: label },
                  ],
                }
              }
              break
            }
            case 'BarLine': {
              if (sIdx === 0) {
                const st = getAllText(findChild(child, 'subtype')).toLowerCase()
                if (st === 'end') {
                  measureMeta[mIdx] = { ...(measureMeta[mIdx] ?? {}), barlineRight: 'final' }
                } else if (st === 'double') {
                  measureMeta[mIdx] = { ...(measureMeta[mIdx] ?? {}), barlineRight: 'double' }
                }
              }
              break
            }
            case 'Fermata': {
              pendingFermata = true
              break
            }
            case 'Dynamic': {
              const subtype = getAllText(findChild(child, 'subtype')).toLowerCase()
              if (VALID_DYNAMICS.has(subtype)) {
                const smk = measureKey(voiceId, mIdx)
                const curr = staffMeasureMeta[smk] ?? {}
                staffMeasureMeta[smk] = {
                  ...curr,
                  dynamics: [
                    ...(curr.dynamics ?? []),
                    { beatOffset: Math.round(currentBeat * 100) / 100, value: subtype as DynamicType },
                  ],
                }
              }
              break
            }
            case 'Harmony': {
              const name = getAllText(findChild(child, 'name'))
              if (name) {
                const curr = measureMeta[mIdx] ?? {}
                measureMeta[mIdx] = {
                  ...curr,
                  chordSymbols: [
                    ...(curr.chordSymbols ?? []),
                    { beatOffset: Math.round(currentBeat * 100) / 100, text: name },
                  ],
                }
              }
              break
            }
            case 'Tuplet': {
              const actual = Math.round(Number(getAllText(findChild(child, 'actualNotes'))) || 3)
              const normal = Math.round(Number(getAllText(findChild(child, 'normalNotes'))) || 2)
              if (actual >= 2 && actual <= 12 && normal >= 1 && normal <= 12) {
                activeTuplet = { actual, normal }
              }
              break
            }
            case 'endTuplet': {
              activeTuplet = undefined
              break
            }
            case 'Rest': {
              const rawDur = getAllText(findChild(child, 'durationType')).toLowerCase()
              if (rawDur === 'measure') {
                pendingFermata = false
                break
              }
              const duration: Duration = MSCX_DURATION_MAP[rawDur] ?? 'quarter'
              const dotsNum = Math.round(Number(getAllText(findChild(child, 'dots'))) || 0)
              const dots: DotsCount = dotsNum >= 2 ? 2 : dotsNum === 1 ? 1 : 0
              const restEv: ScoreEvent = {
                id: `mscz-r-${sIdx}-${mIdx}-${layer}-${events.length}`,
                kind: 'rest',
                duration,
                dots,
                tuplet: activeTuplet ? { ...activeTuplet } : undefined,
                fermata: pendingFermata || undefined,
              }
              pendingFermata = false
              currentBeat += getEventBeats(restEv)
              events.push(restEv)
              break
            }
            case 'Chord': {
              // Skip pure grace-note chords
              if (
                findChild(child, 'appoggiatura') ||
                findChild(child, 'acciaccatura') ||
                findChild(child, 'grace4') ||
                findChild(child, 'grace8after') ||
                findChild(child, 'grace16')
              ) {
                break
              }
              const rawDur = getAllText(findChild(child, 'durationType')).toLowerCase()
              const duration: Duration = MSCX_DURATION_MAP[rawDur] ?? 'quarter'
              const dotsNum = Math.round(Number(getAllText(findChild(child, 'dots'))) || 0)
              const dots: DotsCount = dotsNum >= 2 ? 2 : dotsNum === 1 ? 1 : 0

              const noteNodes = findChildren(child, 'Note')
              if (noteNodes.length === 0) break

              const evId = `mscz-n-${sIdx}-${mIdx}-${layer}-${events.length}`
              const pitchNotes: PitchNote[] = []

              noteNodes.forEach((nNode, nIdx) => {
                const pitchVal = Number(getAllText(findChild(nNode, 'pitch')))
                if (!Number.isFinite(pitchVal)) return
                const tpcRaw = getAllText(findChild(nNode, 'tpc'))
                const tpc = tpcRaw !== '' ? Number(tpcRaw) : null
                const { step, accidental } = pitchAndTpcToStaff(
                  pitchVal,
                  tpc,
                  activeClef,
                  activeKey,
                  measureActiveAlters,
                )
                const spanners = findChildren(nNode, 'Spanner').filter(
                  (sp) => sp.attrs.type === 'Tie',
                )
                const tieStart = spanners.some((sp) => Boolean(findChild(sp, 'Tie')))
                const tieStop = spanners.some((sp) => Boolean(findChild(sp, 'prev')))
                pitchNotes.push({
                  id: `${evId}-p${nIdx}`,
                  step,
                  accidental,
                  tieStart: tieStart || undefined,
                  tieStop: tieStop || undefined,
                })
              })

              if (pitchNotes.length === 0) break

              const lyricsNodes = findChildren(child, 'Lyrics')
              let lyrics: Record<number, LyricSyllable> | undefined
              if (lyricsNodes.length > 0) {
                const map: Record<number, LyricSyllable> = {}
                lyricsNodes.forEach((lNode, idx) => {
                  const text = getAllText(findChild(lNode, 'text'))
                  if (!text) return
                  const verseNo = Math.max(1, Math.round(Number(getAllText(findChild(lNode, 'no'))) || 0) + 1)
                  const rawSyl = getAllText(findChild(lNode, 'syllabic')).toLowerCase()
                  const syllabic: LyricSyllable['syllabic'] =
                    rawSyl === 'begin' || rawSyl === 'middle' || rawSyl === 'end'
                      ? rawSyl
                      : 'single'
                  map[idx === 0 && !findChild(lNode, 'no') ? 1 : verseNo] = { text, syllabic }
                })
                if (Object.keys(map).length > 0) lyrics = map
              }

              const articulations = pendingFermata ? (['fermata'] as const) : undefined
              pendingFermata = false

              const noteEv = normalizeNoteEvent({
                id: evId,
                kind: 'note',
                step: pitchNotes[0].step,
                accidental: pitchNotes[0].accidental,
                notes: pitchNotes,
                duration,
                dots,
                tuplet: activeTuplet ? { ...activeTuplet } : undefined,
                articulations: articulations ? [...articulations] : undefined,
                lyrics,
              })
              currentBeat += getEventBeats(noteEv)
              events.push(noteEv)
              break
            }
            default:
              break
          }
        }

        if (events.length > 0) {
          measures[measureKey(voiceId, mIdx, layer)] = events
        }
      })
    })

    voices.push({
      id: voiceId,
      name: meta.name,
      shortName: meta.shortName,
      clef: activeClef,
      instrumentProgram: meta.instrumentProgram,
      groupId: meta.groupId,
      staffBracket: meta.staffBracket,
      isPercussion: meta.isPercussion,
      volume: 0.85,
      pan: 0,
    })
  })

  if (voices.length === 0) {
    voices.push({ id: 'voice-1', name: 'Voce 1', clef: 'treble', instrumentProgram: 0 })
  }

  const finalTitle = title || metaTitle || fallbackTitle.replace(/\.(mscz|mscx)$/i, '')
  const rawSubtitle = subtitle || metaSubtitle
  const finalSubtitle = rawSubtitle && rawSubtitle !== finalTitle ? rawSubtitle : ''
  const finalComposer = composer || metaComposer

  const perPage = systemsPerPage(voices.length) * 4
  const pageCount = Math.max(1, Math.min(60, Math.ceil(maxMeasures / perPage)))

  return migrateScoreSnapshot({
    title: finalTitle,
    subtitle: finalSubtitle,
    composer: finalComposer,
    tempo: String(tempoBpm),
    keySignature: globalKey,
    timeSignature: globalTime,
    pageCount,
    voices,
    measures,
    measureMeta: Object.keys(measureMeta).length > 0 ? measureMeta : undefined,
    staffMeasureMeta: Object.keys(staffMeasureMeta).length > 0 ? staffMeasureMeta : undefined,
  })
}

export async function importFromMsczBytes(
  bytes: Uint8Array,
  fileName = 'Importato MuseScore',
): Promise<ScoreSnapshot> {
  const { mscxXml } = await extractMscxFromMsczBytes(bytes)
  return importFromMscxXml(mscxXml, fileName)
}

/**
 * Extracts and imports a compressed MusicXML (`.mxl`) ZIP archive.
 */
export async function importFromMxlBytes(bytes: Uint8Array): Promise<ScoreSnapshot> {
  const entries = readZipEntries(bytes)
  let targetName: string | null = null
  const containerEntry = entries.find(
    (e) => !e.isDirectory && e.name.toLowerCase() === 'meta-inf/container.xml',
  )
  if (containerEntry) {
    const containerXml = await containerEntry.readText()
    const rootPaths = findRootFilesFromContainer(containerXml)
    const xmlRoot = rootPaths.find(
      (p) =>
        !p.toLowerCase().startsWith('meta-inf/') &&
        /\.(musicxml|xml)$/i.test(p) &&
        entries.some((e) => e.name === p),
    )
    if (xmlRoot) {
      targetName = xmlRoot
    }
  }
  const xmlEntry =
    (targetName ? entries.find((e) => e.name === targetName) : undefined) ??
    entries.find(
      (e) =>
        !e.isDirectory &&
        !e.name.toLowerCase().startsWith('meta-inf/') &&
        /\.(musicxml|xml)$/i.test(e.name),
    )
  if (!xmlEntry) {
    throw new Error('Archivio .mxl non valido: nessun file MusicXML trovato.')
  }
  const xmlText = await xmlEntry.readText()
  return importFromMusicXml(xmlText)
}
