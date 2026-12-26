import { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import type { AiMessage } from './components/aiClient'
import { MusicNotesBackground } from './components/MusicNotesBackground'
import {
  ArrowRightIcon,
  AudioWaveIcon,
  ChatBubbleIcon,
  FileNewIcon,
  MusicBrandIcon,
  SparklesIcon,
  TrashIcon,
} from './components/StudioIcons'
import type { ScoreSnapshot } from './music/types'
import {
  createScoreId,
  deleteSavedScore,
  getSavedScore,
  listSavedScores,
  migrateLegacyAutosaveIfNeeded,
  type ScoreSummary,
} from './storage/scoreDb'
import './App.css'

const ScoreSheet = lazy(() =>
  import('./components/ScoreSheet').then((m) => ({ default: m.ScoreSheet })),
)

type ViewState = 'home' | 'leaving' | 'score'

interface ActiveScoreSession {
  id: string
  snapshot?: ScoreSnapshot
  messages: AiMessage[]
  isExisting: boolean
}

function formatUpdatedAt(timestamp: number): string {
  if (!timestamp) return ''
  const date = new Date(timestamp)
  const now = new Date()
  const sameDay =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear()
  const timeStr = date.toLocaleTimeString('it-IT', {
    hour: '2-digit',
    minute: '2-digit',
  })
  if (sameDay) return `Oggi, ${timeStr}`
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const isYesterday =
    date.getDate() === yesterday.getDate() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getFullYear() === yesterday.getFullYear()
  if (isYesterday) return `Ieri, ${timeStr}`
  return date.toLocaleDateString('it-IT', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  })
}

function App() {
  const [view, setView] = useState<ViewState>('home')
  const [savedScores, setSavedScores] = useState<ScoreSummary[]>([])
  const [loadingScores, setLoadingScores] = useState(true)
  const [openingId, setOpeningId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [session, setSession] = useState<ActiveScoreSession | null>(null)

  const refreshScores = useCallback(async (runMigration = false) => {
    try {
      const list = runMigration
        ? await migrateLegacyAutosaveIfNeeded()
        : await listSavedScores()
      setSavedScores(list)
    } catch {
      setSavedScores([])
    } finally {
      setLoadingScores(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    void migrateLegacyAutosaveIfNeeded()
      .then((list) => {
        if (active) setSavedScores(list)
      })
      .catch(() => {
        if (active) setSavedScores([])
      })
      .finally(() => {
        if (active) setLoadingScores(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (view !== 'leaving') return
    const timer = window.setTimeout(() => setView('score'), 260)
    return () => window.clearTimeout(timer)
  }, [view])

  const prefetchScoreSheet = () => {
    void import('./components/ScoreSheet')
  }

  const handleCreateNew = () => {
    if (view === 'leaving') return
    setConfirmDeleteId(null)
    setSession({
      id: createScoreId(),
      snapshot: undefined,
      messages: [],
      isExisting: false,
    })
    prefetchScoreSheet()
    if (view === 'home') {
      setView('leaving')
    }
  }

  const handleOpenSaved = async (scoreId: string) => {
    if (view !== 'home' || openingId) return
    setConfirmDeleteId(null)
    setOpeningId(scoreId)
    prefetchScoreSheet()
    try {
      const record = await getSavedScore(scoreId)
      if (!record) {
        await refreshScores(false)
        return
      }
      setSession({
        id: record.summary.id,
        snapshot: record.snapshot,
        messages: record.messages,
        isExisting: true,
      })
      setView('leaving')
    } finally {
      setOpeningId(null)
    }
  }

  const handleDeleteSaved = async (scoreId: string) => {
    await deleteSavedScore(scoreId)
    setConfirmDeleteId(null)
    setSavedScores((prev) => prev.filter((s) => s.id !== scoreId))
  }

  const handleBackHome = useCallback(() => {
    setView('home')
    setConfirmDeleteId(null)
    void refreshScores(false)
  }, [refreshScores])

  const hasSaved = savedScores.length > 0

  return (
    <>
      {view !== 'score' && <MusicNotesBackground />}
      <main className={`home${hasSaved && view !== 'score' ? ' has-library' : ''}`}>
        {view !== 'score' ? (
          <div className={`home-shell${view === 'leaving' ? ' is-leaving' : ''}`}>
            <section
              className={`home-hero${hasSaved ? ' is-compact' : ''}`}
              aria-label="Benvenuto in MuseScore 2.0"
            >
              <div className="home-hero-top">
                <div className="home-brand-orb" aria-hidden="true">
                  <MusicBrandIcon size={26} />
                </div>

                <div className="home-copy">
                  <span className="home-eyebrow">Studio di Notazione</span>
                  <h1 className="home-title">MuseScore 2.0</h1>
                  <p className="home-subtitle">
                    Scrivi, ascolta e arrangia partiture con sintesi offline, archivio SQLite e assistente AI per ogni spartito.
                  </p>
                </div>
              </div>

              <div className="home-actions">
                <button
                  type="button"
                  className="home-cta-primary"
                  onMouseEnter={prefetchScoreSheet}
                  onFocus={prefetchScoreSheet}
                  onClick={handleCreateNew}
                  disabled={view === 'leaving'}
                >
                  <FileNewIcon size={17} />
                  <span>Nuova partitura</span>
                  <ArrowRightIcon size={16} className="home-cta-arrow" />
                </button>
              </div>

              {!hasSaved && (
                <div className="home-pills" aria-hidden="true">
                  <span className="home-pill">
                    <AudioWaveIcon size={13} />
                    SoundFont Offline
                  </span>
                  <span className="home-pill">Archivio SQLite</span>
                  <span className="home-pill">
                    <SparklesIcon size={13} />
                    Chat AI per spartito
                  </span>
                </div>
              )}
            </section>

            {!loadingScores && hasSaved && (
              <section className="home-library" aria-label="Spartiti salvati">
                <header className="home-library-header">
                  <div className="home-library-title-group">
                    <h2 className="home-library-title">I tuoi spartiti</h2>
                    <span className="home-library-count">
                      {savedScores.length} {savedScores.length === 1 ? 'spartito' : 'spartiti'}
                    </span>
                  </div>
                  <span className="home-library-hint">
                    Ogni spartito conserva la propria conversazione AI
                  </span>
                </header>

                <div className="home-scores-grid">
                  {savedScores.map((score) => {
                    const isDeleting = confirmDeleteId === score.id
                    const isOpening = openingId === score.id
                    return (
                      <article
                        key={score.id}
                        className={`home-score-card${isOpening ? ' is-opening' : ''}`}
                        onMouseEnter={prefetchScoreSheet}
                        onClick={() => {
                          if (!isDeleting) void handleOpenSaved(score.id)
                        }}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if ((e.key === 'Enter' || e.key === ' ') && !isDeleting) {
                            e.preventDefault()
                            void handleOpenSaved(score.id)
                          }
                        }}
                        aria-label={`Apri spartito ${score.title}`}
                      >
                        <div className="home-score-card-head">
                          <div className="home-score-heading">
                            <h3 className="home-score-title">{score.title}</h3>
                            {(score.composer || score.subtitle) && (
                              <p className="home-score-meta-line">
                                {[score.subtitle, score.composer].filter(Boolean).join(' · ')}
                              </p>
                            )}
                          </div>

                          <div
                            className="home-score-card-actions"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {isDeleting ? (
                              <div className="home-delete-confirm">
                                <button
                                  type="button"
                                  className="home-delete-yes"
                                  onClick={() => void handleDeleteSaved(score.id)}
                                >
                                  Elimina
                                </button>
                                <button
                                  type="button"
                                  className="home-delete-no"
                                  onClick={() => setConfirmDeleteId(null)}
                                >
                                  Annulla
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="home-score-delete-btn"
                                onClick={() => setConfirmDeleteId(score.id)}
                                title="Elimina spartito e conversazione"
                                aria-label={`Elimina ${score.title}`}
                              >
                                <TrashIcon size={14} />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="home-score-badges">
                          <span className="home-score-badge">
                            {score.voicesCount} {score.voicesCount === 1 ? 'voce' : 'voci'}
                          </span>
                          <span className="home-score-badge">
                            {score.nonEmptyMeasures > 0
                              ? `${score.nonEmptyMeasures} batt.`
                              : `${score.pageCount} pag.`}
                          </span>
                          <span className="home-score-badge">{score.tempo} BPM</span>
                          {score.messageCount > 0 && (
                            <span className="home-score-badge is-chat">
                              <ChatBubbleIcon size={11} />
                              {score.messageCount} {score.messageCount === 1 ? 'msg' : 'msg'}
                            </span>
                          )}
                        </div>

                        <footer className="home-score-footer">
                          <span className="home-score-date">
                            {formatUpdatedAt(score.updatedAt)}
                          </span>
                          <span className="home-score-open-hint">
                            {isOpening ? 'Apertura…' : 'Apri'}
                            <ArrowRightIcon size={13} />
                          </span>
                        </footer>
                      </article>
                    )
                  })}
                </div>
              </section>
            )}
          </div>
        ) : (
          session && (
            <Suspense fallback={null}>
              <ScoreSheet
                key={session.id}
                scoreId={session.id}
                initialSnapshot={session.snapshot}
                initialMessages={session.messages}
                isExistingScore={session.isExisting}
                onBackHome={handleBackHome}
                onCreateNewScore={handleCreateNew}
              />
            </Suspense>
          )
        )}
      </main>
    </>
  )
}

export default App
