import { migrateScoreSnapshot, type ScoreSnapshot } from '../types'

const AUTOSAVE_KEY = 'musescore2:autosave:v2'

export function serializeScoreJson(snapshot: ScoreSnapshot, pretty = true): string {
  const normalized = migrateScoreSnapshot(snapshot)
  return pretty ? JSON.stringify(normalized, null, 2) : JSON.stringify(normalized)
}

export function deserializeScoreJson(raw: string): ScoreSnapshot {
  const parsed = JSON.parse(raw) as ScoreSnapshot
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.voices)) {
    throw new Error('File .ms2.json non valido.')
  }
  return migrateScoreSnapshot(parsed)
}

export function saveAutosave(snapshot: ScoreSnapshot): void {
  try {
    if (typeof localStorage !== 'undefined') {
      // Live in-memory snapshots are already normalized; store compact JSON to minimize
      // main-thread serialization time and localStorage footprint.
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(snapshot))
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function loadAutosave(): ScoreSnapshot | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(AUTOSAVE_KEY)
    if (!raw) return null
    return deserializeScoreJson(raw)
  } catch {
    return null
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
