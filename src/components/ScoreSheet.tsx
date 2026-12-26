import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { AiMessage } from './aiClient'
import type { ScoreController } from './aiTools'
import { MusicPalettes } from './MusicPalettes'
import {
  StudioPromptModal,
  StudioToastStack,
  type PromptDialogRequest,
  type StudioToastItem,
} from './StudioDialog'
import {
  AccidentalIcon,
  AudioWaveIcon,
  AugmentationDotIcon,
  ChevronDownIcon,
  CloseIcon,
  ExportIcon,
  FileNewIcon,
  FolderIcon,
  HomeIcon,
  ImportIcon,
  MinusIcon,
  MixerIcon,
  NoteDurationIcon,
  NoteInputIcon,
  PageMinusIcon,
  PagePlusIcon,
  PlayIcon,
  PlusIcon,
  PrintIcon,
  RedoIcon,
  SaveIcon,
  SidebarIcon,
  SparklesIcon,
  StopIcon,
  TrashIcon,
  UndoIcon,
} from './StudioIcons'
import {
  StaffSystem,
  type PlayheadBus,
  type PlayheadState,
  type SelectedEventRef,
} from './StaffSystem'
import { computeLeftMargin } from '../music/layout'
import {
  playMidiPreview,
  playNote,
  playPreviewSequence,
  playScoreSnapshot,
  preloadAudioEngine,
  renderScoreToAudioBuffer,
  stopScorePlayback,
} from '../music/audioEngine'
import {
  deserializeScoreJson,
  downloadBlob,
  loadAutosave,
  saveAutosave,
  serializeScoreJson,
} from '../music/io/nativeJson'
import {
  createScoreId,
  isMeaningfulScore,
  saveScoreMessagesToDb,
  saveScoreToDb,
} from '../storage/scoreDb'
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
  insertEventIntoScore,
  respellEnharmonic,
  transposePitchChromatic,
} from '../music/theory'
import {
  ACCIDENTAL_META,
  CLEF_META,
  CLEF_ORDER,
  DURATION_META,
  DURATION_ORDER,
  MAX_STEP,
  MEASURE_COUNT,
  MIN_STEP,
  emptySpanners,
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
  type ScoreSnapshot,
  type TimeSignature,
  type TupletInfo,
  type Voice,
} from '../music/types'
import './ScoreSheet.css'

const AiDrawer = lazy(() =>
  import('./AiDrawer').then((m) => ({ default: m.AiDrawer })),
)
const MixerPanel = lazy(() =>
  import('./MixerPanel').then((m) => ({ default: m.MixerPanel })),
)

const EMPTY_SELECTED_EVENTS: SelectedEventRef[] = []

function cloneSnapshot(snapshot: ScoreSnapshot): ScoreSnapshot {
  return structuredClone(snapshot)
}

const PAGE_W_PX = 820
const PAGE_H_PX = 1160 // A4 portrait ratio (210:297)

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

export interface ScoreSheetProps {
  scoreId?: string
  initialSnapshot?: ScoreSnapshot
  initialMessages?: AiMessage[]
  isExistingScore?: boolean
  startFresh?: boolean
  onBackHome?: () => void
  onCreateNewScore?: () => void
}

export function ScoreSheet({
  scoreId: providedScoreId,
  initialSnapshot,
  initialMessages,
  isExistingScore = false,
  startFresh = false,
  onBackHome,
  onCreateNewScore,
}: ScoreSheetProps = {}) {
  const [scoreId] = useState<string>(() => providedScoreId || createScoreId())
  const [committedScore, setCommittedScore] = useState<ScoreSnapshot>(() =>
    initialSnapshot
      ? migrateScoreSnapshot(cloneSnapshot(initialSnapshot))
      : providedScoreId || startFresh
        ? cloneSnapshot(INITIAL_SCORE)
        : (loadAutosave() ?? cloneSnapshot(INITIAL_SCORE)),
  )
  const [chatMessages, setChatMessages] = useState<AiMessage[]>(() => initialMessages ?? [])
  const [undoStack, setUndoStack] = useState<ScoreSnapshot[]>([])
  const [redoStack, setRedoStack] = useState<ScoreSnapshot[]>([])
  const [aiDraft, setAiDraft] = useState<ScoreSnapshot | null>(null)
  const [viewingOriginal, setViewingOriginal] = useState(false)

  const persistedRef = useRef<boolean>(isExistingScore)
  const committedRef = useRef<ScoreSnapshot>(committedScore)
  const chatMessagesRef = useRef<AiMessage[]>(chatMessages)
  const draftRef = useRef<ScoreSnapshot | null>(aiDraft)
  const activeScore = aiDraft && !viewingOriginal ? aiDraft : committedScore
  const activeScoreRef = useRef<ScoreSnapshot>(activeScore)
  useEffect(() => {
    committedRef.current = committedScore
    draftRef.current = aiDraft
    activeScoreRef.current = activeScore
  }, [committedScore, aiDraft, activeScore])

  useEffect(() => {
    chatMessagesRef.current = chatMessages
  }, [chatMessages])

  // Defer SoundFont2 (6 MB) preload until after first paint so startup stays instant
  useEffect(() => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(() => void preloadAudioEngine(), { timeout: 600 })
      return () => win.cancelIdleCallback?.(id)
    }
    const timer = window.setTimeout(() => void preloadAudioEngine(), 250)
    return () => window.clearTimeout(timer)
  }, [])

  const persistScoreSnapshot = useCallback(
    async (snapshot: ScoreSnapshot, force = false) => {
      saveAutosave(snapshot)
      if (!force && !persistedRef.current && !isMeaningfulScore(snapshot) && chatMessagesRef.current.length === 0) {
        return
      }
      try {
        await saveScoreToDb(scoreId, snapshot)
        persistedRef.current = true
      } catch {
        // Ignore transient persistence errors
      }
    },
    [scoreId],
  )

  const handleChatMessagesChange = useCallback(
    (next: AiMessage[]) => {
      setChatMessages(next)
      chatMessagesRef.current = next
      if (next.length > 0 || persistedRef.current) {
        persistedRef.current = true
        void saveScoreMessagesToDb(scoreId, next, committedRef.current).catch(() => {
          // Ignore transient persistence errors
        })
      }
    },
    [scoreId],
  )

  // Debounced autosave to SQLite (+ localStorage fallback)
  const isInitialMountRef = useRef(true)
  useEffect(() => {
    if (isInitialMountRef.current) {
      isInitialMountRef.current = false
      return
    }
    const t = window.setTimeout(() => {
      void persistScoreSnapshot(committedScore)
    }, 550)
    return () => {
      window.clearTimeout(t)
    }
  }, [committedScore, persistScoreSnapshot])

  const { title, subtitle, composer, tempo, voices, pageCount } = activeScore

  const updateActiveScore = useCallback(
    (updater: (prev: ScoreSnapshot) => ScoreSnapshot, recordHistory = true) => {
      if (draftRef.current && !viewingOriginal) {
        setAiDraft((prev) => {
          const base = prev ?? committedRef.current
          const next = updater(base)
          draftRef.current = next
          activeScoreRef.current = next
          return next
        })
      } else {
        setCommittedScore((prev) => {
          const next = updater(prev)
          if (next === prev) return prev
          if (recordHistory) {
            setUndoStack((s) => [...s.slice(-79), prev])
            setRedoStack([])
          }
          committedRef.current = next
          if (!draftRef.current || viewingOriginal) {
            activeScoreRef.current = next
          }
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
      setRedoStack((r) => [...r.slice(-79), committedRef.current])
      committedRef.current = restored
      if (!draftRef.current) activeScoreRef.current = restored
      setCommittedScore(restored)
      return prev.slice(0, -1)
    })
  }, [])

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev
      const restored = prev[prev.length - 1]
      setUndoStack((u) => [...u.slice(-79), committedRef.current])
      committedRef.current = restored
      if (!draftRef.current) activeScoreRef.current = restored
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
  const playheadCurrentRef = useRef<PlayheadState | null>(null)
  const playheadSubsRef = useRef<Set<(pos: PlayheadState | null) => void>>(new Set())
  const emitPlayhead = useCallback((pos: PlayheadState | null) => {
    playheadCurrentRef.current = pos
    for (const listener of playheadSubsRef.current) {
      listener(pos)
    }
  }, [])
  const playheadBus = useMemo<PlayheadBus>(
    () => ({
      subscribe: (listener) => {
        playheadSubsRef.current.add(listener)
        return () => {
          playheadSubsRef.current.delete(listener)
        }
      },
      getCurrent: () => playheadCurrentRef.current,
    }),
    [],
  )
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
  const [aiEverOpened, setAiEverOpened] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [focusedVoiceId, setFocusedVoiceId] = useState<string | null>(null)
  const [promptDialog, setPromptDialog] = useState<PromptDialogRequest | null>(null)
  const [toasts, setToasts] = useState<StudioToastItem[]>([])
  const fileImportRef = useRef<HTMLInputElement | null>(null)
  const fileMenuWrapRef = useRef<HTMLDivElement | null>(null)
  const toastIdRef = useRef(1)

  const pushToast = useCallback((message: string, kind: StudioToastItem['kind'] = 'info') => {
    const id = toastIdRef.current++
    setToasts((prev) => [...prev.slice(-2), { id, kind, message }])
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, 3600)
  }, [])

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  useEffect(() => {
    if (!fileMenuOpen) return
    const handleMouseDown = (e: MouseEvent) => {
      if (fileMenuWrapRef.current && !fileMenuWrapRef.current.contains(e.target as Node)) {
        setFileMenuOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFileMenuOpen(false)
    }
    window.addEventListener('mousedown', handleMouseDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('mousedown', handleMouseDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [fileMenuOpen])

  const primarySelection = selectedEvents[selectedEvents.length - 1] ?? null
  const primarySelectionRef = useRef<SelectedEventRef | null>(primarySelection)
  useEffect(() => {
    primarySelectionRef.current = primarySelection
  }, [primarySelection])
  const activeMeasureIdx = primarySelection?.measureIndex ?? 0
  const fallbackVoiceId =
    focusedVoiceId && voices.some((v) => v.id === focusedVoiceId)
      ? focusedVoiceId
      : (voices[0]?.id ?? 'voice-1')
  const activeVoiceId = primarySelection?.voiceId ?? fallbackVoiceId

  // Pre-slice selected events per system so selecting in system 0 never re-renders systems 1..N
  const selectedEventsBySystem = useMemo(() => {
    const map = new Map<number, SelectedEventRef[]>()
    for (const sel of selectedEvents) {
      const sysIdx = Math.floor(sel.measureIndex / MEASURE_COUNT)
      let arr = map.get(sysIdx)
      if (!arr) {
        arr = []
        map.set(sysIdx, arr)
      }
      arr.push(sel)
    }
    return map
  }, [selectedEvents])

  useEffect(() => {
    return () => {
      stopScorePlayback()
      midiMgrRef.current?.disconnect()
    }
  }, [])

  // Viewport pan & zoom (ref-driven transform for 0 React re-renders during pan/zoom)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  } | null>(null)
  const [isPanning, setIsPanning] = useState(false)

  const getCenteredView = useCallback((isSidebarVisible = true) => {
    const headerH = 102
    const sideW = isSidebarVisible && window.innerWidth > 900 ? 272 : 0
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

  const [initialCamera] = useState(() => getCenteredView(true))
  const cameraRef = useRef(initialCamera)
  const cameraRafRef = useRef<number | null>(null)
  const [zoomPercent, setZoomPercent] = useState(() =>
    Math.round(initialCamera.zoom * 100),
  )

  const flushCameraTransform = useCallback(() => {
    cameraRafRef.current = null
    const stage = stageRef.current
    if (!stage) return
    const cam = cameraRef.current
    stage.style.transform = `translate3d(${cam.x}px, ${cam.y}px, 0) scale(${cam.zoom})`
  }, [])

  const setCameraImperative = useCallback(
    (next: { x: number; y: number; zoom: number }, immediate = false) => {
      cameraRef.current = next
      const pct = Math.round(next.zoom * 100)
      setZoomPercent((prev) => (prev === pct ? prev : pct))
      if (immediate) {
        if (cameraRafRef.current !== null) {
          window.cancelAnimationFrame(cameraRafRef.current)
          cameraRafRef.current = null
        }
        flushCameraTransform()
      } else if (cameraRafRef.current === null) {
        cameraRafRef.current = window.requestAnimationFrame(flushCameraTransform)
      }
    },
    [flushCameraTransform],
  )

  useLayoutEffect(() => {
    flushCameraTransform()
    return () => {
      if (cameraRafRef.current !== null) {
        window.cancelAnimationFrame(cameraRafRef.current)
        cameraRafRef.current = null
      }
    }
  }, [flushCameraTransform])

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
      const currentScore = activeScoreRef.current
      const currentPrimary = primarySelectionRef.current
      const currentTempo = Number(currentScore.tempo) || 120
      const key = measureKey(voice.id, measureIndex, activeLayer)

      // Shift+click adds pitch to the currently selected note (chord building)
      if (
        shiftChord &&
        currentPrimary &&
        currentPrimary.key === key &&
        !inputRest
      ) {
        updateActiveScore((prev) => {
          const list = prev.measures[key] ?? []
          const nextList = list.map((ev) => {
            if (ev.id !== currentPrimary.eventId || ev.kind !== 'note') return ev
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
          getEffectiveClef(currentScore, voice.id, measureIndex),
          activeDuration,
          activeAccidental,
          currentTempo,
          inputDots,
          inputTuplet ?? false,
          {
            keySignature: getEffectiveKeySignature(currentScore, measureIndex),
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

      // Compute placement once and reuse its resulting snapshot
      const inserted = insertEventIntoScore(
        currentScore,
        voice.id,
        measureIndex,
        activeLayer,
        newEvent,
      )
      updateActiveScore((prev) =>
        prev === currentScore
          ? inserted.snapshot
          : insertEventIntoScore(prev, voice.id, measureIndex, activeLayer, newEvent).snapshot,
      )

      setSelectedEvents([
        {
          key: inserted.key,
          eventId: inserted.eventId,
          voiceId: voice.id,
          measureIndex: inserted.measureIndex,
          layer: activeLayer,
        },
      ])

      if (newEvent.kind === 'note') {
        playNote(
          newEvent.step,
          getEffectiveClef(inserted.snapshot, voice.id, inserted.measureIndex),
          newEvent.duration,
          newEvent.accidental,
          currentTempo,
          newEvent.dots ?? 0,
          newEvent.tuplet ?? false,
          {
            keySignature: getEffectiveKeySignature(inserted.snapshot, inserted.measureIndex),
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
      inputDots,
      inputRest,
      inputTuplet,
      updateActiveScore,
    ],
  )

  const handleSelectEvent = useCallback(
    (ref: SelectedEventRef, voice: Voice, event: ScoreEvent, e: React.MouseEvent) => {
      const currentScore = activeScoreRef.current
      const currentPrimary = primarySelectionRef.current
      const currentTempo = Number(currentScore.tempo) || 120

      if (e.ctrlKey || e.metaKey) {
        setSelectedEvents((prev) => {
          const exists = prev.some((s) => s.eventId === ref.eventId && s.key === ref.key)
          return exists
            ? prev.filter((s) => !(s.eventId === ref.eventId && s.key === ref.key))
            : [...prev, ref]
        })
      } else if (e.shiftKey && currentPrimary && currentPrimary.key === ref.key) {
        const list = currentScore.measures[ref.key] ?? []
        const i1 = list.findIndex((ev) => ev.id === currentPrimary.eventId)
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
        const clef = getEffectiveClef(currentScore, voice.id, ref.measureIndex)
        const ks = getEffectiveKeySignature(currentScore, ref.measureIndex)
        for (const pn of getEventNotes(event)) {
          playNote(
            pn.step,
            clef,
            event.duration,
            pn.accidental,
            currentTempo,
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
    [],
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
    if (!primarySelection) {
      pushToast('Seleziona prima una nota sullo spartito per inserire il testo.', 'info')
      return
    }
    setPromptDialog({
      title: 'Testo cantato (Lirica)',
      description: 'Inserisci una sillaba o parola. Aggiungi un trattino finale (es. "Al-") per legare la sillaba successiva.',
      placeholder: 'es. Al- oppure Doce',
      allowEmpty: true,
      confirmLabel: 'Applica testo',
      onConfirm: (raw) => {
        const trimmed = raw.trim()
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
      },
    })
  }, [mutateSelectedNotes, primarySelection, pushToast])

  const handlePromptChordSymbol = useCallback(() => {
    setPromptDialog({
      title: 'Sigla accordale',
      description: `Verrà inserita nella battuta ${activeMeasureIdx + 1}.`,
      placeholder: 'es. Cmaj7, G7/B, Am',
      confirmLabel: 'Aggiungi accordo',
      onConfirm: (raw) => {
        const trimmed = raw.trim()
        if (!trimmed) return
        updateActiveScore((prev) => {
          const mm = { ...(prev.measureMeta ?? {}) }
          const curr = { ...(mm[activeMeasureIdx] ?? {}) }
          const existing = curr.chordSymbols ?? []
          curr.chordSymbols = [...existing, { beatOffset: 0, text: trimmed }]
          mm[activeMeasureIdx] = curr
          return { ...prev, measureMeta: mm }
        })
      },
    })
  }, [activeMeasureIdx, updateActiveScore])

  const handlePromptExpression = useCallback(() => {
    setPromptDialog({
      title: 'Testo espressivo o tecnico',
      description: `Verrà inserito nella battuta ${activeMeasureIdx + 1} per la voce attiva.`,
      placeholder: 'es. dolce, pizz., arco, espressivo',
      confirmLabel: 'Aggiungi indicazione',
      onConfirm: (raw) => {
        const trimmed = raw.trim()
        if (!trimmed) return
        updateActiveScore((prev) => {
          const smm = { ...(prev.staffMeasureMeta ?? {}) }
          const k = measureKey(activeVoiceId, activeMeasureIdx)
          const curr = { ...(smm[k] ?? {}) }
          curr.expressionTexts = [...(curr.expressionTexts ?? []), { beatOffset: 0, text: trimmed }]
          smm[k] = curr
          return { ...prev, staffMeasureMeta: smm }
        })
      },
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
        onPlayheadChange: (pos) => emitPlayhead(pos),
        onEnded: () => {
          setIsPlaying(false)
          setPlayingMeasureIndex(null)
          emitPlayhead(null)
        },
      })
      setIsPlaying(res.started)
      return res
    },
    [countIn, emitPlayhead, loop, metronome, primarySelection?.measureIndex],
  )

  const handleStopPlayback = useCallback(() => {
    const stopped = stopScorePlayback()
    setIsPlaying(false)
    setPlayingMeasureIndex(null)
    emitPlayhead(null)
    return { stopped }
  }, [emitPlayhead])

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
          const currentScore = activeScoreRef.current
          const inserted = insertEventIntoScore(currentScore, targetVoice.id, activeMeasureIdx, activeLayer, ev)
          updateActiveScore((prev) =>
            prev === currentScore
              ? inserted.snapshot
              : insertEventIntoScore(prev, targetVoice.id, activeMeasureIdx, activeLayer, ev).snapshot,
          )
          setSelectedEvents([
            {
              key: inserted.key,
              eventId: inserted.eventId,
              voiceId: targetVoice.id,
              measureIndex: inserted.measureIndex,
              layer: activeLayer,
            },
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
        const targetVoiceId = primarySelection?.voiceId ?? activeVoiceId
        const startMeasure = primarySelection?.measureIndex ?? activeMeasureIdx
        const targetLayer = primarySelection?.layer ?? activeLayer
        const clones = clipboard.map((ev, i) => ({
          ...structuredClone(ev),
          id: `paste-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
        }))
        let lastSel: SelectedEventRef | null = null
        updateActiveScore((prev) => {
          let snap = prev
          let curM = startMeasure
          for (const ev of clones) {
            const res = insertEventIntoScore(snap, targetVoiceId, curM, targetLayer, ev)
            snap = res.snapshot
            curM = res.measureIndex
            lastSel = {
              key: res.key,
              eventId: res.eventId,
              voiceId: targetVoiceId,
              measureIndex: res.measureIndex,
              layer: targetLayer,
            }
          }
          return snap
        })
        if (lastSel) setSelectedEvents([lastSel])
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

  // Wheel pan & zoom (ref-driven, 0 React re-renders during pan)
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault()
      const prev = cameraRef.current
      if (e.shiftKey || (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey)) {
        const dx = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX
        setCameraImperative({
          ...prev,
          x: prev.x - dx,
          y: prev.y - (e.shiftKey ? 0 : e.deltaY),
        })
        return
      }
      const rect = el.getBoundingClientRect()
      const cursorX = e.clientX - rect.left
      const cursorY = e.clientY - rect.top
      const zoomFactor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.008 : 0.0014))
      const nextZoom = Math.min(8, Math.max(0.08, prev.zoom * zoomFactor))
      const scale = nextZoom / prev.zoom
      setCameraImperative({
        zoom: nextZoom,
        x: cursorX - (cursorX - prev.x) * scale,
        y: cursorY - (cursorY - prev.y) * scale,
      })
    }
    el.addEventListener('wheel', handleWheel, { passive: false })
    return () => el.removeEventListener('wheel', handleWheel)
  }, [setCameraImperative])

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
      originX: cameraRef.current.x,
      originY: cameraRef.current.y,
    }
    setIsPanning(true)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    setCameraImperative({
      zoom: cameraRef.current.zoom,
      x: drag.originX + (e.clientX - drag.startX),
      y: drag.originY + (e.clientY - drag.startY),
    })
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
    const prev = cameraRef.current
    const nextZoom = Math.min(8, Math.max(0.08, prev.zoom * factor))
    const scale = nextZoom / prev.zoom
    setCameraImperative(
      {
        zoom: nextZoom,
        x: cx - (cx - prev.x) * scale,
        y: cy - (cy - prev.y) * scale,
      },
      true,
    )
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

  // File Import / Export handlers (dynamic imports keep heavy parsers out of startup bundle)
  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const nameLower = file.name.toLowerCase()
      let loaded: ScoreSnapshot
      if (nameLower.endsWith('.json')) {
        loaded = deserializeScoreJson(await file.text())
      } else if (nameLower.endsWith('.mscz')) {
        const [{ importFromMsczBytes }, arrayBuf] = await Promise.all([
          import('../music/io/musescoreFile'),
          file.arrayBuffer(),
        ])
        loaded = await importFromMsczBytes(new Uint8Array(arrayBuf), file.name)
      } else if (nameLower.endsWith('.mscx')) {
        const [{ importFromMscxXml }, text] = await Promise.all([
          import('../music/io/musescoreFile'),
          file.text(),
        ])
        loaded = importFromMscxXml(text, file.name)
      } else if (nameLower.endsWith('.mxl')) {
        const [{ importFromMxlBytes }, arrayBuf] = await Promise.all([
          import('../music/io/musescoreFile'),
          file.arrayBuffer(),
        ])
        loaded = await importFromMxlBytes(new Uint8Array(arrayBuf))
      } else if (nameLower.endsWith('.xml') || nameLower.endsWith('.musicxml')) {
        const [{ importFromMusicXml }, text] = await Promise.all([
          import('../music/io/musicXml'),
          file.text(),
        ])
        loaded = importFromMusicXml(text)
      } else if (nameLower.endsWith('.mid') || nameLower.endsWith('.midi')) {
        const [{ importFromMidiBytes }, arrayBuf] = await Promise.all([
          import('../music/io/midiFile'),
          file.arrayBuffer(),
        ])
        loaded = importFromMidiBytes(new Uint8Array(arrayBuf), file.name)
      } else {
        pushToast(
          'Formato spartito non importabile direttamente. Usa .mscz, .mscx, .mxl, .musicxml, .mid o .ms2.json (oppure allegalo nella chat AI).',
          'error',
        )
        return
      }
      updateActiveScore(() => loaded)
      setSelectedEvents([])
      setFileMenuOpen(false)
      pushToast(`Importato "${file.name}"`, 'success')
    } catch (err) {
      pushToast(`Errore importazione: ${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }

  const safeSlug = (title || 'partitura').replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase()

  const handleExportWav = async () => {
    setExportingWav(true)
    setFileMenuOpen(false)
    try {
      const [{ encodeAudioBufferToWav }, audioBuf] = await Promise.all([
        import('../music/io/wavExport'),
        renderScoreToAudioBuffer(activeScore, 44100),
      ])
      const wavAb = encodeAudioBufferToWav(audioBuf)
      downloadBlob(new Blob([wavAb], { type: 'audio/wav' }), `${safeSlug}.wav`)
      pushToast(`Audio esportato: ${safeSlug}.wav`, 'success')
    } catch (err) {
      pushToast(`Errore export WAV: ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setExportingWav(false)
    }
  }

  const handleExportMusicXml = async () => {
    setFileMenuOpen(false)
    const { exportToMusicXml } = await import('../music/io/musicXml')
    downloadBlob(
      new Blob([exportToMusicXml(activeScore)], { type: 'application/xml' }),
      `${safeSlug}.musicxml`,
    )
    pushToast(`Esportato ${safeSlug}.musicxml`, 'success')
  }

  const handleExportMidi = async () => {
    setFileMenuOpen(false)
    const { exportToMidiBytes } = await import('../music/io/midiFile')
    const bytes = exportToMidiBytes(activeScore)
    downloadBlob(
      new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/midi' }),
      `${safeSlug}.mid`,
    )
    pushToast(`Esportato ${safeSlug}.mid`, 'success')
  }

  // AI Draft controls
  const handleConfirmDraft = useCallback(() => {
    if (!draftRef.current) return
    const previousCommitted = committedRef.current
    const nextCommitted = draftRef.current
    setUndoStack((prev) => [...prev.slice(-79), previousCommitted])
    setRedoStack([])
    committedRef.current = nextCommitted
    activeScoreRef.current = nextCommitted
    setCommittedScore(nextCommitted)
    draftRef.current = null
    setAiDraft(null)
    setViewingOriginal(false)
  }, [])

  const handleDiscardDraft = useCallback(() => {
    stopScorePlayback()
    setIsPlaying(false)
    setPlayingMeasureIndex(null)
    emitPlayhead(null)
    draftRef.current = null
    activeScoreRef.current = committedRef.current
    setAiDraft(null)
    setViewingOriginal(false)
  }, [emitPlayhead])

  const scoreController = useMemo<ScoreController>(
    () => ({
      getState: () => cloneSnapshot(draftRef.current ?? committedRef.current),
      mutateDraft: (updater) => {
        const base = cloneSnapshot(draftRef.current ?? committedRef.current)
        const next = migrateScoreSnapshot(updater(base))
        draftRef.current = next
        activeScoreRef.current = next
        setAiDraft(next)
        setViewingOriginal(false)
        return cloneSnapshot(next)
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
      className={`score-wrapper${sidebarOpen ? ' has-sidebar' : ''}${aiOpen ? ' has-ai-drawer' : ''}`}
      aria-label="Spartito musicale"
    >
      <input
        ref={fileImportRef}
        type="file"
        accept=".json,.mscz,.mscx,.mxl,.musicxml,.xml,.mid,.midi"
        style={{ display: 'none' }}
        onChange={handleFileImport}
      />

      {/* Top application bar */}
      <header className="studio-topbar">
        <div className="topbar-left">
          {onBackHome && (
            <button
              type="button"
              className="studio-icon-btn"
              onClick={() => {
                stopScorePlayback()
                void persistScoreSnapshot(committedRef.current).finally(() => {
                  onBackHome()
                })
              }}
              title="Torna alla Home (spartiti salvati)"
              aria-label="Torna alla Home"
            >
              <HomeIcon size={16} />
            </button>
          )}

          <button
            type="button"
            className={`studio-icon-btn${sidebarOpen ? ' is-active' : ''}`}
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? 'Nascondi pannello' : 'Mostra pannello'}
            aria-label="Attiva/disattiva pannello laterale"
            aria-pressed={sidebarOpen}
          >
            <SidebarIcon size={16} />
          </button>

          <div className="file-menu-wrap" ref={fileMenuWrapRef}>
            <button
              type="button"
              className={`studio-btn is-pill${fileMenuOpen ? ' is-active' : ''}`}
              onClick={() => setFileMenuOpen((v) => !v)}
              aria-expanded={fileMenuOpen}
              aria-haspopup="menu"
            >
              <FolderIcon size={14} />
              <span>File</span>
              <ChevronDownIcon size={13} className={`file-chevron${fileMenuOpen ? ' is-open' : ''}`} />
            </button>
            {fileMenuOpen && (
              <div className="file-dropdown" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFileMenuOpen(false)
                    if (onCreateNewScore) {
                      stopScorePlayback()
                      void persistScoreSnapshot(committedRef.current).finally(() => {
                        onCreateNewScore()
                      })
                    } else {
                      updateActiveScore(() => cloneSnapshot(INITIAL_SCORE))
                      setSelectedEvents([])
                      pushToast('Nuova partitura creata', 'info')
                    }
                  }}
                >
                  <FileNewIcon size={15} />
                  <span>Nuova partitura</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFileMenuOpen(false)
                    void persistScoreSnapshot(activeScoreRef.current, true).then(() => {
                      pushToast('Spartito salvato nella libreria', 'success')
                    })
                  }}
                >
                  <SaveIcon size={15} />
                  <span>Salva nella libreria</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => fileImportRef.current?.click()}
                >
                  <ImportIcon size={15} />
                  <span>Apri / Importa (.mscz, .mxl, MusicXML, MIDI, .ms2.json)…</span>
                </button>
                <hr />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    downloadBlob(
                      new Blob([serializeScoreJson(activeScore)], { type: 'application/json' }),
                      `${safeSlug}.ms2.json`,
                    )
                    setFileMenuOpen(false)
                    pushToast(`Esportato ${safeSlug}.ms2.json`, 'success')
                  }}
                >
                  <ExportIcon size={15} />
                  <span>Esporta (.ms2.json)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleExportMusicXml()}
                >
                  <ExportIcon size={15} />
                  <span>Esporta MusicXML (.musicxml)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleExportMidi()}
                >
                  <ExportIcon size={15} />
                  <span>Esporta MIDI (.mid)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportWav}
                  disabled={exportingWav}
                >
                  <AudioWaveIcon size={15} />
                  <span>{exportingWav ? 'Rendering WAV…' : 'Esporta Audio (.wav)'}</span>
                </button>
                <hr />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFileMenuOpen(false)
                    window.print()
                  }}
                >
                  <PrintIcon size={15} />
                  <span>Stampa / Esporta PDF…</span>
                </button>
              </div>
            )}
          </div>

          <div className="topbar-history-pill">
            <button
              type="button"
              className="studio-icon-btn"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Annulla (Ctrl+Z)"
              aria-label="Annulla"
            >
              <UndoIcon size={15} />
            </button>
            <button
              type="button"
              className="studio-icon-btn"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              title="Ripristina (Ctrl+Y)"
              aria-label="Ripristina"
            >
              <RedoIcon size={15} />
            </button>
          </div>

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
              className={`studio-btn is-pill playback-btn${isPlaying ? ' is-playing' : ''}`}
              onClick={() => (isPlaying ? handleStopPlayback() : handlePlayScore())}
              title={isPlaying ? 'Ferma (Spazio)' : 'Riproduci (Spazio)'}
              aria-pressed={isPlaying}
            >
              {isPlaying ? <StopIcon size={12} /> : <PlayIcon size={13} />}
              <span>{isPlaying ? 'Stop' : 'Play'}</span>
            </button>
            <button
              type="button"
              className={`studio-btn is-pill${mixerOpen ? ' is-active' : ''}`}
              onClick={() => setMixerOpen((v) => !v)}
              title="Apri Mixer, Strumenti GM, Metronomo e MIDI"
              aria-pressed={mixerOpen}
            >
              <MixerIcon size={14} />
              <span>Mixer</span>
            </button>
          </div>

          <span className="topbar-divider" aria-hidden="true" />

          <div className="topbar-group">
            <button
              type="button"
              className="studio-btn is-pill"
              onClick={() =>
                updateActiveScore((prev) => ({ ...prev, pageCount: prev.pageCount + 1 }))
              }
              title="Aggiungi pagina"
            >
              <PagePlusIcon size={14} />
              <span>Pagina</span>
            </button>
            {pageCount > 1 && (
              <button
                type="button"
                className="studio-icon-btn"
                onClick={() =>
                  updateActiveScore((prev) => ({
                    ...prev,
                    pageCount: Math.max(1, prev.pageCount - 1),
                  }))
                }
                title="Rimuovi ultima pagina"
                aria-label="Rimuovi ultima pagina"
              >
                <PageMinusIcon size={15} />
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
              <MinusIcon size={13} />
            </button>
            <button
              type="button"
              className="zoom-readout"
              onClick={() => setCameraImperative(getCenteredView(sidebarOpen), true)}
              title="Adatta pagina"
            >
              {zoomPercent}%
            </button>
            <button
              type="button"
              className="studio-icon-btn zoom-step"
              onClick={() => handleZoomStep(1.25)}
              aria-label="Ingrandisci"
            >
              <PlusIcon size={13} />
            </button>
          </div>

          <span className="topbar-divider" aria-hidden="true" />

          <button
            type="button"
            className={`studio-btn is-pill ai-toggle-btn${aiOpen ? ' is-active' : ''}`}
            onMouseEnter={() => void import('./AiDrawer')}
            onClick={() => {
              setAiEverOpened(true)
              setAiOpen((v) => !v)
            }}
            title="Apri assistente AI"
            aria-pressed={aiOpen}
          >
            <SparklesIcon size={14} />
            <span>{chatMessages.length > 0 ? `AI (${chatMessages.length})` : 'AI'}</span>
          </button>
        </div>
      </header>

      {/* Single-row docked note input toolbar */}
      <div className="studio-notebar" role="toolbar" aria-label="Tavolozza note">
        <div className="notebar-controls">
          <button
            type="button"
            className={`studio-btn is-pill note-mode-btn${noteInputMode ? ' is-active' : ''}`}
            onClick={() => setNoteInputMode((v) => !v)}
            title="Inserimento note (N) · Shift+Click o Shift+A..G per accordi"
            aria-pressed={noteInputMode}
          >
            <NoteInputIcon size={14} />
            <span>Note</span>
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
                  aria-label={`${meta.label}${inputRest ? ' (pausa)' : ''}`}
                  aria-pressed={isSelected}
                >
                  <NoteDurationIcon duration={dur} rest={inputRest} size={21} />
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
            title="Modalità Pausa (0)"
            aria-label="Modalità Pausa"
            aria-pressed={inputRest}
          >
            <NoteDurationIcon duration="quarter" rest size={19} />
          </button>

          <span className="palette-divider" aria-hidden="true" />

          <div className="tool-strip" aria-label="Punti e gruppi irregolari">
            <button
              type="button"
              className={`music-btn${inputDots === 1 ? ' is-active' : ''}`}
              onClick={() => {
                setInputDots((prev) => (prev === 1 ? 0 : 1))
                setNoteInputMode(true)
              }}
              title="Punto di valore (.)"
              aria-label="Punto di valore"
              aria-pressed={inputDots === 1}
            >
              <AugmentationDotIcon count={1} size={18} />
            </button>
            <button
              type="button"
              className={`music-btn${inputDots === 2 ? ' is-active' : ''}`}
              onClick={() => {
                setInputDots((prev) => (prev === 2 ? 0 : 2))
                setNoteInputMode(true)
              }}
              title="Doppio punto di valore"
              aria-label="Doppio punto di valore"
              aria-pressed={inputDots === 2}
            >
              <AugmentationDotIcon count={2} size={18} />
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
                  aria-pressed={active}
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
                  aria-label={meta.label}
                  aria-pressed={isSelected}
                >
                  <AccidentalIcon accidental={acc} size={18} />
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
                aria-pressed={activeLayer === l}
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
                className="studio-btn is-pill danger"
                onClick={handleDeleteSelected}
                title="Elimina selezione (Canc)"
              >
                <TrashIcon size={13} />
                <span>Elimina ({selectedEvents.length})</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Collapsible left voices + musical palettes sidebar */}
      {sidebarOpen && (
        <aside className="studio-sidebar" aria-label="Pannello voci e tavolozze">
          <div className="voices-section">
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
              {voices.map((voice, idx) => {
                const isActive = voice.id === activeVoiceId
                return (
                  <div
                    key={voice.id}
                    className={`voice-row${isActive ? ' is-active' : ''}`}
                    onClick={() => setFocusedVoiceId(voice.id)}
                  >
                    <button
                      type="button"
                      className={`voice-clef-toggle${voice.clef === 'treble8vb' ? ' is-8vb' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        handleToggleClef(voice.id)
                      }}
                      title={`${CLEF_META[voice.clef].label} (clicca per cambiare)`}
                    >
                      <span>{CLEF_META[voice.clef].glyph}</span>
                    </button>
                    <input
                      type="text"
                      className="voice-name-input"
                      value={voice.name}
                      placeholder={`Voce ${idx + 1}`}
                      onFocus={() => setFocusedVoiceId(voice.id)}
                      onChange={(e) => handleUpdateVoice(voice.id, { name: e.target.value })}
                      aria-label="Nome voce"
                    />
                    {(voice.muted || voice.solo) && (
                      <span className={`voice-state-pill${voice.muted ? ' is-muted' : ' is-solo'}`}>
                        {voice.muted ? 'M' : 'S'}
                      </span>
                    )}
                    {voices.length > 1 && (
                      <button
                        type="button"
                        className="voice-remove"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleRemoveVoice(voice.id)
                        }}
                        title="Rimuovi voce"
                        aria-label="Rimuovi voce"
                      >
                        <CloseIcon size={12} />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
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

      {mixerOpen && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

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
        <div ref={stageRef} className="canvas-stage">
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
                      const sysFirstM = globalSystemIndex * MEASURE_COUNT
                      const sysLastM = sysFirstM + MEASURE_COUNT - 1
                      const sysPlayingMeasure =
                        playingMeasureIndex !== null &&
                        playingMeasureIndex >= sysFirstM &&
                        playingMeasureIndex <= sysLastM
                          ? playingMeasureIndex
                          : null
                      const sysSelectedEvents =
                        selectedEventsBySystem.get(globalSystemIndex) ?? EMPTY_SELECTED_EVENTS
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
                          selectedEvents={sysSelectedEvents}
                          playingMeasureIndex={sysPlayingMeasure}
                          playheadBus={playheadBus}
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

      {(aiEverOpened || aiOpen) && (
        <Suspense fallback={null}>
          <AiDrawer
            open={aiOpen}
            onClose={() => setAiOpen(false)}
            scoreController={scoreController}
            messages={chatMessages}
            onMessagesChange={handleChatMessagesChange}
            hasDraft={aiDraft !== null}
            viewingOriginal={viewingOriginal}
            onToggleViewingOriginal={() => setViewingOriginal((v) => !v)}
            onConfirmDraft={handleConfirmDraft}
            onDiscardDraft={handleDiscardDraft}
            canUndoAi={undoStack.length > 0}
            onUndoAi={handleUndo}
          />
        </Suspense>
      )}

      {/* Floating bottom status pill */}
      <div
        className={`studio-status-pill${noteInputMode ? ' is-input-mode' : ''}`}
        aria-live="polite"
      >
        <span className="status-dot" aria-hidden="true" />
        <span className="status-main">
          {noteInputMode
            ? `Inserimento V${activeLayer} · Battuta ${activeMeasureIdx + 1}`
            : `Selezione · Battuta ${activeMeasureIdx + 1}`}
        </span>
        <span className="status-sep" aria-hidden="true">·</span>
        <span className="status-hint">
          {noteInputMode
            ? 'Shift+Click accordo · A–G note · Esc esci'
            : 'N scrivi · Spazio Play'}
        </span>
      </div>

      <StudioPromptModal
        request={promptDialog}
        onClose={() => setPromptDialog(null)}
      />

      <StudioToastStack toasts={toasts} onDismiss={dismissToast} />
    </section>
  )
}
