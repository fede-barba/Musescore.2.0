// Compatibility wrapper delegating to the upgraded src/music/audioEngine.ts
import {
  isScorePlaying,
  playMidiPreview,
  playNote,
  playPreviewSequence,
  playScoreSnapshot,
  preloadAudioEngine,
  renderScoreToAudioBuffer,
  stopScorePlayback,
} from '../music/audioEngine'
import { stepToMidi } from '../music/theory'
import { migrateScoreSnapshot, type ScoreEvent, type Voice } from '../music/types'

export {
  isScorePlaying,
  playMidiPreview,
  playNote,
  playPreviewSequence,
  playScoreSnapshot,
  preloadAudioEngine,
  renderScoreToAudioBuffer,
  stepToMidi,
  stopScorePlayback,
}

export interface ScorePlaybackParams {
  voices: Voice[]
  measures: Record<string, ScoreEvent[]>
  tempoBpm: number
  fromMeasure?: number
  toMeasure?: number
  voiceIds?: string[]
  onMeasureChange?: (measureIndex: number | null) => void
  onEnded?: () => void
}

export function playScoreSequence(params: ScorePlaybackParams) {
  const snapshot = migrateScoreSnapshot({
    title: '',
    subtitle: '',
    composer: '',
    tempo: String(params.tempoBpm || 120),
    pageCount: 1,
    voices: params.voices,
    measures: params.measures,
  })
  return playScoreSnapshot({
    snapshot,
    tempoBpm: params.tempoBpm,
    fromMeasure: params.fromMeasure,
    toMeasure: params.toMeasure,
    voiceIds: params.voiceIds,
    onMeasureChange: params.onMeasureChange,
    onEnded: params.onEnded,
  })
}
