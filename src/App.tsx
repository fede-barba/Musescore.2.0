import { Suspense, lazy, useEffect, useState } from 'react'
import { MusicNotesBackground } from './components/MusicNotesBackground'
import {
  ArrowRightIcon,
  AudioWaveIcon,
  FileNewIcon,
  MusicBrandIcon,
  SparklesIcon,
} from './components/StudioIcons'
import { loadAutosave } from './music/io/nativeJson'
import './App.css'

const ScoreSheet = lazy(() =>
  import('./components/ScoreSheet').then((m) => ({ default: m.ScoreSheet })),
)

type ViewState = 'home' | 'leaving' | 'score'

function readSavedDraft() {
  const snap = loadAutosave()
  if (!snap) return null
  const hasNotes = Object.values(snap.measures).some((arr) => arr.length > 0)
  const hasCustomTitle = Boolean(snap.title && snap.title.trim() && snap.title !== 'Senza titolo')
  if (!hasNotes && !hasCustomTitle && snap.voices.length <= 1) return null
  return {
    title: snap.title?.trim() || 'Senza titolo',
    voicesCount: snap.voices.length,
  }
}

function App() {
  const [view, setView] = useState<ViewState>('home')
  const [startFresh, setStartFresh] = useState(false)
  const [savedDraft] = useState(readSavedDraft)

  useEffect(() => {
    if (view !== 'leaving') return
    const timer = window.setTimeout(() => setView('score'), 320)
    return () => window.clearTimeout(timer)
  }, [view])

  const prefetchScoreSheet = () => {
    void import('./components/ScoreSheet')
  }

  const handleEnterEditor = (fresh: boolean) => {
    if (view === 'home') {
      setStartFresh(fresh)
      prefetchScoreSheet()
      setView('leaving')
    }
  }

  return (
    <>
      {view !== 'score' && <MusicNotesBackground />}
      <main className="home">
        {view !== 'score' ? (
          <section
            className={`home-hero${view === 'leaving' ? ' is-leaving' : ''}`}
            aria-label="Benvenuto in MuseScore 2.0"
          >
            <div className="home-brand-orb" aria-hidden="true">
              <MusicBrandIcon size={28} />
            </div>

            <div className="home-copy">
              <span className="home-eyebrow">Studio di Notazione</span>
              <h1 className="home-title">MuseScore 2.0</h1>
              <p className="home-subtitle">
                Scrivi, ascolta e arrangia partiture in un ambiente moderno con sintesi offline e assistente AI integrato.
              </p>
            </div>

            <div className="home-actions">
              <button
                type="button"
                className="home-cta-primary"
                onMouseEnter={prefetchScoreSheet}
                onFocus={prefetchScoreSheet}
                onClick={() => handleEnterEditor(Boolean(savedDraft))}
                disabled={view === 'leaving'}
              >
                <FileNewIcon size={17} />
                <span>Nuova partitura</span>
                <ArrowRightIcon size={16} className="home-cta-arrow" />
              </button>

              {savedDraft && (
                <button
                  type="button"
                  className="home-cta-secondary"
                  onMouseEnter={prefetchScoreSheet}
                  onFocus={prefetchScoreSheet}
                  onClick={() => handleEnterEditor(false)}
                  disabled={view === 'leaving'}
                >
                  <span className="home-resume-dot" aria-hidden="true" />
                  <span className="home-resume-text">
                    Riprendi “{savedDraft.title}”
                  </span>
                </button>
              )}
            </div>

            <div className="home-pills" aria-hidden="true">
              <span className="home-pill">
                <AudioWaveIcon size={13} />
                SoundFont Offline
              </span>
              <span className="home-pill">MusicXML · MIDI · WAV</span>
              <span className="home-pill">
                <SparklesIcon size={13} />
                Assistente AI
              </span>
            </div>
          </section>
        ) : (
          <Suspense fallback={null}>
            <ScoreSheet startFresh={startFresh} />
          </Suspense>
        )}
      </main>
    </>
  )
}

export default App
