import { useEffect, useState } from 'react'
import { MusicNotesBackground } from './components/MusicNotesBackground'
import { ScoreSheet } from './components/ScoreSheet'
import './App.css'

type ViewState = 'home' | 'leaving' | 'score'

function App() {
  const [view, setView] = useState<ViewState>('home')

  useEffect(() => {
    if (view !== 'leaving') return
    const timer = window.setTimeout(() => setView('score'), 360)
    return () => window.clearTimeout(timer)
  }, [view])

  const handleNewScore = () => {
    if (view === 'home') {
      setView('leaving')
    }
  }

  return (
    <>
      {view !== 'score' && <MusicNotesBackground />}
      <main className="home">
        {view !== 'score' ? (
          <button
            type="button"
            className={`new-score-button${view === 'leaving' ? ' is-leaving' : ''}`}
            onClick={handleNewScore}
            disabled={view === 'leaving'}
          >
            nuova partitura
          </button>
        ) : (
          <ScoreSheet />
        )}
      </main>
    </>
  )
}

export default App
