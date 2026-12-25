import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AiDrawer } from './AiDrawer'
import {
  cloneScoreSnapshot,
  type ScoreController,
  type ScoreSnapshot,
} from './aiTools'
import { MixerPanel } from './MixerPanel'
import { MusicPalettes } from './MusicPalettes'
import {
  StaffSystem,
  computeLeftMargin,
  type PlayheadState,
  type SelectedEventRef,
} from './StaffSystem'
import {
  playMidiPreview,
  playNote,
  playPreviewSequence,
  playScoreSnapshot,
  preloadAudioEngine,
  renderScoreToAudioBuffer,
  stopScorePlayback,
} from '../music/audioEngine'
import { exportToMidiBytes, importFromMidiBytes } from '../music/io/midiFile'
import { exportToMusicXml, importFromMusicXml } from '../music/io/musicXml'
import {
  deserializeScoreJson,
  downloadBlob,
  loadAutosave,
  saveAutosave,
  serializeScoreJson,
} from '../music/io/nativeJson'
import { encodeAudioBufferToWav } from '../music/io/wavExport'
import {
  WebMidiManager,
  midiToStaffPitch,
  type MidiDeviceInfo,
} from '../music/midiInput'
import {
  autoFillMeasureWithRests,
  getEffectiveClef,
  getEffectiveKeySignature,
  getEffectiveTimeSignature,
  getMeasureCapacityBeats,
  respellEnharmonic,
  splitNoteAcrossBarline,
  transposePitchChromatic,
} from '../music/theory'
import {
  ACCIDENTAL_META,
  CLEF_META,
  CLEF_ORDER,
  DURATION_META,
  DURATION_ORDER,
  MAX_STEP,
  MIN_STEP,
  SMUFL,
  emptySpanners,
  getEventBeats,
  getEventNotes,
  measureKey,
  migrateScoreSnapshot,
  normalizeNoteEvent,
  systemsPerPage,
  type Accidental,
  type ArticulationType,
  type BarlineType,
  type ClefType,
  type DotsCount,
  type Duration,
  type DynamicType,
  type KeySignature,
  type LayerIndex,
  type NavigationMarkType,
  type NoteScoreEvent,
  type OrnamentType,
  type PitchNote,
  type ScoreEvent,
  type TimeSignature,
  type TupletInfo,
  type Voice,
} from '../music/types'
import './ScoreSheet.css'

const PAGE_W_PX = 820
const PAGE_H_PX = 1160 // A4 portrait ratio (210:297)

const PALETTE_GLYPH: Record<Duration, string> = {
  sixtyFourth: SMUFL.note64thUp,
  thirtySecond: SMUFL.note32ndUp,
  sixteenth: SMUFL.note16thUp,
  eighth: SMUFL.note8thUp,
  quarter: SMUFL.noteQuarterUp,
  half: SMUFL.noteHalfUp,
  whole: SMUFL.noteWhole,
  breve: SMUFL.noteDoubleWhole,
}

const ACCIDENTAL_BUTTONS: Accidental[] = ['doubleFlat', 'flat', 'natural', 'sharp', 'doubleSharp']

const LETTER_TO_DEGREE: Record<string, number> = {
  c: 0,
  d: 1,
  e: 2,
  f: 3,
  g: 4,
  a: 5,
  b: 6,
}

const INITIAL_SCORE: ScoreSnapshot = migrateScoreSnapshot({
  title: 'Senza titolo',
  subtitle: '',
  composer: 'Compositore',
  tempo: '120',
  keySignature: 0,
  timeSignature: { numerator: 4, denominator: 4 },
  voices: [{ id: 'voice-1', name: 'Voce 1', clef: 'treble', instrumentProgram: 0 }],
  pageCount: 1,
  measures: {},
})

export function ScoreSheet() {
  const [committedScore, setCommittedScore] = useState<ScoreSnapshot>(
    () => loadAutosave() ?? INITIAL_SCORE,
  )
  const [undoStack, setUndoStack] = useState<ScoreSnapshot[]>([])
  const [redoStack, setRedoStack] = useState<ScoreSnapshot[]>([])
  const [aiDraft, setAiDraft] = useState<ScoreSnapshot | null>(null)
  const [viewingOriginal, setViewingOriginal] = useState(false)

  const committedRef = useRef<ScoreSnapshot>(committedScore)
  const draftRef = useRef<ScoreSnapshot | null>(aiDraft)
  useEffect(() => {
    committedRef.current = committedScore
    draftRef.current = aiDraft
  }, [committedScore, aiDraft])

  // Preload offline TimGM6mb.sf2 SoundFont on mount
  useEffect(() => {
    void preloadAudioEngine()
  }, [])

  // Debounced autosave to localStorage
  useEffect(() => {
    const t = window.setTimeout(() => saveAutosave(committedScore), 600)
    return () => window.clearTimeout(t)
  }, [committedScore])

  const activeScore = aiDraft && !viewingOriginal ? aiDraft : committedScore
  const { title, subtitle, composer, tempo, voices, pageCount } = activeScore

  const updateActiveScore = useCallback(
    (updater: (prev: ScoreSnapshot) => ScoreSnapshot, recordHistory = true) => {
      if (draftRef.current && !viewingOriginal) {
        setAiDraft((prev) => {
          const base = prev ?? committedRef.current
          const next = updater(base)
          draftRef.current = next
          return next
        })
      } else {
        setCommittedScore((prev) => {
          const next = updater(prev)
          if (recordHistory) {
            setUndoStack((s) => [...s.slice(-79), cloneScoreSnapshot(prev)])
            setRedoStack([])
          }
          committedRef.current = next
          return next
        })
      }
    },
    [viewingOriginal],
  )

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev
      const restored = prev[prev.length - 1]
      setRedoStack((r) => [...r.slice(-79), cloneScoreSnapshot(committedRef.current)])
      committedRef.current = restored
      setCommittedScore(restored)
      return prev.slice(0, -1)
    })
  }, [])

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev
      const restored = prev[prev.length - 1]
      setUndoStack((u) => [...u.slice(-79), cloneScoreSnapshot(committedRef.current)])
      committedRef.current = restored
      setCommittedScore(restored)
      return prev.slice(0, -1)
    })
  }, [])

  const setTitle = useCallback(
    (value: string) => updateActiveScore((prev) => ({ ...prev, title: value }), false),
    [updateActiveScore],
  )
  const setSubtitle = useCallback(
    (value: string) => updateActiveScore((prev) => ({ ...prev, subtitle: value }), false),
    [updateActiveScore],
  )
  const setComposer = useCallback(
    (value: string) => updateActiveScore((prev) => ({ ...prev, composer: value }), false),
    [updateActiveScore],
  )
  const setTempo = useCallback(
    (value: string) => updateActiveScore((prev) => ({ ...prev, tempo: value }), false),
    [updateActiveScore],
  )

  // Playback & Mixer state
  const [isPlaying, setIsPlaying] = useState(false)
  const [playingMeasureIndex, setPlayingMeasureIndex] = useState<number | null>(null)
  const [playhead, setPlayhead] = useState<PlayheadState | null>(null)
  const [metronome, setMetronome] = useState(false)
  const [countIn, setCountIn] = useState(false)
  const [loop, setLoop] = useState(false)
  const [mixerOpen, setMixerOpen] = useState(false)
  const [fileMenuOpen, setFileMenuOpen] = useState(false)
  const [exportingWav, setExportingWav] = useState(false)

  // Web MIDI state
  const midiMgrRef = useRef<WebMidiManager | null>(null)
  const [midiConnected, setMidiConnected] = useState(false)
  const [midiDevices, setMidiDevices] = useState<MidiDeviceInfo[]>([])

  // Note input & selection state
  const [noteInputMode, setNoteInputMode] = useState(false)
  const [activeLayer, setActiveLayer] = useState<LayerIndex>(1)
  const [activeDuration, setActiveDuration] = useState<Duration>('quarter')
  const [inputRest, setInputRest] = useState(false)
  const [inputDots, setInputDots] = useState<DotsCount>(0)
  const [inputTuplet, setInputTuplet] = useState<TupletInfo | null>(null)
  const [activeAccidental, setActiveAccidental] = useState<Accidental | null>(null)
  const [selectedEvents, setSelectedEvents] = useState<SelectedEventRef[]>([])
  const [clipboard, setClipboard] = useState<ScoreEvent[]>([])
  const [aiOpen, setAiOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const fileImportRef = useRef<HTMLInputElement | null>(null)

  const primarySelection = selectedEvents[selectedEvents.length - 1] ?? null
  const activeMeasureIdx = primarySelection?.measureIndex ?? 0
  const activeVoiceId = primarySelection?.voiceId ?? voices[0]?.id ?? 'voice-1'

  useEffect(() => {
    return () => {
      stopScorePlayback()
      midiMgrRef.current?.disconnect()
    }
  }, [])

  // Viewport pan & zoom
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  } | null>(null)
  const [isPanning, setIsPanning] = useState(false)

  const getCenteredView = useCallback((isSidebarVisible = true) => {
    const headerH = 90
    const sideW = isSidebarVisible && window.innerWidth > 900 ? 248 : 0
    const viewW = Math.max(320, window.innerWidth - sideW)
    const viewH = Math.max(320, window.innerHeight - headerH)
    const padX = 56
    const padY = 36
    const fitZoom = Math.min((viewW - padX * 2) / PAGE_W_PX, (viewH - padY * 2) / PAGE_H_PX)
    const initialZoom = Math.max(0.35, Math.min(0.95, fitZoom))
    const x = (viewW - PAGE_W_PX * initialZoom) / 2
    const y = Math.max(24, (viewH - PAGE_H_PX * initialZoom) / 2)
    return { x, y, zoom: initialZoom }
  }, [])

  const [camera, setCamera] = useState(() => getCenteredView(true))

  const handleDeleteSelected = useCallback(() => {
    if (selectedEvents.length === 0) return
    const idsByKey = new Map<string, Set<string>>()
    for (const sel of selectedEvents) {
      let set = idsByKey.get(sel.key)
      if (!set) {
        set = new Set()
        idsByKey.set(sel.key, set)
      }
      set.add(sel.eventId)
    }
    updateActiveScore((prev) => {
      const nextMeasures = { ...prev.measures }
      for (const [k, ids] of idsByKey.entries()) {
        const list = nextMeasures[k]
        if (list) nextMeasures[k] = list.filter((e) => !ids.has(e.id))
      }
      return { ...prev, measures: nextMeasures }
    })
    setSelectedEvents([])
  }, [selectedEvents, updateActiveScore])

  const handleInsertEvent = useCallback(
    (voice: Voice, measureIndex: number, step: number, shiftChord = false) => {
      const key = measureKey(voice.id, measureIndex, activeLayer)

      // Shift+click adds pitch to the currently selected note (chord building)
      if (
        shiftChord &&
        primarySelection &&
        primarySelection.key === key &&
        !inputRest
      ) {
        updateActiveScore((prev) => {
          const list = prev.measures[key] ?? []
          const nextList = list.map((ev) => {
            if (ev.id !== primarySelection.eventId || ev.kind !== 'note') return ev
            const existing = getEventNotes(ev)
            if (existing.some((n) => n.step === step)) return ev
            const newNote: PitchNote = {
              id: `${ev.id}-n${existing.length}-${Math.random().toString(36).slice(2, 5)}`,
              step,
              accidental: activeAccidental,
            }
            return normalizeNoteEvent({ ...ev, notes: [...existing, newNote] })
          })
          return { ...prev, measures: { ...prev.measures, [key]: nextList } }
        })
        playNote(
          step,
          getEffectiveClef(activeScore, voice.id, measureIndex),
          activeDuration,
          activeAccidental,
          Number(tempo) || 120,
          inputDots,
          inputTuplet ?? false,
          {
            keySignature: getEffectiveKeySignature(activeScore, measureIndex),
            program: voice.instrumentProgram,
            transposeSemitones: voice.transposeSemitones,
            isPercussion: voice.isPercussion,
          },
        )
        return
      }

      const id = `ev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const newEvent: ScoreEvent = inputRest
        ? { id, kind: 'rest', duration: activeDuration, dots: inputDots, tuplet: inputTuplet ?? undefined }
        : normalizeNoteEvent({
            id,
            kind: 'note',
            step,
            accidental: activeAccidental,
            notes: [{ id: `${id}-n0`, step, accidental: activeAccidental }],
            duration: activeDuration,
            dots: inputDots,
            tuplet: inputTuplet ?? undefined,
          })

      updateActiveScore((prev) => {
        const currentList = prev.measures[key] ?? []
        const capacity = getMeasureCapacityBeats(prev, measureIndex)
        const used = currentList.reduce((s, e) => s + getEventBeats(e), 0)
        const remaining = capacity - used

        // Auto-split across barline with tie if a note overflows remaining beats in this measure
        if (newEvent.kind === 'note' && remaining > 0.05 && getEventBeats(newEvent) > remaining + 0.01) {
          const [part1, part2] = splitNoteAcrossBarline(newEvent, remaining)
          const nextKey = measureKey(voice.id, measureIndex + 1, activeLayer)
          const nextMeasures = {
            ...prev.measures,
            [key]: [...currentList, part1],
          }
          if (part2) {
            nextMeasures[nextKey] = [part2, ...(prev.measures[nextKey] ?? [])]
          }
          return { ...prev, measures: nextMeasures }
        }

        return {
          ...prev,
          measures: { ...prev.measures, [key]: [...currentList, newEvent] },
        }
      })

      setSelectedEvents([
        { key, eventId: id, voiceId: voice.id, measureIndex, layer: activeLayer },
      ])

      if (newEvent.kind === 'note') {
        playNote(
          newEvent.step,
          getEffectiveClef(activeScore, voice.id, measureIndex),
          newEvent.duration,
          newEvent.accidental,
          Number(tempo) || 120,
          newEvent.dots ?? 0,
          newEvent.tuplet ?? false,
          {
            keySignature: getEffectiveKeySignature(activeScore, measureIndex),
            program: voice.instrumentProgram,
            transposeSemitones: voice.transposeSemitones,
            isPercussion: voice.isPercussion,
          },
        )
      }
    },
    [
      activeAccidental,
      activeDuration,
      activeLayer,
      activeScore,
      inputDots,
      inputRest,
      inputTuplet,
      primarySelection,
      tempo,
      updateActiveScore,
    ],
  )

  const handleSelectEvent = useCallback(
    (ref: SelectedEventRef, voice: Voice, event: ScoreEvent, e: React.MouseEvent) => {
      if (e.ctrlKey || e.metaKey) {
        setSelectedEvents((prev) => {
          const exists = prev.some((s) => s.eventId === ref.eventId && s.key === ref.key)
          return exists
            ? prev.filter((s) => !(s.eventId === ref.eventId && s.key === ref.key))
            : [...prev, ref]
        })
      } else if (e.shiftKey && primarySelection && primarySelection.key === ref.key) {
        const list = activeScore.measures[ref.key] ?? []
        const i1 = list.findIndex((ev) => ev.id === primarySelection.eventId)
        const i2 = list.findIndex((ev) => ev.id === ref.eventId)
        if (i1 !== -1 && i2 !== -1) {
          const lo = Math.min(i1, i2)
          const hi = Math.max(i1, i2)
          const range: SelectedEventRef[] = list.slice(lo, hi + 1).map((ev) => ({
            ...ref,
            eventId: ev.id,
          }))
          setSelectedEvents(range)
        } else {
          setSelectedEvents([ref])
        }
      } else {
        setSelectedEvents([ref])
      }

      if (event.kind === 'note') {
        const clef = getEffectiveClef(activeScore, voice.id, ref.measureIndex)
        const ks = getEffectiveKeySignature(activeScore, ref.measureIndex)
        for (const pn of getEventNotes(event)) {
          playNote(
            pn.step,
            clef,
            event.duration,
            pn.accidental,
            Number(tempo) || 120,
            event.dots ?? 0,
            event.tuplet ?? false,
            {
              keySignature: ks,
              program: voice.instrumentProgram,
              transposeSemitones: voice.transposeSemitones,
              isPercussion: voice.isPercussion,
            },
          )
        }
      }
    },
    [activeScore, primarySelection, tempo],
  )

  // Mutation helpers for palettes & shortcuts
  const mutateSelectedNotes = useCallback(
    (fn: (ev: NoteScoreEvent) => NoteScoreEvent) => {
      if (selectedEvents.length === 0) return
      const idSet = new Set(selectedEvents.map((s) => s.eventId))
      const keys = new Set(selectedEvents.map((s) => s.key))
      updateActiveScore((prev) => {
        const nextMeasures = { ...prev.measures }
        for (const k of keys) {
          const list = nextMeasures[k]
          if (!list) continue
          nextMeasures[k] = list.map((ev) =>
            ev.kind === 'note' && idSet.has(ev.id) ? normalizeNoteEvent(fn(ev)) : ev,
          )
        }
        return { ...prev, measures: nextMeasures }
      })
    },
    [selectedEvents, updateActiveScore],
  )

  const handleToggleTie = useCallback(() => {
    mutateSelectedNotes((ev) => {
      const notes = getEventNotes(ev).map((n) => ({ ...n, tieStart: !n.tieStart }))
      return { ...ev, notes }
    })
  }, [mutateSelectedNotes])

  const handleAddSlur = useCallback(() => {
    if (!primarySelection) return
    const list = activeScore.measures[primarySelection.key] ?? []
    const startIdx = list.findIndex((e) => e.id === primarySelection.eventId)
    const endSel =
      selectedEvents.length >= 2
        ? selectedEvents[selectedEvents.length - 1]
        : startIdx >= 0 && startIdx + 1 < list.length
          ? { ...primarySelection, eventId: list[startIdx + 1].id }
          : null
    const startSel = selectedEvents.length >= 2 ? selectedEvents[0] : primarySelection
    if (!endSel || endSel.eventId === startSel.eventId) return

    updateActiveScore((prev) => {
      const sp = prev.spanners ? structuredClone(prev.spanners) : emptySpanners()
      sp.slurs.push({
        id: `slur-${Date.now()}`,
        voiceId: startSel.voiceId,
        layer: startSel.layer,
        startMeasure: startSel.measureIndex,
        startEventId: startSel.eventId,
        endMeasure: endSel.measureIndex,
        endEventId: endSel.eventId,
      })
      return { ...prev, spanners: sp }
    })
  }, [activeScore.measures, primarySelection, selectedEvents, updateActiveScore])

  const handlePromptLyric = useCallback(() => {
    if (!primarySelection) return
    const text = window.prompt('Inserisci sillaba / testo cantato (es. "Al-"):')
    if (text === null) return
    const trimmed = text.trim()
    mutateSelectedNotes((ev) => {
      if (!trimmed) return { ...ev, lyrics: undefined }
      const isBegin = trimmed.endsWith('-')
      return {
        ...ev,
        lyrics: {
          ...(ev.lyrics ?? {}),
          1: {
            text: isBegin ? trimmed.slice(0, -1) : trimmed,
            syllabic: isBegin ? 'begin' : 'single',
          },
        },
      }
    })
  }, [mutateSelectedNotes, primarySelection])

  const handlePromptChordSymbol = useCallback(() => {
    const text = window.prompt('Inserisci sigla accordale (es. Cmaj7, G7/B, Am):')
    if (!text?.trim()) return
    updateActiveScore((prev) => {
      const mm = { ...(prev.measureMeta ?? {}) }
      const curr = { ...(mm[activeMeasureIdx] ?? {}) }
      const existing = curr.chordSymbols ?? []
      curr.chordSymbols = [...existing, { beatOffset: 0, text: text.trim() }]
      mm[activeMeasureIdx] = curr
      return { ...prev, measureMeta: mm }
    })
  }, [activeMeasureIdx, updateActiveScore])

  const handlePromptExpression = useCallback(() => {
    const text = window.prompt('Testo espressivo / tecnico (es. dolce, pizz., arco):')
    if (!text?.trim()) return
    updateActiveScore((prev) => {
      const smm = { ...(prev.staffMeasureMeta ?? {}) }
      const k = measureKey(activeVoiceId, activeMeasureIdx)
      const curr = { ...(smm[k] ?? {}) }
      curr.expressionTexts = [...(curr.expressionTexts ?? []), { beatOffset: 0, text: text.trim() }]
      smm[k] = curr
      return { ...prev, staffMeasureMeta: smm }
    })
  }, [activeMeasureIdx, activeVoiceId, updateActiveScore])

  // Playback controller
  const handlePlayScore = useCallback(
    (options?: {
      fromMeasure?: number
      toMeasure?: number
      voiceIds?: string[]
      tempoBpm?: number
    }) => {
      const target = draftRef.current ?? committedRef.current
      const startFrom =
        options?.fromMeasure !== undefined
          ? options.fromMeasure
          : primarySelection?.measureIndex
      const res = playScoreSnapshot({
        snapshot: target,
        tempoBpm: options?.tempoBpm ?? (Number(target.tempo) || 120),
        fromMeasure: startFrom,
        toMeasure: options?.toMeasure,
        voiceIds: options?.voiceIds,
        metronome,
        countIn,
        loop,
        onMeasureChange: (mIdx) => setPlayingMeasureIndex(mIdx),
        onPlayheadChange: (pos) => setPlayhead(pos),
        onEnded: () => {
          setIsPlaying(false)
          setPlayingMeasureIndex(null)
          setPlayhead(null)
        },
      })
      setIsPlaying(res.started)
      return res
    },
    [countIn, loop, metronome, primarySelection?.measureIndex],
  )

  const handleStopPlayback = useCallback(() => {
    const stopped = stopScorePlayback()
    setIsPlaying(false)
    setPlayingMeasureIndex(null)
    setPlayhead(null)
    return { stopped }
  }, [])

  // Web MIDI connect / disconnect
  const handleToggleMidi = useCallback(async () => {
    if (midiConnected) {
      midiMgrRef.current?.disconnect()
      setMidiConnected(false)
      setMidiDevices([])
      return
    }
    const mgr = new WebMidiManager()
    midiMgrRef.current = mgr
    try {
      const devices = await mgr.connect(
        ({ midiNotes, velocity }) => {
          const targetVoice =
            voices.find((v) => v.id === activeVoiceId) ?? voices[0]
          if (!targetVoice) return
          const clef = getEffectiveClef(activeScore, targetVoice.id, activeMeasureIdx)
          const ks = getEffectiveKeySignature(activeScore, activeMeasureIdx)
          for (const m of midiNotes) {
            playMidiPreview(m, targetVoice.instrumentProgram ?? 0, velocity)
          }
          const key = measureKey(targetVoice.id, activeMeasureIdx, activeLayer)
          const id = `midi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          const pNotes: PitchNote[] = midiNotes.map((m, idx) => {
            const p = midiToStaffPitch(m, clef, ks)
            return { id: `${id}-n${idx}`, step: p.step, accidental: p.accidental }
          })
          const ev = normalizeNoteEvent({
            id,
            kind: 'note',
            step: pNotes[0].step,
            accidental: pNotes[0].accidental,
            notes: pNotes,
            duration: activeDuration,
            dots: inputDots,
            tuplet: inputTuplet ?? undefined,
          })
          updateActiveScore((prev) => ({
            ...prev,
            measures: { ...prev.measures, [key]: [...(prev.measures[key] ?? []), ev] },
          }))
          setSelectedEvents([
            { key, eventId: id, voiceId: targetVoice.id, measureIndex: activeMeasureIdx, layer: activeLayer },
          ])
        },
        (devs) => setMidiDevices(devs),
      )
      setMidiDevices(devices)
      setMidiConnected(true)
    } catch {
      setMidiConnected(false)
    }
  }, [
    activeDuration,
    activeLayer,
    activeMeasureIdx,
    activeScore,
    activeVoiceId,
    inputDots,
    inputTuplet,
    midiConnected,
    updateActiveScore,
    voices,
  ])

  // Keyboard shortcuts (MuseScore style + Undo/Redo + Copy/Paste + A-G + Pitch/Enharmonic)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, select')) return

      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()

      if (mod && key === 'z' && !e.shiftKey) {
        e.preventDefault()
        handleUndo()
        return
      }
      if ((mod && key === 'y') || (mod && e.shiftKey && key === 'z')) {
        e.preventDefault()
        handleRedo()
        return
      }
      if (mod && key === 'c' && selectedEvents.length > 0) {
        e.preventDefault()
        const copied: ScoreEvent[] = []
        for (const sel of selectedEvents) {
          const found = (activeScore.measures[sel.key] ?? []).find((ev) => ev.id === sel.eventId)
          if (found) copied.push(structuredClone(found))
        }
        setClipboard(copied)
        return
      }
      if (mod && key === 'v' && clipboard.length > 0) {
        e.preventDefault()
        const k = primarySelection?.key ?? measureKey(activeVoiceId, activeMeasureIdx, activeLayer)
        updateActiveScore((prev) => ({
          ...prev,
          measures: {
            ...prev.measures,
            [k]: [
              ...(prev.measures[k] ?? []),
              ...clipboard.map((ev, i) => ({
                ...structuredClone(ev),
                id: `paste-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
              })),
            ],
          },
        }))
        return
      }
      if (mod && key === 'k') {
        e.preventDefault()
        handlePromptChordSymbol()
        return
      }
      if (mod && ['1', '2', '3', '4'].includes(key)) {
        e.preventDefault()
        setActiveLayer(Number(key) as LayerIndex)
        return
      }

      if (key === ' ') {
        e.preventDefault()
        if (isPlaying) handleStopPlayback()
        else handlePlayScore()
        return
      }

      if (key === 'n') {
        e.preventDefault()
        setNoteInputMode((v) => !v)
      } else if (key === '1') setActiveDuration('sixtyFourth')
      else if (key === '2') setActiveDuration('thirtySecond')
      else if (key === '3') setActiveDuration('sixteenth')
      else if (key === '4') setActiveDuration('eighth')
      else if (key === '5') setActiveDuration('quarter')
      else if (key === '6') setActiveDuration('half')
      else if (key === '7') setActiveDuration('whole')
      else if (key === '8') setActiveDuration('breve')
      else if (key === '.') setInputDots((prev) => ((prev + 1) % 3) as DotsCount)
      else if (key === '0') setInputRest((v) => !v)
      else if (key === 't') {
        if (selectedEvents.length > 0 && !noteInputMode) {
          handleToggleTie()
        } else {
          setInputTuplet((prev) => (prev ? null : { actual: 3, normal: 2 }))
        }
      } else if (key === 's' && selectedEvents.length > 0) {
        e.preventDefault()
        handleAddSlur()
      } else if (key === 'l' && primarySelection) {
        e.preventDefault()
        handlePromptLyric()
      } else if (key === 'j' && primarySelection) {
        e.preventDefault()
        const clef = getEffectiveClef(activeScore, primarySelection.voiceId, primarySelection.measureIndex)
        const ks = getEffectiveKeySignature(activeScore, primarySelection.measureIndex)
        mutateSelectedNotes((ev) => ({
          ...ev,
          notes: getEventNotes(ev).map((n) => {
            const r = respellEnharmonic(n.step, n.accidental, clef, ks)
            return { ...n, step: r.step, accidental: r.accidental }
          }),
        }))
      } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && selectedEvents.length > 0) {
        e.preventDefault()
        const dir = e.key === 'ArrowUp' ? 1 : -1
        if (e.shiftKey && !mod) {
          // Chromatic semitone shift
          const clef = getEffectiveClef(activeScore, activeVoiceId, activeMeasureIdx)
          const ks = getEffectiveKeySignature(activeScore, activeMeasureIdx)
          mutateSelectedNotes((ev) => ({
            ...ev,
            notes: getEventNotes(ev).map((n) => {
              const t = transposePitchChromatic(n.step, n.accidental, clef, dir, ks, ks)
              return { ...n, step: t.step, accidental: t.accidental }
            }),
          }))
        } else {
          const delta = mod ? dir * 7 : dir
          mutateSelectedNotes((ev) => ({
            ...ev,
            notes: getEventNotes(ev).map((n) => ({
              ...n,
              step: Math.max(MIN_STEP, Math.min(MAX_STEP, n.step + delta)),
            })),
          }))
        }
      } else if (noteInputMode && key in LETTER_TO_DEGREE && !mod) {
        e.preventDefault()
        const targetVoice = voices.find((v) => v.id === activeVoiceId) ?? voices[0]
        if (!targetVoice) return
        const clef = getEffectiveClef(activeScore, targetVoice.id, activeMeasureIdx)
        const deg = LETTER_TO_DEGREE[key]
        const baseOctave = clef === 'bass' || clef === 'bass8vb' ? 3 : 4
        const diatonic = baseOctave * 7 + deg
        const step = Math.max(
          MIN_STEP,
          Math.min(MAX_STEP, diatonic - CLEF_META[clef].middleLineDiatonic),
        )
        handleInsertEvent(targetVoice, activeMeasureIdx, step, e.shiftKey)
      } else if (key === 'backspace' || key === 'delete') {
        if (selectedEvents.length > 0) {
          e.preventDefault()
          handleDeleteSelected()
        }
      } else if (key === 'escape') {
        setSelectedEvents([])
        setNoteInputMode(false)
        setFileMenuOpen(false)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    activeLayer,
    activeMeasureIdx,
    activeScore,
    activeVoiceId,
    clipboard,
    handleAddSlur,
    handleDeleteSelected,
    handleInsertEvent,
    handlePlayScore,
    handlePromptChordSymbol,
    handlePromptLyric,
    handleRedo,
    handleStopPlayback,
    handleToggleTie,
    handleUndo,
    isPlaying,
    mutateSelectedNotes,
    noteInputMode,
    primarySelection,
    selectedEvents,
    updateActiveScore,
    voices,
  ])

  // Wheel pan & zoom
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.shiftKey || (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey)) {
        const dx = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX
        setCamera((prev) => ({
          ...prev,
          x: prev.x - dx,
          y: prev.y - (e.shiftKey ? 0 : e.deltaY),
        }))
        return
      }
      const rect = el.getBoundingClientRect()
      const cursorX = e.clientX - rect.left
      const cursorY = e.clientY - rect.top
      const zoomFactor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.008 : 0.0014))
      setCamera((prev) => {
        const nextZoom = Math.min(8, Math.max(0.08, prev.zoom * zoomFactor))
        const scale = nextZoom / prev.zoom
        return {
          zoom: nextZoom,
          x: cursorX - (cursorX - prev.x) * scale,
          y: cursorY - (cursorY - prev.y) * scale,
        }
      })
    }
    el.addEventListener('wheel', handleWheel, { passive: false })
    return () => el.removeEventListener('wheel', handleWheel)
  }, [])

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    if (e.button !== 1 && target.closest('input, button, textarea, select')) return
    if (noteInputMode && e.button === 0 && target.closest('.staff-system')) return
    if (e.button !== 0 && e.button !== 1) return

    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: camera.x,
      originY: camera.y,
    }
    setIsPanning(true)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    setCamera((prev) => ({
      ...prev,
      x: drag.originX + (e.clientX - drag.startX),
      y: drag.originY + (e.clientY - drag.startY),
    }))
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    dragRef.current = null
    setIsPanning(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const handleZoomStep = (factor: number) => {
    const rect = viewportRef.current?.getBoundingClientRect()
    const cx = rect ? rect.width / 2 : window.innerWidth / 2
    const cy = rect ? rect.height / 2 : window.innerHeight / 2
    setCamera((prev) => {
      const nextZoom = Math.min(8, Math.max(0.08, prev.zoom * factor))
      const scale = nextZoom / prev.zoom
      return {
        zoom: nextZoom,
        x: cx - (cx - prev.x) * scale,
        y: cy - (cy - prev.y) * scale,
      }
    })
  }

  // Voice operations
  const handleAddVoice = () => {
    const nextNumber = voices.length + 1
    updateActiveScore((prev) => ({
      ...prev,
      voices: [
        ...prev.voices,
        {
          id: `voice-${Date.now()}-${nextNumber}`,
          name: `Voce ${nextNumber}`,
          clef: nextNumber % 2 === 0 ? 'bass' : 'treble',
          instrumentProgram: 0,
          volume: 0.85,
          pan: 0,
        },
      ],
    }))
  }

  const handleAddPianoGrandStaff = () => {
    const gid = `piano-${Date.now()}`
    updateActiveScore((prev) => ({
      ...prev,
      voices: [
        ...prev.voices,
        {
          id: `${gid}-rh`,
          name: 'Pianoforte',
          shortName: 'Pf.',
          clef: 'treble',
          groupId: gid,
          staffBracket: 'brace',
          instrumentProgram: 0,
          volume: 0.85,
          pan: 0,
        },
        {
          id: `${gid}-lh`,
          name: '',
          shortName: '',
          clef: 'bass',
          groupId: gid,
          staffBracket: 'brace',
          instrumentProgram: 0,
          volume: 0.85,
          pan: 0,
        },
      ],
    }))
  }

  const handleUpdateVoice = (id: string, patch: Partial<Voice>) => {
    updateActiveScore((prev) => ({
      ...prev,
      voices: prev.voices.map((v) => (v.id === id ? { ...v, ...patch } : v)),
    }))
  }

  const handleRemoveVoice = (id: string) => {
    if (voices.length <= 1) return
    updateActiveScore((prev) => ({
      ...prev,
      voices: prev.voices.filter((v) => v.id !== id),
    }))
  }

  const handleToggleClef = (id: string) => {
    updateActiveScore((prev) => ({
      ...prev,
      voices: prev.voices.map((v) => {
        if (v.id !== id) return v
        const nextIdx = (CLEF_ORDER.indexOf(v.clef) + 1) % CLEF_ORDER.length
        const nextClef = CLEF_ORDER[nextIdx]
        return { ...v, clef: nextClef, isPercussion: nextClef === 'percussion' }
      }),
    }))
  }

  // File Import / Export handlers
  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const nameLower = file.name.toLowerCase()
      let loaded: ScoreSnapshot
      if (nameLower.endsWith('.json')) {
        loaded = deserializeScoreJson(await file.text())
      } else if (nameLower.endsWith('.xml') || nameLower.endsWith('.musicxml')) {
        loaded = importFromMusicXml(await file.text())
      } else if (nameLower.endsWith('.mid') || nameLower.endsWith('.midi')) {
        const buf = new Uint8Array(await file.arrayBuffer())
        loaded = importFromMidiBytes(buf, file.name)
      } else {
        window.alert('Formato non supportato. Usa .ms2.json, .musicxml, .xml o .mid.')
        return
      }
      updateActiveScore(() => loaded)
      setSelectedEvents([])
      setFileMenuOpen(false)
    } catch (err) {
      window.alert(`Errore importazione: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const safeSlug = (title || 'partitura').replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase()

  const handleExportWav = async () => {
    setExportingWav(true)
    setFileMenuOpen(false)
    try {
      const audioBuf = await renderScoreToAudioBuffer(activeScore, 44100)
      const wavAb = encodeAudioBufferToWav(audioBuf)
      downloadBlob(new Blob([wavAb], { type: 'audio/wav' }), `${safeSlug}.wav`)
    } catch (err) {
      window.alert(`Errore export WAV: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setExportingWav(false)
    }
  }

  // AI Draft controls
  const handleConfirmDraft = useCallback(() => {
    if (!draftRef.current) return
    const previousCommitted = cloneScoreSnapshot(committedRef.current)
    const nextCommitted = cloneScoreSnapshot(draftRef.current)
    setUndoStack((prev) => [...prev.slice(-79), previousCommitted])
    setRedoStack([])
    committedRef.current = nextCommitted
    setCommittedScore(nextCommitted)
    draftRef.current = null
    setAiDraft(null)
    setViewingOriginal(false)
  }, [])

  const handleDiscardDraft = useCallback(() => {
    stopScorePlayback()
    setIsPlaying(false)
    setPlayingMeasureIndex(null)
    setPlayhead(null)
    draftRef.current = null
    setAiDraft(null)
    setViewingOriginal(false)
  }, [])

  const scoreController = useMemo<ScoreController>(
    () => ({
      getState: () => cloneScoreSnapshot(draftRef.current ?? committedRef.current),
      mutateDraft: (updater) => {
        const base = cloneScoreSnapshot(draftRef.current ?? committedRef.current)
        const next = updater(base)
        draftRef.current = next
        setAiDraft(next)
        setViewingOriginal(false)
        return cloneScoreSnapshot(next)
      },
      playScore: (options) => handlePlayScore(options),
      stopPlayback: () => handleStopPlayback(),
      previewNotes: (clef, notes, tempoBpm) => {
        const target = draftRef.current ?? committedRef.current
        return playPreviewSequence(clef, notes, tempoBpm ?? (Number(target.tempo) || 120))
      },
    }),
    [handlePlayScore, handleStopPlayback],
  )

  const perPage = systemsPerPage(voices.length)
  const totalSystems = pageCount * perPage
  const firstLeftMargin = computeLeftMargin(voices, true)
  const subLeftMargin = computeLeftMargin(voices, false)
  const currentKeySig = getEffectiveKeySignature(activeScore, activeMeasureIdx)
  const currentTimeSig = getEffectiveTimeSignature(activeScore, activeMeasureIdx)

  return (
    <section
      className={`score-wrapper${sidebarOpen ? ' has-sidebar' : ''}`}
      aria-label="Spartito musicale"
    >
      <input
        ref={fileImportRef}
        type="file"
        accept=".json,.musicxml,.xml,.mid,.midi"
        style={{ display: 'none' }}
        onChange={handleFileImport}
      />

      {/* Top application bar */}
      <header className="studio-topbar">
        <div className="topbar-left">
          <button
            type="button"
            className={`studio-icon-btn${sidebarOpen ? ' is-active' : ''}`}
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? 'Nascondi pannello' : 'Mostra pannello'}
            aria-label="Attiva/disattiva pannello laterale"
            aria-pressed={sidebarOpen}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect x="2" y="2.5" width="12" height="11" rx="1.75" stroke="currentColor" strokeWidth="1.4" />
              <line x1="6" y1="2.5" x2="6" y2="13.5" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          </button>

          <div className="file-menu-wrap">
            <button
              type="button"
              className={`studio-btn${fileMenuOpen ? ' is-active' : ''}`}
              onClick={() => setFileMenuOpen((v) => !v)}
            >
              File ▾
            </button>
            {fileMenuOpen && (
              <div className="file-dropdown" role="menu">
                <button
                  type="button"
                  onClick={() => {
                    updateActiveScore(() => cloneScoreSnapshot(INITIAL_SCORE))
                    setSelectedEvents([])
                    setFileMenuOpen(false)
                  }}
                >
                  Nuova partitura
                </button>
                <button type="button" onClick={() => fileImportRef.current?.click()}>
                  Apri / Importa (.ms2.json, MusicXML, MIDI)…
                </button>
                <hr />
                <button
                  type="button"
                  onClick={() => {
                    downloadBlob(
                      new Blob([serializeScoreJson(activeScore)], { type: 'application/json' }),
                      `${safeSlug}.ms2.json`,
                    )
                    setFileMenuOpen(false)
                  }}
                >
                  Salva (.ms2.json)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    downloadBlob(
                      new Blob([exportToMusicXml(activeScore)], { type: 'application/xml' }),
                      `${safeSlug}.musicxml`,
                    )
                    setFileMenuOpen(false)
                  }}
                >
                  Esporta MusicXML (.musicxml)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const bytes = exportToMidiBytes(activeScore)
                    downloadBlob(
                      new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/midi' }),
                      `${safeSlug}.mid`,
                    )
                    setFileMenuOpen(false)
                  }}
                >
                  Esporta MIDI (.mid)
                </button>
                <button type="button" onClick={handleExportWav} disabled={exportingWav}>
                  {exportingWav ? 'Rendering WAV…' : 'Esporta Audio (.wav)'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFileMenuOpen(false)
                    window.print()
                  }}
                >
                  Stampa / Esporta PDF…
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            className="studio-icon-btn"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            title="Annulla (Ctrl+Z)"
            aria-label="Annulla"
          >
            ↶
          </button>
          <button
            type="button"
            className="studio-icon-btn"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            title="Ripristina (Ctrl+Y)"
            aria-label="Ripristina"
          >
            ↷
          </button>

          <input
            type="text"
            className="topbar-title-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Senza titolo"
            aria-label="Titolo partitura"
          />
        </div>

        <div className="topbar-right">
          <div className="topbar-group">
            <button
              type="button"
              className={`studio-btn playback-btn${isPlaying ? ' is-playing' : ''}`}
              onClick={() => (isPlaying ? handleStopPlayback() : handlePlayScore())}
              title={isPlaying ? 'Ferma (Spazio)' : 'Riproduci (Spazio)'}
              aria-pressed={isPlaying}
            >
              {isPlaying ? '■ Stop' : '▶ Play'}
            </button>
            <button
              type="button"
              className={`studio-btn${mixerOpen ? ' is-active' : ''}`}
              onClick={() => setMixerOpen((v) => !v)}
              title="Apri Mixer, Strumenti GM, Metronomo e MIDI"
            >
              Mixer
            </button>
          </div>

          <span className="topbar-divider" aria-hidden="true" />

          <div className="topbar-group">
            <button
              type="button"
              className="studio-btn"
              onClick={() =>
                updateActiveScore((prev) => ({ ...prev, pageCount: prev.pageCount + 1 }))
              }
              title="Aggiungi pagina"
            >
              + Pagina
            </button>
            {pageCount > 1 && (
              <button
                type="button"
                className="studio-btn"
                onClick={() =>
                  updateActiveScore((prev) => ({
                    ...prev,
                    pageCount: Math.max(1, prev.pageCount - 1),
                  }))
                }
                title="Rimuovi ultima pagina"
              >
                − Pagina
              </button>
            )}
          </div>

          <span className="topbar-divider" aria-hidden="true" />

          <div className="zoom-controls" aria-label="Controlli zoom">
            <button
              type="button"
              className="studio-icon-btn zoom-step"
              onClick={() => handleZoomStep(0.8)}
              aria-label="Rimpicciolisci"
            >
              −
            </button>
            <button
              type="button"
              className="zoom-readout"
              onClick={() => setCamera(getCenteredView(sidebarOpen))}
              title="Adatta pagina"
            >
              {Math.round(camera.zoom * 100)}%
            </button>
            <button
              type="button"
              className="studio-icon-btn zoom-step"
              onClick={() => handleZoomStep(1.25)}
              aria-label="Ingrandisci"
            >
              +
            </button>
          </div>

          <span className="topbar-divider" aria-hidden="true" />

          <button
            type="button"
            className={`studio-btn ai-toggle-btn${aiOpen ? ' is-active' : ''}`}
            onClick={() => setAiOpen((v) => !v)}
            title="Apri assistente AI"
            aria-pressed={aiOpen}
          >
            ✦ AI
          </button>
        </div>
      </header>

      {/* Single-row docked note input toolbar */}
      <div className="studio-notebar" role="toolbar" aria-label="Tavolozza note">
        <div className="notebar-controls">
          <button
            type="button"
            className={`studio-btn note-mode-btn${noteInputMode ? ' is-active' : ''}`}
            onClick={() => setNoteInputMode((v) => !v)}
            title="Inserimento note (N) · Shift+Click o Shift+A..G per accordi"
            aria-pressed={noteInputMode}
          >
            ✎ Note
          </button>

          <span className="palette-divider" aria-hidden="true" />

          <div className="tool-strip" aria-label="Durate">
            {DURATION_ORDER.map((dur) => {
              const meta = DURATION_META[dur]
              const isSelected = activeDuration === dur
              return (
                <button
                  key={dur}
                  type="button"
                  className={`music-btn${isSelected ? ' is-active' : ''}`}
                  onClick={() => {
                    setActiveDuration(dur)
                    setNoteInputMode(true)
                  }}
                  title={`${meta.label} (${meta.shortcut})`}
                  aria-pressed={isSelected}
                >
                  {inputRest ? meta.restGlyph : PALETTE_GLYPH[dur]}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            className={`music-btn standalone-btn${inputRest ? ' is-active' : ''}`}
            onClick={() => {
              setInputRest((v) => !v)
              setNoteInputMode(true)
            }}
            title="Pausa (0)"
            aria-pressed={inputRest}
          >
            {SMUFL.restQuarter}
          </button>

          <span className="palette-divider" aria-hidden="true" />

          <div className="tool-strip" aria-label="Punti e gruppi irregolari">
            <button
              type="button"
              className={`music-btn is-dot${inputDots === 1 ? ' is-active' : ''}`}
              onClick={() => {
                setInputDots((prev) => (prev === 1 ? 0 : 1))
                setNoteInputMode(true)
              }}
              title="Punto di valore (.)"
            >
              {SMUFL.augmentationDot}
            </button>
            <button
              type="button"
              className={`music-btn is-dot is-double-dot${inputDots === 2 ? ' is-active' : ''}`}
              onClick={() => {
                setInputDots((prev) => (prev === 2 ? 0 : 2))
                setNoteInputMode(true)
              }}
              title="Doppio punto di valore"
            >
              <span>{SMUFL.augmentationDot}</span>
              <span>{SMUFL.augmentationDot}</span>
            </button>
            {([
              { actual: 3, normal: 2 },
              { actual: 5, normal: 4 },
              { actual: 6, normal: 4 },
              { actual: 7, normal: 4 },
            ] as const).map((tup) => {
              const active = inputTuplet?.actual === tup.actual
              return (
                <button
                  key={tup.actual}
                  type="button"
                  className={`tuplet-btn${active ? ' is-active' : ''}`}
                  onClick={() => {
                    setInputTuplet((prev) =>
                      prev?.actual === tup.actual ? null : { actual: tup.actual, normal: tup.normal },
                    )
                    setNoteInputMode(true)
                  }}
                  title={`Gruppo irregolare ${tup.actual}:${tup.normal}`}
                >
                  {tup.actual}
                </button>
              )
            })}
          </div>

          <span className="palette-divider" aria-hidden="true" />

          <div className="tool-strip" aria-label="Alterazioni">
            {ACCIDENTAL_BUTTONS.map((acc) => {
              const meta = ACCIDENTAL_META[acc]
              const isSelected = activeAccidental === acc
              return (
                <button
                  key={acc}
                  type="button"
                  className={`music-btn${isSelected ? ' is-active' : ''}`}
                  onClick={() => {
                    setActiveAccidental((prev) => (prev === acc ? null : acc))
                    setInputRest(false)
                    setNoteInputMode(true)
                  }}
                  title={meta.label}
                  aria-pressed={isSelected}
                >
                  {meta.glyph}
                </button>
              )
            })}
          </div>

          <span className="palette-divider" aria-hidden="true" />

          <div className="tool-strip" aria-label="Layer voce sullo stesso rigo">
            {([1, 2, 3, 4] as LayerIndex[]).map((l) => (
              <button
                key={l}
                type="button"
                className={`layer-btn is-l${l}${activeLayer === l ? ' is-active' : ''}`}
                onClick={() => setActiveLayer(l)}
                title={`Layer / Voce ${l} (Ctrl+${l})`}
              >
                V{l}
              </button>
            ))}
          </div>

          {selectedEvents.length > 0 && (
            <>
              <span className="palette-divider" aria-hidden="true" />
              <button
                type="button"
                className="studio-btn danger"
                onClick={handleDeleteSelected}
                title="Elimina selezione (Canc)"
              >
                Elimina ({selectedEvents.length})
              </button>
            </>
          )}
        </div>

        <div className={`notebar-status${noteInputMode ? ' is-active' : ''}`}>
          <span className="status-dot" aria-hidden="true" />
          {noteInputMode
            ? `Inserimento V${activeLayer} · Shift+Click = accordo · A–G tastiera`
            : 'Premi N per scrivere · Spazio = Play'}
        </div>
      </div>

      {/* Collapsible left voices + musical palettes sidebar */}
      {sidebarOpen && (
        <aside className="studio-sidebar" aria-label="Pannello voci e tavolozze">
          <div className="sidebar-header">
            <span className="sidebar-title">Voci</span>
            <div className="sidebar-header-actions">
              <button
                type="button"
                className="sidebar-add-btn"
                onClick={handleAddPianoGrandStaff}
                title="Aggiungi Pianoforte (Grand Staff)"
              >
                + Piano
              </button>
              <button
                type="button"
                className="sidebar-add-btn"
                onClick={handleAddVoice}
                title="Aggiungi voce"
              >
                + Voce
              </button>
            </div>
          </div>

          <div className="voices-list" aria-label="Elenco voci">
            {voices.map((voice) => (
              <div key={voice.id} className="voice-row">
                <button
                  type="button"
                  className={`voice-clef-toggle${voice.clef === 'treble8vb' ? ' is-8vb' : ''}`}
                  onClick={() => handleToggleClef(voice.id)}
                  title={`${CLEF_META[voice.clef].label} (clicca per cambiare)`}
                >
                  {CLEF_META[voice.clef].glyph}
                </button>
                <input
                  type="text"
                  className="voice-name-input"
                  value={voice.name}
                  onChange={(e) => handleUpdateVoice(voice.id, { name: e.target.value })}
                  aria-label="Nome voce"
                />
                {voices.length > 1 && (
                  <button
                    type="button"
                    className="voice-remove"
                    onClick={() => handleRemoveVoice(voice.id)}
                    title="Rimuovi voce"
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
          </div>

          <MusicPalettes
            currentKeySig={currentKeySig}
            currentTimeSig={currentTimeSig}
            onSetKeySignature={(ks: KeySignature) => {
              updateActiveScore((prev) => {
                if (activeMeasureIdx === 0) return { ...prev, keySignature: ks }
                const mm = { ...(prev.measureMeta ?? {}) }
                mm[activeMeasureIdx] = { ...(mm[activeMeasureIdx] ?? {}), keySignature: ks }
                return { ...prev, measureMeta: mm }
              })
            }}
            onSetTimeSignature={(ts: TimeSignature) => {
              updateActiveScore((prev) => {
                if (activeMeasureIdx === 0) return { ...prev, timeSignature: ts }
                const mm = { ...(prev.measureMeta ?? {}) }
                mm[activeMeasureIdx] = { ...(mm[activeMeasureIdx] ?? {}), timeSignature: ts }
                return { ...prev, measureMeta: mm }
              })
            }}
            onSetClefChange={(clef: ClefType) => {
              updateActiveScore((prev) => {
                if (activeMeasureIdx === 0) {
                  return {
                    ...prev,
                    voices: prev.voices.map((v) =>
                      v.id === activeVoiceId
                        ? { ...v, clef, isPercussion: clef === 'percussion' }
                        : v,
                    ),
                  }
                }
                const smm = { ...(prev.staffMeasureMeta ?? {}) }
                const k = measureKey(activeVoiceId, activeMeasureIdx)
                smm[k] = { ...(smm[k] ?? {}), clefChange: clef }
                return { ...prev, staffMeasureMeta: smm }
              })
            }}
            onToggleArticulation={(art: ArticulationType) => {
              mutateSelectedNotes((ev) => {
                const curr = ev.articulations ?? []
                const next = curr.includes(art)
                  ? curr.filter((a) => a !== art)
                  : [...curr, art]
                return { ...ev, articulations: next.length ? next : undefined }
              })
            }}
            onToggleOrnament={(orn: OrnamentType) => {
              mutateSelectedNotes((ev) => {
                const curr = ev.ornaments ?? []
                const next = curr.includes(orn)
                  ? curr.filter((o) => o !== orn)
                  : [...curr, orn]
                return { ...ev, ornaments: next.length ? next : undefined }
              })
            }}
            onToggleTie={handleToggleTie}
            onAddSlur={handleAddSlur}
            onAddDynamic={(dyn: DynamicType) => {
              updateActiveScore((prev) => {
                const smm = { ...(prev.staffMeasureMeta ?? {}) }
                const k = measureKey(activeVoiceId, activeMeasureIdx)
                const curr = { ...(smm[k] ?? {}) }
                curr.dynamics = [...(curr.dynamics ?? []), { beatOffset: 0, value: dyn }]
                smm[k] = curr
                return { ...prev, staffMeasureMeta: smm }
              })
            }}
            onAddHairpin={(kind) => {
              updateActiveScore((prev) => {
                const sp = prev.spanners ? structuredClone(prev.spanners) : emptySpanners()
                sp.hairpins.push({
                  id: `hp-${Date.now()}`,
                  voiceId: activeVoiceId,
                  kind,
                  startMeasure: activeMeasureIdx,
                  startBeat: 0,
                  endMeasure: activeMeasureIdx,
                  endBeat: Math.max(1, getMeasureCapacityBeats(prev, activeMeasureIdx) - 0.5),
                })
                return { ...prev, spanners: sp }
              })
            }}
            onAddOttava={(kind) => {
              updateActiveScore((prev) => {
                const sp = prev.spanners ? structuredClone(prev.spanners) : emptySpanners()
                sp.ottavas.push({
                  id: `ot-${Date.now()}`,
                  voiceId: activeVoiceId,
                  kind,
                  startMeasure: activeMeasureIdx,
                  startBeat: 0,
                  endMeasure: activeMeasureIdx,
                  endBeat: Math.max(1, getMeasureCapacityBeats(prev, activeMeasureIdx) - 0.5),
                })
                return { ...prev, spanners: sp }
              })
            }}
            onAddPedal={() => {
              updateActiveScore((prev) => {
                const sp = prev.spanners ? structuredClone(prev.spanners) : emptySpanners()
                sp.pedals.push({
                  id: `ped-${Date.now()}`,
                  voiceId: activeVoiceId,
                  startMeasure: activeMeasureIdx,
                  startBeat: 0,
                  endMeasure: activeMeasureIdx,
                  endBeat: Math.max(1, getMeasureCapacityBeats(prev, activeMeasureIdx) - 0.5),
                })
                return { ...prev, spanners: sp }
              })
            }}
            onSetBarline={(side, type: BarlineType) => {
              updateActiveScore((prev) => {
                const mm = { ...(prev.measureMeta ?? {}) }
                const curr = { ...(mm[activeMeasureIdx] ?? {}) }
                if (side === 'left') curr.barlineLeft = type
                else curr.barlineRight = type
                mm[activeMeasureIdx] = curr
                return { ...prev, measureMeta: mm }
              })
            }}
            onToggleVolta={(num) => {
              updateActiveScore((prev) => {
                const mm = { ...(prev.measureMeta ?? {}) }
                const curr = { ...(mm[activeMeasureIdx] ?? {}) }
                curr.volta = curr.volta?.numbers.includes(num) ? undefined : { numbers: [num] }
                mm[activeMeasureIdx] = curr
                return { ...prev, measureMeta: mm }
              })
            }}
            onAddNavigation={(nav: NavigationMarkType) => {
              updateActiveScore((prev) => {
                const mm = { ...(prev.measureMeta ?? {}) }
                const curr = { ...(mm[activeMeasureIdx] ?? {}) }
                const list = curr.navigation ?? []
                curr.navigation = list.includes(nav)
                  ? list.filter((n) => n !== nav)
                  : [...list, nav]
                mm[activeMeasureIdx] = curr
                return { ...prev, measureMeta: mm }
              })
            }}
            onAddGraceNote={(slash) => {
              mutateSelectedNotes((ev) => ({
                ...ev,
                graceNotes: [
                  ...(ev.graceNotes ?? []),
                  { step: ev.step + 1, accidental: null, duration: 'eighth', slash },
                ],
              }))
            }}
            onPromptLyric={handlePromptLyric}
            onPromptChordSymbol={handlePromptChordSymbol}
            onPromptExpression={handlePromptExpression}
            onAutoFillMeasure={() => {
              const k = measureKey(activeVoiceId, activeMeasureIdx, activeLayer)
              updateActiveScore((prev) => {
                const cap = getMeasureCapacityBeats(prev, activeMeasureIdx)
                const filled = autoFillMeasureWithRests(prev.measures[k] ?? [], cap)
                return { ...prev, measures: { ...prev.measures, [k]: filled } }
              })
            }}
          />

          <div className="sidebar-footer">
            <span>
              {voices.length} {voices.length === 1 ? 'voce' : 'voci'}
            </span>
            <span>
              {pageCount} {pageCount === 1 ? 'pagina' : 'pagine'}
            </span>
          </div>
        </aside>
      )}

      <MixerPanel
        open={mixerOpen}
        onClose={() => setMixerOpen(false)}
        voices={voices}
        onUpdateVoice={handleUpdateVoice}
        metronome={metronome}
        onToggleMetronome={() => setMetronome((v) => !v)}
        countIn={countIn}
        onToggleCountIn={() => setCountIn((v) => !v)}
        loop={loop}
        onToggleLoop={() => setLoop((v) => !v)}
        midiSupported={WebMidiManager.isSupported()}
        midiConnected={midiConnected}
        midiDevices={midiDevices}
        onToggleMidi={handleToggleMidi}
      />

      {aiDraft && (
        <div className="ai-draft-bar" role="status" aria-live="polite">
          <span className="ai-draft-badge">
            {viewingOriginal ? 'Originale (confronto)' : 'Anteprima modifiche AI'}
          </span>
          <span className="ai-draft-hint">
            Chiedi aggiustamenti in chat oppure conferma per applicare.
          </span>
          <div className="ai-draft-actions">
            <button
              type="button"
              className="studio-btn ai-draft-compare-btn"
              onClick={() => setViewingOriginal((v) => !v)}
            >
              {viewingOriginal ? 'Mostra anteprima' : 'Confronta originale'}
            </button>
            <button
              type="button"
              className="studio-btn ai-draft-discard-btn"
              onClick={handleDiscardDraft}
            >
              Scarta
            </button>
            <button
              type="button"
              className="studio-btn ai-draft-confirm-btn"
              onClick={handleConfirmDraft}
            >
              Conferma modifiche
            </button>
          </div>
        </div>
      )}

      <div
        ref={viewportRef}
        className={`canvas-viewport${isPanning ? ' is-panning' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            setSelectedEvents([])
            setFileMenuOpen(false)
          }
        }}
      >
        <div
          className="canvas-stage"
          style={{
            transform: `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.zoom})`,
          }}
        >
          <div className="score-pages">
            {Array.from({ length: pageCount }).map((_, pageIndex) => {
              const isFirstPage = pageIndex === 0
              return (
                <article key={pageIndex} className="score-paper">
                  {isFirstPage ? (
                    <header className="score-header">
                      <input
                        type="text"
                        className="score-title"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="Senza titolo"
                        aria-label="Titolo partitura"
                      />
                      <input
                        type="text"
                        className="score-subtitle"
                        value={subtitle}
                        onChange={(e) => setSubtitle(e.target.value)}
                        placeholder="Sottotitolo"
                        aria-label="Sottotitolo"
                      />
                      <div className="score-meta-row">
                        <input
                          type="text"
                          className="score-composer"
                          value={composer}
                          onChange={(e) => setComposer(e.target.value)}
                          placeholder="Compositore"
                          aria-label="Compositore"
                        />
                      </div>
                    </header>
                  ) : (
                    <header className="score-page-header">
                      <span className="score-running-title">
                        {title || 'Senza titolo'}
                      </span>
                      <span className="score-page-number">{pageIndex + 1}</span>
                    </header>
                  )}

                  <div className="score-systems">
                    {Array.from({ length: perPage }).map((__, sOffset) => {
                      const globalSystemIndex = pageIndex * perPage + sOffset
                      const isVeryFirst = globalSystemIndex === 0
                      return (
                        <StaffSystem
                          key={globalSystemIndex}
                          snapshot={activeScore}
                          systemIndex={globalSystemIndex}
                          isVeryFirst={isVeryFirst}
                          isVeryLast={globalSystemIndex === totalSystems - 1}
                          leftMargin={isVeryFirst ? firstLeftMargin : subLeftMargin}
                          tempo={tempo}
                          onTempoChange={setTempo}
                          noteInputMode={noteInputMode}
                          activeLayer={activeLayer}
                          activeDuration={activeDuration}
                          inputRest={inputRest}
                          inputDots={inputDots}
                          inputTuplet={inputTuplet}
                          activeAccidental={activeAccidental}
                          selectedEvents={selectedEvents}
                          playingMeasureIndex={playingMeasureIndex}
                          playhead={playhead}
                          onSelectEvent={handleSelectEvent}
                          onInsertEvent={handleInsertEvent}
                        />
                      )
                    })}
                  </div>

                  {pageCount > 1 && isFirstPage && (
                    <footer className="score-page-footer">1</footer>
                  )}
                </article>
              )
            })}
          </div>
        </div>
      </div>

      <AiDrawer
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        scoreController={scoreController}
        hasDraft={aiDraft !== null}
        viewingOriginal={viewingOriginal}
        onToggleViewingOriginal={() => setViewingOriginal((v) => !v)}
        onConfirmDraft={handleConfirmDraft}
        onDiscardDraft={handleDiscardDraft}
        canUndoAi={undoStack.length > 0}
        onUndoAi={handleUndo}
      />
    </section>
  )
}
