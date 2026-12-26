import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  LINE_GAP,
  STAFF_HEIGHT,
  computeMeasureGroups,
  type BeamOverride,
} from '../music/beaming'
import { layoutChordNotes } from '../music/collisions'
import {
  computeCrossStaffMeasureXMap,
  computeEventBeatOffsets,
  computeMeasurePrefixWidth,
  computeSystemMeasureWidths,
  computeVoiceTopYs,
  getShortName,
  stepToY,
} from '../music/layout'
import { SMUFL, numberToTimeSigGlyphs } from '../music/smufl'
import {
  getActiveLayersInMeasure,
  getEffectiveClef,
  getEffectiveKeySignature,
  getEffectiveTimeSignature,
  getKeySignatureGlyphPositions,
  getMeasureCapacityBeats,
} from '../music/theory'
import {
  ACCIDENTAL_META,
  CLEF_META,
  DURATION_META,
  DYNAMIC_META,
  MAX_STEP,
  MEASURE_COUNT,
  MIN_STEP,
  getEventBeats,
  getEventNotes,
  getLedgerSteps,
  measureKey,
  type Accidental,
  type ArticulationType,
  type DotsCount,
  type Duration,
  type LayerIndex,
  type OrnamentType,
  type ScoreEvent,
  type ScoreSnapshot,
  type TimeSignature,
  type TupletInfo,
  type Voice,
} from '../music/types'

export const SVG_WIDTH = 712
const TOP_PAD = 36
const BOTTOM_PAD = 30
const RIGHT_MARGIN = 4
const CHAR_WIDTH_PX = 7.4
const MAX_LABEL_LINES = 2
const BEAM_THICKNESS = 4.5
const BEAM_GAP = 6.2

export interface SelectedEventRef {
  key: string
  eventId: string
  voiceId: string
  measureIndex: number
  layer: LayerIndex
}

export interface PlayheadState {
  measureIndex: number
  beatInMeasure: number
}

export interface PlayheadBus {
  subscribe: (listener: (pos: PlayheadState | null) => void) => () => void
  getCurrent: () => PlayheadState | null
}

interface GhostNote {
  voiceId: string
  measureIndex: number
  step: number
  x: number
}

function wrapVoiceName(name: string, maxCharsPerLine: number): string[] {
  const trimmed = name.trim()
  if (!trimmed) return ['']
  if (trimmed.length <= maxCharsPerLine) return [trimmed]

  const words = trimmed.split(/\s+/)
  const lines: string[] = []
  let current = ''

  for (const word of words) {
    if (!current) {
      current = word
    } else if ((current + ' ' + word).length <= maxCharsPerLine) {
      current += ' ' + word
    } else {
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)

  const splitLines: string[] = []
  for (const line of lines) {
    if (line.length <= maxCharsPerLine) {
      splitLines.push(line)
    } else {
      for (let i = 0; i < line.length; i += maxCharsPerLine) {
        splitLines.push(line.slice(i, i + maxCharsPerLine))
      }
    }
  }

  if (splitLines.length <= MAX_LABEL_LINES) return splitLines
  const head = splitLines.slice(0, MAX_LABEL_LINES - 1)
  const tail = splitLines.slice(MAX_LABEL_LINES - 1).join('')
  return [...head, tail.slice(0, Math.max(1, maxCharsPerLine - 1)) + '…']
}

function articulationGlyph(art: ArticulationType, above: boolean): string {
  switch (art) {
    case 'staccato':
      return above ? SMUFL.articStaccatoAbove : SMUFL.articStaccatoBelow
    case 'staccatissimo':
      return above ? SMUFL.articStaccatissimoAbove : SMUFL.articStaccatissimoBelow
    case 'accent':
      return above ? SMUFL.articAccentAbove : SMUFL.articAccentBelow
    case 'tenuto':
      return above ? SMUFL.articTenutoAbove : SMUFL.articTenutoBelow
    case 'marcato':
      return above ? SMUFL.articMarcatoAbove : SMUFL.articMarcatoBelow
    case 'fermata':
      return above ? SMUFL.fermataAbove : SMUFL.fermataBelow
  }
}

function ornamentGlyph(orn: OrnamentType): string {
  switch (orn) {
    case 'trill':
      return SMUFL.ornamentTrill
    case 'mordent':
      return SMUFL.ornamentMordent
    case 'invertedMordent':
      return SMUFL.ornamentShortTrill
    case 'turn':
      return SMUFL.ornamentTurn
    case 'arpeggio':
      return SMUFL.wiggleArpeggiatoUp
  }
}

function renderTimeSignature(ts: TimeSignature, x: number, topY: number, key: string) {
  if (ts.symbol === 'common') {
    return (
      <text
        key={key}
        className="music-glyph static-glyph time-signature"
        x={x}
        y={topY + LINE_GAP * 2}
        fontSize={STAFF_HEIGHT}
        textAnchor="middle"
      >
        {SMUFL.timeSigCommon}
      </text>
    )
  }
  if (ts.symbol === 'cut') {
    return (
      <text
        key={key}
        className="music-glyph static-glyph time-signature"
        x={x}
        y={topY + LINE_GAP * 2}
        fontSize={STAFF_HEIGHT}
        textAnchor="middle"
      >
        {SMUFL.timeSigCutCommon}
      </text>
    )
  }
  return (
    <g key={key} className="music-glyph static-glyph time-signature">
      <text x={x} y={topY + LINE_GAP} fontSize={STAFF_HEIGHT} textAnchor="middle">
        {numberToTimeSigGlyphs(ts.numerator)}
      </text>
      <text x={x} y={topY + LINE_GAP * 3} fontSize={STAFF_HEIGHT} textAnchor="middle">
        {numberToTimeSigGlyphs(ts.denominator)}
      </text>
    </g>
  )
}

interface EventGlyphProps {
  event: ScoreEvent
  x: number
  topY: number
  isSelected?: boolean
  isGhost?: boolean
  layer?: LayerIndex
  hasMultipleLayers?: boolean
  isPercussion?: boolean
  beamOverride?: BeamOverride
  onSelect?: (e: React.MouseEvent) => void
}

function EventGlyph({
  event,
  x,
  topY,
  isSelected = false,
  isGhost = false,
  layer = 1,
  hasMultipleLayers = false,
  isPercussion = false,
  beamOverride,
  onSelect,
}: EventGlyphProps) {
  const middleY = topY + LINE_GAP * 2
  const layerCls = layer > 1 ? ` is-layer-${layer}` : ''
  const cls = `score-event${isSelected ? ' is-selected' : ''}${isGhost ? ' is-ghost' : ''}${layerCls}`
  const dots = event.dots ?? 0

  if (event.kind === 'rest') {
    const restMeta = DURATION_META[event.duration]
    const layerShift = hasMultipleLayers ? (layer % 2 === 1 ? -LINE_GAP : LINE_GAP) : 0
    const restY =
      (event.duration === 'whole'
        ? topY + LINE_GAP
        : event.duration === 'breve'
          ? topY + LINE_GAP * 2
          : middleY) + layerShift
    const dotBaseX =
      event.duration === 'whole' || event.duration === 'half' || event.duration === 'breve'
        ? x + 11.5
        : x + 9.5
    const dotY =
      (event.duration === 'breve' ? topY + LINE_GAP * 1.5 : middleY - LINE_GAP / 2) +
      layerShift

    return (
      <g className={cls} onClick={onSelect}>
        <text
          className="music-glyph static-glyph"
          x={x}
          y={restY}
          fontSize={STAFF_HEIGHT}
          textAnchor="middle"
        >
          {restMeta.restGlyph}
        </text>
        {dots > 0 &&
          Array.from({ length: dots }).map((_, dIdx) => (
            <text
              key={dIdx}
              className="music-glyph static-glyph"
              x={dotBaseX + dIdx * 6.5}
              y={dotY}
              fontSize={STAFF_HEIGHT}
              textAnchor="middle"
            >
              {SMUFL.augmentationDot}
            </text>
          ))}
        {event.fermata && (
          <text
            className="music-glyph static-glyph"
            x={x}
            y={topY - 8}
            fontSize={STAFF_HEIGHT * 0.9}
            textAnchor="middle"
          >
            {SMUFL.fermataAbove}
          </text>
        )}
      </g>
    )
  }

  const meta = DURATION_META[event.duration]
  const rawNotes = getEventNotes(event)
  const avgStep = rawNotes.reduce((s, n) => s + n.step, 0) / rawNotes.length
  const defaultStemUp = hasMultipleLayers ? layer % 2 === 1 : avgStep < 0
  const stemUp = beamOverride ? beamOverride.stemUp : defaultStemUp

  const positioned = layoutChordNotes(rawNotes, middleY, stemUp, meta.halfHeadW)
  const lowestNote = positioned[0]
  const highestNote = positioned[positioned.length - 1]
  const stemLen = LINE_GAP * (3.45 + (meta.stemExtraLines ?? 0))
  const halfHeadW = meta.halfHeadW
  const stemX = stemUp ? x + halfHeadW - 0.6 : x - halfHeadW + 0.6
  const stemStartY = stemUp ? lowestNote.y - 1 : highestNote.y + 1
  const stemEndY = beamOverride
    ? beamOverride.tipY
    : stemUp
      ? highestNote.y - stemLen
      : lowestNote.y + stemLen

  // Collect unique ledger lines across all notes in chord
  const ledgerSet = new Set<number>()
  for (const p of positioned) {
    for (const ls of getLedgerSteps(p.note.step)) ledgerSet.add(ls)
  }
  const hasRightDisplaced = stemUp && positioned.some((p) => p.dx > 0)
  const dotBaseX = x + halfHeadW + (hasRightDisplaced ? 11.4 : 0) + 6.5
  const flagGlyph = stemUp ? meta.flagUpGlyph : meta.flagDownGlyph
  const headGlyph =
    isPercussion && (event.duration === 'quarter' || event.duration === 'eighth' || event.duration === 'sixteenth')
      ? highestNote.note.step >= 4
        ? SMUFL.noteheadXBlack
        : meta.headGlyph
      : meta.headGlyph

  // Articulations & ornaments placement
  const artAbove = !stemUp
  const artBaseY = artAbove
    ? Math.min(topY - 8, highestNote.y - 12)
    : Math.max(topY + STAFF_HEIGHT + 12, lowestNote.y + 14)

  return (
    <g className={cls} onClick={onSelect}>
      {/* Grace notes (acciaccatura / appoggiatura) */}
      {event.graceNotes?.map((gn, gIdx) => {
        const gx = x - halfHeadW - 14 - (event.graceNotes!.length - 1 - gIdx) * 11
        const gy = middleY - gn.step * (LINE_GAP / 2)
        return (
          <g key={`grace-${gIdx}`} className="grace-note">
            <text
              className="music-glyph static-glyph"
              x={gx}
              y={gy}
              fontSize={STAFF_HEIGHT * 0.65}
              textAnchor="middle"
            >
              {SMUFL.noteheadBlack}
            </text>
            <line
              className="note-stem"
              x1={gx + 3.5}
              y1={gy}
              x2={gx + 3.5}
              y2={gy - 18}
              strokeWidth={1}
            />
            <text
              className="music-glyph static-glyph"
              x={gx + 3.2}
              y={gy - 18}
              fontSize={STAFF_HEIGHT * 0.65}
            >
              {gn.duration === 'sixteenth' ? SMUFL.flag16thUp : SMUFL.flag8thUp}
            </text>
            {gn.slash && (
              <line
                x1={gx + 0.5}
                y1={gy - 8}
                x2={gx + 9}
                y2={gy - 15}
                stroke="currentColor"
                strokeWidth={1.1}
              />
            )}
          </g>
        )
      })}

      {/* Arpeggio wiggle */}
      {event.ornaments?.includes('arpeggio') && positioned.length > 1 && (
        <text
          className="music-glyph static-glyph"
          x={x - halfHeadW - 10}
          y={lowestNote.y}
          fontSize={STAFF_HEIGHT * 0.9}
          textAnchor="middle"
        >
          {SMUFL.wiggleArpeggiatoUp}
        </text>
      )}

      {/* Ledger lines */}
      {Array.from(ledgerSet).map((ls) => {
        const ly = middleY - ls * (LINE_GAP / 2)
        return (
          <line
            key={ls}
            className="ledger-line"
            x1={x - 10.5}
            y1={ly}
            x2={x + 10.5 + (hasRightDisplaced ? 10 : 0)}
            y2={ly}
          />
        )
      })}

      {/* Chord notes: accidentals, noteheads, dots */}
      {positioned.map((p) => (
        <g key={p.note.id}>
          {p.note.accidental && p.accidentalDx !== null && (
            <text
              className="music-glyph static-glyph"
              x={x + p.accidentalDx}
              y={p.y}
              fontSize={STAFF_HEIGHT}
              textAnchor="middle"
            >
              {ACCIDENTAL_META[p.note.accidental].glyph}
            </text>
          )}
          <text
            className="music-glyph static-glyph note-head"
            x={x + p.dx}
            y={p.y}
            fontSize={STAFF_HEIGHT}
            textAnchor="middle"
          >
            {headGlyph}
          </text>
          {dots > 0 &&
            Array.from({ length: dots }).map((_, dIdx) => (
              <text
                key={dIdx}
                className="music-glyph static-glyph"
                x={dotBaseX + dIdx * 6.5}
                y={p.dotY}
                fontSize={STAFF_HEIGHT}
                textAnchor="middle"
              >
                {SMUFL.augmentationDot}
              </text>
            ))}
        </g>
      ))}

      {/* Stem */}
      {meta.hasStem && (
        <line
          className="note-stem"
          x1={stemX}
          y1={stemStartY}
          x2={stemX}
          y2={stemEndY}
        />
      )}

      {/* Flag (only when not beamed) */}
      {!beamOverride && meta.hasFlag && flagGlyph && (
        <text
          className="music-glyph static-glyph"
          x={stemX - 0.5}
          y={stemEndY}
          fontSize={STAFF_HEIGHT}
        >
          {flagGlyph}
        </text>
      )}

      {/* Articulations */}
      {event.articulations?.map((art, aIdx) => (
        <text
          key={`art-${aIdx}`}
          className="music-glyph static-glyph"
          x={x}
          y={artBaseY + (artAbove ? -aIdx * 10 : aIdx * 10)}
          fontSize={STAFF_HEIGHT * 0.85}
          textAnchor="middle"
        >
          {articulationGlyph(art, artAbove)}
        </text>
      ))}

      {/* Ornaments (excluding arpeggio drawn beside chord) */}
      {event.ornaments
        ?.filter((o) => o !== 'arpeggio')
        .map((orn, oIdx) => (
          <text
            key={`orn-${oIdx}`}
            className="music-glyph static-glyph"
            x={x}
            y={Math.min(topY - 12, highestNote.y - 18) - oIdx * 11}
            fontSize={STAFF_HEIGHT * 0.8}
            textAnchor="middle"
          >
            {ornamentGlyph(orn)}
          </text>
        ))}

      {/* Lyrics (verses 1..4) */}
      {event.lyrics &&
        Object.entries(event.lyrics).map(([verseStr, syl]) => {
          const vNum = Number(verseStr) || 1
          const display =
            syl.syllabic === 'begin' || syl.syllabic === 'middle'
              ? `${syl.text}-`
              : syl.text
          return (
            <text
              key={`lyr-${vNum}`}
              className="lyric-text"
              x={x}
              y={topY + STAFF_HEIGHT + 20 + (vNum - 1) * 12}
              textAnchor="middle"
              fontSize={10.5}
            >
              {display}
            </text>
          )
        })}
    </g>
  )
}

export interface StaffSystemProps {
  snapshot: ScoreSnapshot
  systemIndex: number
  isVeryFirst: boolean
  isVeryLast: boolean
  leftMargin: number
  tempo: string
  onTempoChange: (value: string) => void
  noteInputMode: boolean
  activeLayer: LayerIndex
  activeDuration: Duration
  inputRest: boolean
  inputDots: DotsCount
  inputTuplet: TupletInfo | null
  activeAccidental: Accidental | null
  selectedEvents: SelectedEventRef[]
  playingMeasureIndex: number | null
  playheadBus: PlayheadBus
  onSelectEvent: (
    ref: SelectedEventRef,
    voice: Voice,
    event: ScoreEvent,
    e: React.MouseEvent,
  ) => void
  onInsertEvent: (
    voice: Voice,
    measureIndex: number,
    step: number,
    shiftChord: boolean,
  ) => void
}

const SYSTEM_LAYERS: readonly LayerIndex[] = [1, 2, 3, 4]

function areStaffSystemPropsEqual(
  prev: StaffSystemProps,
  next: StaffSystemProps,
): boolean {
  if (
    prev.systemIndex !== next.systemIndex ||
    prev.isVeryFirst !== next.isVeryFirst ||
    prev.isVeryLast !== next.isVeryLast ||
    prev.leftMargin !== next.leftMargin ||
    prev.noteInputMode !== next.noteInputMode ||
    prev.playingMeasureIndex !== next.playingMeasureIndex ||
    prev.selectedEvents !== next.selectedEvents ||
    prev.playheadBus !== next.playheadBus ||
    prev.onSelectEvent !== next.onSelectEvent ||
    prev.onInsertEvent !== next.onInsertEvent ||
    prev.onTempoChange !== next.onTempoChange
  ) {
    return false
  }

  if (prev.isVeryFirst && prev.tempo !== next.tempo) {
    return false
  }

  if (
    next.noteInputMode &&
    (prev.activeLayer !== next.activeLayer ||
      prev.activeDuration !== next.activeDuration ||
      prev.inputRest !== next.inputRest ||
      prev.inputDots !== next.inputDots ||
      prev.inputTuplet !== next.inputTuplet ||
      prev.activeAccidental !== next.activeAccidental)
  ) {
    return false
  }

  const prevSnap = prev.snapshot
  const nextSnap = next.snapshot
  if (prevSnap === nextSnap) return true

  if (
    prevSnap.voices !== nextSnap.voices ||
    prevSnap.keySignature !== nextSnap.keySignature ||
    prevSnap.timeSignature !== nextSnap.timeSignature ||
    prevSnap.spanners !== nextSnap.spanners ||
    prevSnap.measureMeta !== nextSnap.measureMeta ||
    prevSnap.staffMeasureMeta !== nextSnap.staffMeasureMeta
  ) {
    return false
  }

  if (prevSnap.measures !== nextSnap.measures) {
    const firstM = next.systemIndex * MEASURE_COUNT
    const lastM = firstM + MEASURE_COUNT - 1
    for (const v of nextSnap.voices) {
      for (let m = firstM; m <= lastM; m++) {
        for (const layer of SYSTEM_LAYERS) {
          const k = measureKey(v.id, m, layer)
          if (prevSnap.measures[k] !== nextSnap.measures[k]) {
            return false
          }
        }
      }
    }
  }

  return true
}

function StaffSystemImpl({
  snapshot,
  systemIndex,
  isVeryFirst,
  isVeryLast,
  leftMargin,
  tempo,
  onTempoChange,
  noteInputMode,
  activeLayer,
  activeDuration,
  inputRest,
  inputDots,
  inputTuplet,
  activeAccidental,
  selectedEvents,
  playingMeasureIndex,
  playheadBus,
  onSelectEvent,
  onInsertEvent,
}: StaffSystemProps) {
  const { voices, measures } = snapshot
  const svgRef = useRef<SVGSVGElement | null>(null)
  const playheadLineRef = useRef<SVGLineElement | null>(null)
  const [ghost, setGhost] = useState<GhostNote | null>(null)

  const measureIndices = useMemo(
    () =>
      Array.from(
        { length: MEASURE_COUNT },
        (_, i) => systemIndex * MEASURE_COUNT + i,
      ),
    [systemIndex],
  )
  const startX = leftMargin
  const endX = SVG_WIDTH - RIGHT_MARGIN
  const clefWidth = 36
  const contentStart = startX + clefWidth
  const effectiveEnd = isVeryLast ? endX - 6.5 : endX
  const availableW = Math.max(100, effectiveEnd - contentStart)

  const { measureWidths, measureStarts, measureXMaps, voiceTopYs, braceGroups } = useMemo(() => {
    const widths = computeSystemMeasureWidths(snapshot, measureIndices, availableW)
    const starts: number[] = []
    let runX = contentStart
    for (let i = 0; i < MEASURE_COUNT; i++) {
      starts.push(runX)
      runX += widths[i]
    }
    const xMaps = measureIndices.map((globalM, localIdx) => {
      const prefixW = computeMeasurePrefixWidth(snapshot, globalM, localIdx === 0)
      const mLeft = starts[localIdx] + prefixW
      const mW = Math.max(30, widths[localIdx] - prefixW)
      return {
        prefixW,
        mLeft,
        mW,
        ...computeCrossStaffMeasureXMap(snapshot, globalM, mLeft, mW),
      }
    })
    const topYs = computeVoiceTopYs(voices, TOP_PAD)

    const braces: Array<{ topY: number; bottomY: number }> = []
    let gi = 0
    while (gi < voices.length) {
      const v = voices[gi]
      if (v.groupId && v.staffBracket === 'brace') {
        let endIdx = gi
        while (
          endIdx + 1 < voices.length &&
          voices[endIdx + 1].groupId === v.groupId
        ) {
          endIdx++
        }
        if (endIdx > gi) {
          braces.push({
            topY: topYs[gi],
            bottomY: topYs[endIdx] + STAFF_HEIGHT,
          })
        }
        gi = endIdx + 1
      } else {
        gi++
      }
    }

    return {
      measureWidths: widths,
      measureStarts: starts,
      measureXMaps: xMaps,
      voiceTopYs: topYs,
      braceGroups: braces,
    }
  }, [availableW, contentStart, measureIndices, snapshot, voices])

  const firstStaffTop = voiceTopYs[0] ?? TOP_PAD
  const lastStaffBottom =
    (voiceTopYs[voiceTopYs.length - 1] ?? TOP_PAD) + STAFF_HEIGHT
  const totalHeight = lastStaffBottom + BOTTOM_PAD

  // Imperatively update SVG playhead line at 60fps without triggering React re-renders
  const measureXMapsRef = useRef(measureXMaps)
  useEffect(() => {
    measureXMapsRef.current = measureXMaps
  }, [measureXMaps])

  useEffect(() => {
    const firstM = systemIndex * MEASURE_COUNT
    const lastM = firstM + MEASURE_COUNT - 1
    const applyPlayhead = (pos: PlayheadState | null) => {
      const line = playheadLineRef.current
      if (!line) return
      if (pos && pos.measureIndex >= firstM && pos.measureIndex <= lastM) {
        const xMap = measureXMapsRef.current[pos.measureIndex - firstM]
        if (xMap) {
          const x = xMap.beatToX(pos.beatInMeasure)
          line.setAttribute('x1', String(x))
          line.setAttribute('x2', String(x))
          line.style.display = ''
          return
        }
      }
      line.style.display = 'none'
    }
    applyPlayhead(playheadBus.getCurrent())
    return playheadBus.subscribe(applyPlayhead)
  }, [playheadBus, systemIndex])

  const labelGap = voices.length > 1 ? 18 : 11
  const maxCharsPerLine = Math.max(
    8,
    Math.floor((leftMargin - labelGap - 4) / CHAR_WIDTH_PX),
  )

  const firstMeasureNumber = systemIndex * MEASURE_COUNT + 1
  const showLabels = isVeryFirst || voices.length > 1

  const bx = startX - 8
  const bt = firstStaffTop - 1
  const bb = lastStaffBottom + 1

  const hitTest = (
    clientX: number,
    clientY: number,
  ): { voice: Voice; ghost: GhostNote } | null => {
    const svg = svgRef.current
    if (!svg) return null
    const ctm = svg.getScreenCTM()
    if (!ctm) return null

    const pt = svg.createSVGPoint()
    pt.x = clientX
    pt.y = clientY
    const local = pt.matrixTransform(ctm.inverse())

    if (local.x < contentStart || local.x > effectiveEnd) return null

    let localMeasureIdx = -1
    for (let i = 0; i < MEASURE_COUNT; i++) {
      if (local.x >= measureStarts[i] && local.x <= measureStarts[i] + measureWidths[i]) {
        localMeasureIdx = i
        break
      }
    }
    if (localMeasureIdx === -1) return null

    let bestVoiceIdx = -1
    let bestDist = Infinity
    for (let i = 0; i < voices.length; i++) {
      const topY = voiceTopYs[i]
      const middleY = topY + LINE_GAP * 2
      const dist = Math.abs(local.y - middleY)
      if (dist < STAFF_HEIGHT * 1.1 && dist < bestDist) {
        bestDist = dist
        bestVoiceIdx = i
      }
    }
    if (bestVoiceIdx === -1) return null

    const voice = voices[bestVoiceIdx]
    const topY = voiceTopYs[bestVoiceIdx]
    const middleY = topY + LINE_GAP * 2
    const rawStep = Math.round((middleY - local.y) / (LINE_GAP / 2))
    const step = Math.max(MIN_STEP, Math.min(MAX_STEP, rawStep))
    const measureIndex = measureIndices[localMeasureIdx]

    const key = measureKey(voice.id, measureIndex, activeLayer)
    const existing = measures[key] ?? []
    const usedBeats = existing.reduce((s, e) => s + getEventBeats(e), 0)
    const xMap = measureXMaps[localMeasureIdx]
    const nextX = existing.length === 0 ? xMap.mLeft + 22 : xMap.beatToX(usedBeats) + 14

    return {
      voice,
      ghost: {
        voiceId: voice.id,
        measureIndex,
        step,
        x: Math.max(
          xMap.mLeft + 14,
          Math.min(measureStarts[localMeasureIdx] + measureWidths[localMeasureIdx] - 14, nextX),
        ),
      },
    }
  }

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!noteInputMode) {
      if (ghost) setGhost(null)
      return
    }
    const hit = hitTest(e.clientX, e.clientY)
    const nextGhost = hit ? hit.ghost : null
    setGhost((prev) => {
      if (!prev && !nextGhost) return prev
      if (
        prev &&
        nextGhost &&
        prev.voiceId === nextGhost.voiceId &&
        prev.measureIndex === nextGhost.measureIndex &&
        prev.step === nextGhost.step &&
        Math.abs(prev.x - nextGhost.x) < 0.5
      ) {
        return prev
      }
      return nextGhost
    })
  }

  const handleSvgPointerLeave = () => {
    setGhost((prev) => (prev === null ? prev : null))
  }

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!noteInputMode) return
    const target = e.target as HTMLElement
    if (target.closest('input, button')) return
    const hit = hitTest(e.clientX, e.clientY)
    if (!hit) return
    onInsertEvent(hit.voice, hit.ghost.measureIndex, hit.ghost.step, e.shiftKey)
  }

  // Memoize all engraved notation elements so moving the ghost cursor in note-input mode
  // does not recompute beaming/collisions or re-diff existing SVG notes/barlines.
  const engravedContent = useMemo(() => {
    const selectedIdsByKey = new Map<string, Set<string>>()
    for (const sel of selectedEvents) {
      let set = selectedIdsByKey.get(sel.key)
      if (!set) {
        set = new Set()
        selectedIdsByKey.set(sel.key, set)
      }
      set.add(sel.eventId)
    }

    const eventCoords = new Map<
      string,
      { x: number; topY: number; noteYs: Map<number, number>; event: ScoreEvent }
    >()

    return (
      <>
      {/* Tempo marking above measure 1 of first system */}
      {isVeryFirst && (
        <foreignObject
          x={startX + 40}
          y={0}
          width={140}
          height={26}
          className="tempo-fo"
        >
          <div className="tempo-marking">
            <span className="tempo-note" aria-hidden="true">
              {SMUFL.noteQuarterUp}
            </span>
            <span className="tempo-eq">=</span>
            <input
              type="text"
              inputMode="numeric"
              className="tempo-input"
              value={tempo}
              onChange={(e) =>
                onTempoChange(e.target.value.replace(/[^\d]/g, '').slice(0, 3))
              }
              aria-label="Tempo BPM"
            />
          </div>
        </foreignObject>
      )}

      {/* Measure number on systems 2+ */}
      {!isVeryFirst && (
        <text className="measure-number" x={startX + 2} y={firstStaffTop - 8}>
          {firstMeasureNumber}
        </text>
      )}

      {/* Measure-level global annotations (tempo changes, voltas, navigation, chord symbols) */}
      {measureIndices.map((globalM, localIdx) => {
        const meta = snapshot.measureMeta?.[globalM]
        if (!meta) return null
        const mStart = measureStarts[localIdx]
        const mW = measureWidths[localIdx]
        const xMap = measureXMaps[localIdx]

        return (
          <g key={`mmeta-${globalM}`}>
            {/* Mid-score tempo / agogic change */}
            {meta.tempoChange && (
              <text
                className="tempo-change-label"
                x={mStart + 4}
                y={firstStaffTop - 16}
                fontSize={10.5}
                fontWeight={600}
              >
                {meta.tempoChange.text ? `${meta.tempoChange.text} ` : ''}
                {meta.tempoChange.bpm ? `♩= ${meta.tempoChange.bpm}` : ''}
                {meta.tempoChange.gradual === 'rit' ? 'rit.' : ''}
                {meta.tempoChange.gradual === 'accel' ? 'accel.' : ''}
              </text>
            )}

            {/* Volta bracket (1st / 2nd ending) */}
            {meta.volta && (
              <g className="volta-bracket">
                <path
                  d={`M ${mStart + 1} ${firstStaffTop - 10} L ${mStart + 1} ${firstStaffTop - 22} L ${mStart + mW - 2} ${firstStaffTop - 22}`}
                  fill="none"
                  stroke="#000000"
                  strokeWidth={1.1}
                />
                <text
                  x={mStart + 6}
                  y={firstStaffTop - 12}
                  fontSize={10}
                  fontWeight={700}
                >
                  {meta.volta.numbers.map((n) => `${n}.`).join(' ')}
                </text>
              </g>
            )}

            {/* Navigation marks (Segno, Coda, D.C., D.S., Fine, To Coda) */}
            {meta.navigation?.map((nav, nIdx) => {
              const nx = nav === 'segno' || nav === 'coda' ? mStart + 10 : mStart + mW - 8
              const anchor = nav === 'segno' || nav === 'coda' ? 'start' : 'end'
              const navLabels: Record<string, string> = {
                segno: SMUFL.segno,
                coda: SMUFL.coda,
                dc: 'D.C.',
                dcAlFine: 'D.C. al Fine',
                ds: 'D.S.',
                dsAlFine: 'D.S. al Fine',
                dsAlCoda: 'D.S. al Coda',
                fine: 'Fine',
                toCoda: 'To Coda ⊕',
              }
              const isGlyph = nav === 'segno' || nav === 'coda'
              return (
                <text
                  key={`nav-${nIdx}`}
                  className={isGlyph ? 'music-glyph static-glyph' : 'nav-text'}
                  x={nx}
                  y={firstStaffTop - 14 - nIdx * 11}
                  fontSize={isGlyph ? STAFF_HEIGHT * 0.65 : 10}
                  fontStyle={isGlyph ? undefined : 'italic'}
                  fontWeight={isGlyph ? undefined : 600}
                  textAnchor={anchor}
                >
                  {navLabels[nav] ?? nav}
                </text>
              )
            })}

            {/* Chord symbols */}
            {meta.chordSymbols?.map((cs, cIdx) => (
              <text
                key={`cs-${cIdx}`}
                className="chord-symbol-text"
                x={xMap.beatToX(cs.beatOffset)}
                y={firstStaffTop - 10}
                fontSize={11}
                fontWeight={600}
                textAnchor="middle"
              >
                {cs.text}
              </text>
            ))}
          </g>
        )
      })}

      {/* Grand Staff curly braces */}
      {braceGroups.map((bg, idx) => {
        const midY = (bg.topY + bg.bottomY) / 2
        const x = startX - 4
        return (
          <path
            key={`brace-${idx}`}
            className="grand-staff-brace"
            d={`M ${x} ${bg.topY} C ${x - 10} ${bg.topY + 10}, ${x - 2} ${midY - 8}, ${x - 11} ${midY} C ${x - 2} ${midY + 8}, ${x - 10} ${bg.bottomY - 10}, ${x} ${bg.bottomY}`}
            fill="none"
            stroke="#000000"
            strokeWidth={2.2}
          />
        )
      })}

      {/* Engraved system bracket when multiple voices (not solely a single grand staff) */}
      {voices.length > 1 && braceGroups.length === 0 && (
        <g className="system-bracket">
          <path
            d={`M ${bx - 2} ${bt - 2} L ${bx - 2} ${bb + 2}`}
            fill="none"
            stroke="#000000"
            strokeWidth={3}
          />
          <path
            d={`M ${bx - 3.5} ${bt - 1.5} Q ${bx + 2} ${bt - 2} ${bx + 7} ${bt - 7} Q ${bx + 1.5} ${bt + 2} ${bx - 3.5} ${bt + 2.5} Z`}
            fill="#000000"
          />
          <path
            d={`M ${bx - 3.5} ${bb + 1.5} Q ${bx + 2} ${bb + 2} ${bx + 7} ${bb + 7} Q ${bx + 1.5} ${bb - 2} ${bx - 3.5} ${bb - 2.5} Z`}
            fill="#000000"
          />
        </g>
      )}

      {/* Connecting left barline for multi-voice systems */}
      {voices.length > 1 && (
        <line
          className="bar-line"
          x1={startX}
          y1={firstStaffTop}
          x2={startX}
          y2={lastStaffBottom}
          strokeWidth={1.15}
        />
      )}

      {/* Voices */}
      {voices.map((voice, vIdx) => {
        const topY = voiceTopYs[vIdx]
        const systemStartClef = getEffectiveClef(snapshot, voice.id, measureIndices[0])
        const clefMeta = CLEF_META[systemStartClef]
        const clefY = topY + LINE_GAP * clefMeta.lineOffset
        const labelText = isVeryFirst
          ? voice.name
          : voice.shortName || getShortName(voice.name)

        return (
          <g key={voice.id} className="voice-staff">
            {showLabels &&
              labelText &&
              (() => {
                const lines = isVeryFirst
                  ? wrapVoiceName(labelText, maxCharsPerLine)
                  : [labelText]
                const lineHeight = 14
                const firstLineY =
                  topY +
                  STAFF_HEIGHT / 2 +
                  4 -
                  ((lines.length - 1) * lineHeight) / 2
                return (
                  <text
                    className="voice-label"
                    x={startX - labelGap}
                    y={firstLineY}
                    textAnchor="end"
                  >
                    {lines.map((line, lineIdx) => (
                      <tspan
                        key={lineIdx}
                        x={startX - labelGap}
                        dy={lineIdx === 0 ? 0 : lineHeight}
                      >
                        {line}
                      </tspan>
                    ))}
                  </text>
                )
              })()}

            {/* 5 staff lines */}
            {[0, 1, 2, 3, 4].map((line) => {
              const y = topY + line * LINE_GAP
              return (
                <line
                  key={line}
                  className="staff-line"
                  x1={startX}
                  y1={y}
                  x2={endX}
                  y2={y}
                />
              )
            })}

            {/* System-start Clef */}
            <text
              className="music-glyph static-glyph"
              x={startX + 7}
              y={clefY}
              fontSize={STAFF_HEIGHT}
            >
              {clefMeta.glyph}
            </text>

            {/* Measures */}
            {measureIndices.map((globalMeasureIdx, mIdx) => {
              const mStart = measureStarts[mIdx]
              const mW = measureWidths[mIdx]
              const xMap = measureXMaps[mIdx]
              const effClef = getEffectiveClef(snapshot, voice.id, globalMeasureIdx)
              const effKeySig = getEffectiveKeySignature(snapshot, globalMeasureIdx)
              const prevKeySig =
                globalMeasureIdx > 0
                  ? getEffectiveKeySignature(snapshot, globalMeasureIdx - 1)
                  : 0
              const effTimeSig = getEffectiveTimeSignature(snapshot, globalMeasureIdx)
              const mMeta = snapshot.measureMeta?.[globalMeasureIdx]
              const smMeta =
                snapshot.staffMeasureMeta?.[measureKey(voice.id, globalMeasureIdx)]

              let prefixCursor = mStart + 4
              const prefixElements: React.ReactElement[] = []

              // Mid-measure/mid-system clef change
              if (mIdx > 0 && smMeta?.clefChange) {
                const cMeta = CLEF_META[smMeta.clefChange]
                prefixElements.push(
                  <text
                    key={`clef-chg-${globalMeasureIdx}`}
                    className="music-glyph static-glyph"
                    x={prefixCursor}
                    y={topY + LINE_GAP * cMeta.lineOffset}
                    fontSize={STAFF_HEIGHT * 0.85}
                  >
                    {cMeta.glyph}
                  </text>,
                )
                prefixCursor += 22
              }

              // Key signature at system start OR on key change
              const showKeySig =
                mIdx === 0 || (mMeta?.keySignature !== undefined && effKeySig !== prevKeySig)
              if (showKeySig && effKeySig !== 0) {
                const ksPos = getKeySignatureGlyphPositions(effKeySig, effClef)
                if (ksPos) {
                  const accGlyph = ACCIDENTAL_META[ksPos.accidental].glyph
                  ksPos.steps.forEach((ksStep, kIdx) => {
                    prefixElements.push(
                      <text
                        key={`ks-${globalMeasureIdx}-${kIdx}`}
                        className="music-glyph static-glyph"
                        x={prefixCursor + kIdx * 8.5 + 4}
                        y={stepToY(ksStep, topY)}
                        fontSize={STAFF_HEIGHT}
                        textAnchor="middle"
                      >
                        {accGlyph}
                      </text>,
                    )
                  })
                  prefixCursor += ksPos.steps.length * 8.5 + 8
                }
              }

              // Time signature on measure 0 OR on time signature change
              if (globalMeasureIdx === 0 || mMeta?.timeSignature) {
                prefixElements.push(
                  renderTimeSignature(
                    effTimeSig,
                    prefixCursor + 10,
                    topY,
                    `ts-${globalMeasureIdx}`,
                  ),
                )
                prefixCursor += 24
              }

              const activeLayers = getActiveLayersInMeasure(
                measures,
                voice.id,
                globalMeasureIdx,
              )
              const hasMultipleLayers = activeLayers.length > 1
              const capacityBeats = getMeasureCapacityBeats(snapshot, globalMeasureIdx)

              // Check metric overflow/underfull warning on layer 1
              const layer1Events = measures[measureKey(voice.id, globalMeasureIdx, 1)] ?? []
              const layer1Beats = layer1Events.reduce((s, e) => s + getEventBeats(e), 0)
              const isOverfull = layer1Events.length > 0 && layer1Beats > capacityBeats + 0.01

              return (
                <g key={`m-${globalMeasureIdx}`}>
                  {prefixElements}

                  {isOverfull && (
                    <rect
                      className="measure-overfull-warning"
                      x={mStart + 1}
                      y={topY - 2}
                      width={mW - 2}
                      height={STAFF_HEIGHT + 4}
                      fill="rgba(220, 38, 38, 0.07)"
                      pointerEvents="none"
                    />
                  )}

                  {activeLayers.length === 0 ? (
                    <text
                      className="music-glyph static-glyph measure-rest"
                      x={xMap.mLeft + xMap.mW * 0.5}
                      y={topY + LINE_GAP}
                      fontSize={STAFF_HEIGHT}
                      textAnchor="middle"
                    >
                      {SMUFL.restWhole}
                    </text>
                  ) : (
                    activeLayers.map((layer) => {
                      const key = measureKey(voice.id, globalMeasureIdx, layer)
                      const events = measures[key] ?? []
                      const beatOffsets = computeEventBeatOffsets(events)
                      const xs = beatOffsets.map((b) => xMap.beatToX(b))
                      const selectedSet = selectedIdsByKey.get(key) ?? new Set<string>()
                      const { beamOverrides, beamGroups, tupletGroups } =
                        computeMeasureGroups(events, xs, topY, selectedSet, {
                          timeSignature: effTimeSig,
                          layer,
                          hasMultipleLayers,
                        })

                      // Store coordinates for ties/slurs
                      events.forEach((ev, eIdx) => {
                        const noteYs = new Map<number, number>()
                        if (ev.kind === 'note') {
                          for (const n of getEventNotes(ev)) {
                            noteYs.set(n.step, stepToY(n.step, topY))
                          }
                        }
                        eventCoords.set(ev.id, {
                          x: xs[eIdx],
                          topY,
                          noteYs,
                          event: ev,
                        })
                      })

                      return (
                        <g key={`layer-${layer}`}>
                          {events.map((event, eIdx) => {
                            const isSelected = selectedSet.has(event.id)
                            const nextEv = events[eIdx + 1]
                            return (
                              <React.Fragment key={event.id}>
                                <EventGlyph
                                  event={event}
                                  x={xs[eIdx]}
                                  topY={topY}
                                  isSelected={isSelected}
                                  layer={layer}
                                  hasMultipleLayers={hasMultipleLayers}
                                  isPercussion={Boolean(voice.isPercussion || effClef === 'percussion')}
                                  beamOverride={beamOverrides[eIdx]}
                                  onSelect={(e) => {
                                    e.stopPropagation()
                                    onSelectEvent(
                                      {
                                        key,
                                        eventId: event.id,
                                        voiceId: voice.id,
                                        measureIndex: globalMeasureIdx,
                                        layer,
                                      },
                                      voice,
                                      event,
                                      e,
                                    )
                                  }}
                                />

                                {/* Ties from this event to next event (or to barline if last in measure) */}
                                {event.kind === 'note' &&
                                  getEventNotes(event)
                                    .filter((n) => n.tieStart)
                                    .map((n) => {
                                      const x1 = xs[eIdx] + 7
                                      const x2 = nextEv
                                        ? xs[eIdx + 1] - 7
                                        : mStart + mW - 2
                                      const ny = stepToY(n.step, topY)
                                      const curveDir = n.step >= 0 ? -1 : 1
                                      const cy = ny + curveDir * 10
                                      const midX = (x1 + x2) / 2
                                      return (
                                        <path
                                          key={`tie-${n.id}`}
                                          className="tie-curve"
                                          d={`M ${x1} ${ny + curveDir * 3} Q ${midX} ${cy} ${x2} ${ny + curveDir * 3}`}
                                          fill="none"
                                          stroke="#000000"
                                          strokeWidth={1.5}
                                        />
                                      )
                                    })}

                                {/* Glissando wavy line to next event */}
                                {event.kind === 'note' &&
                                  event.glissandoToNext &&
                                  nextEv &&
                                  nextEv.kind === 'note' && (
                                    <line
                                      x1={xs[eIdx] + 9}
                                      y1={stepToY(event.step, topY)}
                                      x2={xs[eIdx + 1] - 9}
                                      y2={stepToY(nextEv.step, topY)}
                                      stroke="#000000"
                                      strokeWidth={1.3}
                                      strokeDasharray="3 2"
                                    />
                                  )}
                              </React.Fragment>
                            )
                          })}

                          {/* Beams */}
                          {beamGroups.map((bg, bgIdx) => {
                            const dir = bg.stemUp ? 1 : -1
                            const maxLevel = Math.max(...bg.beamCounts)
                            const levels = Array.from({ length: maxLevel }, (_, l) => l + 1)
                            const total = bg.indices.length
                            const firstX = bg.stemXs[0]
                            const lastX = bg.stemXs[total - 1]
                            const slope =
                              (bg.tipYs[total - 1] - bg.tipYs[0]) /
                              Math.max(1, lastX - firstX)

                            return (
                              <g
                                key={`beam-${bgIdx}`}
                                className={`beam-group${bg.allSelected ? ' is-selected' : ''}${layer > 1 ? ` is-layer-${layer}` : ''}`}
                              >
                                {levels.map((level) => {
                                  const offset = (level - 1) * BEAM_GAP * dir
                                  if (level === 1) {
                                    const y0 = bg.tipYs[0] + offset
                                    const y1 = bg.tipYs[total - 1] + offset
                                    const pts = `${firstX},${y0} ${lastX},${y1} ${lastX},${y1 + BEAM_THICKNESS * dir} ${firstX},${y0 + BEAM_THICKNESS * dir}`
                                    return <polygon key={level} points={pts} />
                                  }

                                  const segs: React.ReactElement[] = []
                                  for (let k = 0; k < total; k++) {
                                    const hasCurr = bg.beamCounts[k] >= level
                                    if (!hasCurr) continue
                                    const hasNext =
                                      k + 1 < total && bg.beamCounts[k + 1] >= level
                                    const hasPrev =
                                      k - 1 >= 0 && bg.beamCounts[k - 1] >= level

                                    if (hasNext) {
                                      const xA = bg.stemXs[k]
                                      const xB = bg.stemXs[k + 1]
                                      const yA = bg.tipYs[k] + offset
                                      const yB = bg.tipYs[k + 1] + offset
                                      const pts = `${xA},${yA} ${xB},${yB} ${xB},${yB + BEAM_THICKNESS * dir} ${xA},${yA + BEAM_THICKNESS * dir}`
                                      segs.push(<polygon key={`${level}-${k}`} points={pts} />)
                                    } else if (!hasPrev) {
                                      const hookRight = k === 0
                                      const xA = bg.stemXs[k]
                                      const xB = xA + (hookRight ? 8.5 : -8.5)
                                      const yA = bg.tipYs[k] + offset
                                      const yB = yA + slope * (xB - xA)
                                      const pts = `${xA},${yA} ${xB},${yB} ${xB},${yB + BEAM_THICKNESS * dir} ${xA},${yA + BEAM_THICKNESS * dir}`
                                      segs.push(
                                        <polygon key={`${level}-hook-${k}`} points={pts} />,
                                      )
                                    }
                                  }
                                  return segs
                                })}
                              </g>
                            )
                          })}

                          {/* Generic Tuplet brackets & numerals */}
                          {tupletGroups.map((tg, tgIdx) => {
                            const midX = (tg.x1 + tg.x2) / 2
                            const label = String(tg.actual)
                            if (tg.isFullyBeamed) {
                              return (
                                <text
                                  key={`tup-${tgIdx}`}
                                  className="tuplet-number"
                                  x={midX}
                                  y={tg.y}
                                  textAnchor="middle"
                                >
                                  {label}
                                </text>
                              )
                            }
                            const hook = tg.above ? 5 : -5
                            const gap = 8
                            return (
                              <g key={`tup-${tgIdx}`} className="tuplet-group">
                                <path
                                  className="tuplet-bracket"
                                  d={`M ${tg.x1} ${tg.y + hook} L ${tg.x1} ${tg.y} L ${midX - gap} ${tg.y} M ${midX + gap} ${tg.y} L ${tg.x2} ${tg.y} L ${tg.x2} ${tg.y + hook}`}
                                />
                                <text
                                  className="tuplet-number"
                                  x={midX}
                                  y={tg.y + 4}
                                  textAnchor="middle"
                                >
                                  {label}
                                </text>
                              </g>
                            )
                          })}
                        </g>
                      )
                    })
                  )}

                  {/* Dynamics below staff */}
                  {smMeta?.dynamics?.map((dyn, dIdx) => (
                    <text
                      key={`dyn-${dIdx}`}
                      className="music-glyph static-glyph dynamic-mark"
                      x={xMap.beatToX(dyn.beatOffset)}
                      y={topY + STAFF_HEIGHT + 16}
                      fontSize={STAFF_HEIGHT * 0.78}
                      textAnchor="middle"
                    >
                      {DYNAMIC_META[dyn.value]?.glyph ?? dyn.value}
                    </text>
                  ))}

                  {/* Expression text (pizz., arco, dolce...) */}
                  {smMeta?.expressionTexts?.map((et, eIdx) => (
                    <text
                      key={`exp-${eIdx}`}
                      className="expression-text"
                      x={xMap.beatToX(et.beatOffset)}
                      y={topY - 8}
                      fontSize={10}
                      fontStyle="italic"
                    >
                      {et.text}
                    </text>
                  ))}
                </g>
              )
            })}

          </g>
        )
      })}

      {/* Spanners: Slurs, Hairpins, Ottavas, Pedals */}
      {snapshot.spanners?.slurs.map((slur) => {
        const startC = eventCoords.get(slur.startEventId)
        const endC = eventCoords.get(slur.endEventId)
        if (!startC && !endC) return null
        const above = slur.placement !== 'below'
        const x1 = startC ? startC.x : contentStart
        const x2 = endC ? endC.x : effectiveEnd
        const baseY = (startC ?? endC)!.topY + (above ? -6 : STAFF_HEIGHT + 10)
        const ctrlY = baseY + (above ? -14 : 14)
        return (
          <path
            key={slur.id}
            className="slur-curve"
            d={`M ${x1} ${baseY} C ${x1 + (x2 - x1) * 0.28} ${ctrlY}, ${x1 + (x2 - x1) * 0.72} ${ctrlY}, ${x2} ${baseY}`}
            fill="none"
            stroke="#000000"
            strokeWidth={1.6}
          />
        )
      })}

      {snapshot.spanners?.hairpins.map((hp) => {
        const vIdx = voices.findIndex((v) => v.id === hp.voiceId)
        if (vIdx === -1) return null
        const sysFirst = measureIndices[0]
        const sysLast = measureIndices[measureIndices.length - 1]
        if (hp.endMeasure < sysFirst || hp.startMeasure > sysLast) return null
        const startLocal = Math.max(0, hp.startMeasure - sysFirst)
        const endLocal = Math.min(MEASURE_COUNT - 1, hp.endMeasure - sysFirst)
        const x1 =
          hp.startMeasure >= sysFirst
            ? measureXMaps[startLocal].beatToX(hp.startBeat)
            : contentStart
        const x2 =
          hp.endMeasure <= sysLast
            ? measureXMaps[endLocal].beatToX(hp.endBeat)
            : effectiveEnd
        const y = voiceTopYs[vIdx] + STAFF_HEIGHT + 16
        const d =
          hp.kind === 'crescendo'
            ? `M ${x2} ${y - 4.5} L ${x1} ${y} L ${x2} ${y + 4.5}`
            : `M ${x1} ${y - 4.5} L ${x2} ${y} L ${x1} ${y + 4.5}`
        return (
          <path
            key={hp.id}
            className="hairpin-wedge"
            d={d}
            fill="none"
            stroke="#000000"
            strokeWidth={1.15}
          />
        )
      })}

      {snapshot.spanners?.ottavas.map((ot) => {
        const vIdx = voices.findIndex((v) => v.id === ot.voiceId)
        if (vIdx === -1) return null
        const sysFirst = measureIndices[0]
        const sysLast = measureIndices[measureIndices.length - 1]
        if (ot.endMeasure < sysFirst || ot.startMeasure > sysLast) return null
        const startLocal = Math.max(0, ot.startMeasure - sysFirst)
        const endLocal = Math.min(MEASURE_COUNT - 1, ot.endMeasure - sysFirst)
        const x1 =
          ot.startMeasure >= sysFirst
            ? measureXMaps[startLocal].beatToX(ot.startBeat)
            : contentStart
        const x2 =
          ot.endMeasure <= sysLast
            ? measureXMaps[endLocal].beatToX(ot.endBeat) + 12
            : effectiveEnd
        const above = ot.kind === '8va' || ot.kind === '15ma'
        const y = above ? voiceTopYs[vIdx] - 16 : voiceTopYs[vIdx] + STAFF_HEIGHT + 22
        return (
          <g key={ot.id} className="ottava-span">
            <text x={x1} y={y + 3} fontSize={10} fontStyle="italic" fontWeight={600}>
              {ot.kind}
            </text>
            <line
              x1={x1 + 20}
              y1={y}
              x2={x2}
              y2={y}
              stroke="#000000"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            <line
              x1={x2}
              y1={y}
              x2={x2}
              y2={y + (above ? 5 : -5)}
              stroke="#000000"
              strokeWidth={1}
            />
          </g>
        )
      })}

      {snapshot.spanners?.pedals.map((ped) => {
        const vIdx = voices.findIndex((v) => v.id === ped.voiceId)
        if (vIdx === -1) return null
        const sysFirst = measureIndices[0]
        const sysLast = measureIndices[measureIndices.length - 1]
        if (ped.endMeasure < sysFirst || ped.startMeasure > sysLast) return null
        const startLocal = Math.max(0, ped.startMeasure - sysFirst)
        const endLocal = Math.min(MEASURE_COUNT - 1, ped.endMeasure - sysFirst)
        const x1 =
          ped.startMeasure >= sysFirst
            ? measureXMaps[startLocal].beatToX(ped.startBeat)
            : contentStart
        const x2 =
          ped.endMeasure <= sysLast
            ? measureXMaps[endLocal].beatToX(ped.endBeat)
            : effectiveEnd
        const y = voiceTopYs[vIdx] + STAFF_HEIGHT + 24
        return (
          <g key={ped.id} className="pedal-span">
            <text
              className="music-glyph static-glyph"
              x={x1}
              y={y}
              fontSize={STAFF_HEIGHT * 0.72}
            >
              {SMUFL.keyboardPedalPed}
            </text>
            <text
              className="music-glyph static-glyph"
              x={x2}
              y={y}
              fontSize={STAFF_HEIGHT * 0.72}
              textAnchor="middle"
            >
              {SMUFL.keyboardPedalUp}
            </text>
          </g>
        )
      })}

      {/* Active playback measure highlight */}
      {playingMeasureIndex !== null &&
        playingMeasureIndex >= measureIndices[0] &&
        playingMeasureIndex <= measureIndices[MEASURE_COUNT - 1] && (
          <rect
            className="playback-measure-highlight"
            x={measureStarts[playingMeasureIndex - measureIndices[0]]}
            y={firstStaffTop - 10}
            width={measureWidths[playingMeasureIndex - measureIndices[0]]}
            height={lastStaffBottom - firstStaffTop + 20}
            rx={4}
          />
        )}

      {/* Measure barlines (single, double, final, repeatStart, repeatEnd, repeatBoth) */}
      {measureIndices.map((globalM, mIdx) => {
        const meta = snapshot.measureMeta?.[globalM]
        const isFinalMeasure = isVeryLast && mIdx === MEASURE_COUNT - 1
        const rightType = meta?.barlineRight ?? (isFinalMeasure ? 'final' : 'single')
        const leftType = meta?.barlineLeft
        const xRight = measureStarts[mIdx] + measureWidths[mIdx]
        const xLeft = measureStarts[mIdx]

        const renderRepeatDots = (dotX: number, keyPrefix: string) =>
          voiceTopYs.map((vTop, vi) => (
            <g key={`${keyPrefix}-${vi}`}>
              <circle cx={dotX} cy={vTop + LINE_GAP * 1.5} r={1.8} fill="#000000" />
              <circle cx={dotX} cy={vTop + LINE_GAP * 2.5} r={1.8} fill="#000000" />
            </g>
          ))

        return (
          <g key={`bar-${globalM}`}>
            {leftType === 'repeatStart' && (
              <g className="repeat-barline">
                <line className="bar-line" x1={xLeft + 1.8} y1={firstStaffTop} x2={xLeft + 1.8} y2={lastStaffBottom} strokeWidth={3.2} />
                <line className="bar-line" x1={xLeft + 6} y1={firstStaffTop} x2={xLeft + 6} y2={lastStaffBottom} strokeWidth={1.1} />
                {renderRepeatDots(xLeft + 10.5, `rd-l-${globalM}`)}
              </g>
            )}

            {rightType === 'final' ? (
              <g className="final-barline">
                <line className="bar-line" x1={endX - 6.5} y1={firstStaffTop} x2={endX - 6.5} y2={lastStaffBottom} strokeWidth={1.1} />
                <line className="bar-line" x1={endX - 1.7} y1={firstStaffTop} x2={endX - 1.7} y2={lastStaffBottom} strokeWidth={3.6} />
              </g>
            ) : rightType === 'double' ? (
              <g className="double-barline">
                <line className="bar-line" x1={xRight - 4.5} y1={firstStaffTop} x2={xRight - 4.5} y2={lastStaffBottom} strokeWidth={1.1} />
                <line className="bar-line" x1={xRight} y1={firstStaffTop} x2={xRight} y2={lastStaffBottom} strokeWidth={1.1} />
              </g>
            ) : rightType === 'repeatEnd' ? (
              <g className="repeat-barline">
                {renderRepeatDots(xRight - 10.5, `rd-r-${globalM}`)}
                <line className="bar-line" x1={xRight - 6} y1={firstStaffTop} x2={xRight - 6} y2={lastStaffBottom} strokeWidth={1.1} />
                <line className="bar-line" x1={xRight - 1.8} y1={firstStaffTop} x2={xRight - 1.8} y2={lastStaffBottom} strokeWidth={3.2} />
              </g>
            ) : rightType === 'repeatBoth' ? (
              <g className="repeat-barline">
                {renderRepeatDots(xRight - 10, `rd-bl-${globalM}`)}
                <line className="bar-line" x1={xRight - 5.5} y1={firstStaffTop} x2={xRight - 5.5} y2={lastStaffBottom} strokeWidth={1.1} />
                <line className="bar-line" x1={xRight} y1={firstStaffTop} x2={xRight} y2={lastStaffBottom} strokeWidth={3.2} />
                <line className="bar-line" x1={xRight + 5.5} y1={firstStaffTop} x2={xRight + 5.5} y2={lastStaffBottom} strokeWidth={1.1} />
                {renderRepeatDots(xRight + 10, `rd-br-${globalM}`)}
              </g>
            ) : (
              <line
                className="bar-line"
                x1={xRight}
                y1={firstStaffTop}
                x2={xRight}
                y2={lastStaffBottom}
                strokeWidth={1.1}
              />
            )}
          </g>
        )
      })}
      </>
    )
  }, [
    bb,
    braceGroups,
    bt,
    bx,
    contentStart,
    effectiveEnd,
    endX,
    firstMeasureNumber,
    firstStaffTop,
    isVeryFirst,
    isVeryLast,
    labelGap,
    lastStaffBottom,
    maxCharsPerLine,
    measureIndices,
    measureStarts,
    measureWidths,
    measureXMaps,
    measures,
    onSelectEvent,
    onTempoChange,
    playingMeasureIndex,
    selectedEvents,
    showLabels,
    snapshot,
    startX,
    tempo,
    voiceTopYs,
    voices,
  ])

  const ghostVoiceIdx =
    noteInputMode && ghost ? voices.findIndex((v) => v.id === ghost.voiceId) : -1

  return (
    <svg
      ref={svgRef}
      className={`staff-system${noteInputMode ? ' is-note-mode' : ''}`}
      viewBox={`0 0 ${SVG_WIDTH} ${totalHeight}`}
      role="img"
      aria-label={`Sistema ${systemIndex + 1}`}
      onPointerMove={handleSvgPointerMove}
      onPointerLeave={handleSvgPointerLeave}
      onClick={handleSvgClick}
    >
      {engravedContent}

      {/* Ghost preview note rendered outside memoized notation tree */}
      {ghost && ghostVoiceIdx !== -1 && (
        <EventGlyph
          event={
            inputRest
              ? {
                  id: 'ghost',
                  kind: 'rest',
                  duration: activeDuration,
                  dots: inputDots,
                  tuplet: inputTuplet ?? undefined,
                }
              : {
                  id: 'ghost',
                  kind: 'note',
                  step: ghost.step,
                  duration: activeDuration,
                  accidental: activeAccidental,
                  dots: inputDots,
                  tuplet: inputTuplet ?? undefined,
                }
          }
          x={ghost.x}
          topY={voiceTopYs[ghostVoiceIdx]}
          layer={activeLayer}
          isGhost
        />
      )}

      {/* Imperative 60fps vertical playhead line (0 React re-renders during playback) */}
      <line
        ref={playheadLineRef}
        className="playback-playhead"
        x1={0}
        y1={firstStaffTop - 12}
        x2={0}
        y2={lastStaffBottom + 12}
        stroke="#2563eb"
        strokeWidth={2}
        pointerEvents="none"
        style={{ display: 'none' }}
      />
    </svg>
  )
}

export const StaffSystem = memo(StaffSystemImpl, areStaffSystemPropsEqual)
