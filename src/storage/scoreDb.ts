import { invoke } from '@tauri-apps/api/core'
import { isTauriRuntime, type AiAttachment, type AiMessage } from '../components/aiClient'
import { loadAutosave } from '../music/io/nativeJson'
import { migrateScoreSnapshot, type ScoreSnapshot } from '../music/types'

export interface ScoreSummary {
  id: string
  title: string
  subtitle: string
  composer: string
  tempo: string
  voicesCount: number
  pageCount: number
  nonEmptyMeasures: number
  messageCount: number
  createdAt: number
  updatedAt: number
}

export interface ScoreRecord {
  summary: ScoreSummary
  snapshot: ScoreSnapshot
  messages: AiMessage[]
}

const LEGACY_MIGRATION_FLAG = 'musescore2:sqlite_migrated:v1'
const FALLBACK_STORAGE_KEY = 'musescore2:fallback_library:v1'

export function createScoreId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `score-${crypto.randomUUID()}`
  }
  return `score-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function isMeaningfulScore(snapshot: ScoreSnapshot): boolean {
  const hasNotes = Object.values(snapshot.measures).some((arr) => arr.length > 0)
  const hasCustomTitle = Boolean(
    snapshot.title && snapshot.title.trim() && snapshot.title.trim() !== 'Senza titolo',
  )
  const hasCustomSubtitle = Boolean(snapshot.subtitle && snapshot.subtitle.trim())
  const hasCustomComposer = Boolean(
    snapshot.composer &&
      snapshot.composer.trim() &&
      snapshot.composer.trim() !== 'Compositore',
  )
  return (
    hasNotes ||
    hasCustomTitle ||
    hasCustomSubtitle ||
    hasCustomComposer ||
    snapshot.voices.length > 1 ||
    snapshot.pageCount > 1
  )
}

/**
 * Keeps persisted SQLite messages compact and fast by removing large raw base64
 * video/PDF frames while preserving attachment metadata and small thumbnails.
 */
export function serializeMessagesForStorage(messages: AiMessage[]): AiMessage[] {
  return messages.map((msg) => {
    if (!msg.attachments || msg.attachments.length === 0) return msg
    const slimAttachments: AiAttachment[] = msg.attachments.map((att) => {
      const keepPreview =
        att.previewUrl && att.previewUrl.length <= 80_000 ? att.previewUrl : undefined
      const keepText =
        att.textContent && att.textContent.length <= 24_000
          ? att.textContent
          : att.textContent
            ? att.textContent.slice(0, 24_000)
            : undefined
      return {
        id: att.id,
        kind: att.kind,
        name: att.name,
        size: att.size,
        mimeType: att.mimeType,
        ...(keepPreview ? { previewUrl: keepPreview } : {}),
        ...(att.durationSec !== undefined ? { durationSec: att.durationSec } : {}),
        ...(att.totalPages !== undefined ? { totalPages: att.totalPages } : {}),
        ...(keepText ? { textContent: keepText } : {}),
        ...(att.truncated ? { truncated: true } : {}),
      }
    })
    return { ...msg, attachments: slimAttachments }
  })
}

// LocalStorage fallback only if neither Tauri nor Vite dev SQLite bridge is reachable.
interface FallbackStore {
  scores: Record<string, ScoreRecord>
}

function readFallbackStore(): FallbackStore {
  try {
    const raw = window.localStorage.getItem(FALLBACK_STORAGE_KEY)
    if (!raw) return { scores: {} }
    const parsed = JSON.parse(raw) as FallbackStore
    return parsed && typeof parsed.scores === 'object' ? parsed : { scores: {} }
  } catch {
    return { scores: {} }
  }
}

function writeFallbackStore(store: FallbackStore): void {
  try {
    window.localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(store))
  } catch {
    // ignore storage quota errors
  }
}

function summarizeSnapshot(
  id: string,
  snapshot: ScoreSnapshot,
  messageCount: number,
  createdAt: number,
  updatedAt: number,
): ScoreSummary {
  const nonEmptyMeasures = Object.values(snapshot.measures).filter(
    (arr) => Array.isArray(arr) && arr.length > 0,
  ).length
  return {
    id,
    title: snapshot.title?.trim() || 'Senza titolo',
    subtitle: snapshot.subtitle?.trim() || '',
    composer: snapshot.composer?.trim() || '',
    tempo: String(snapshot.tempo || '120'),
    voicesCount: Math.max(1, snapshot.voices.length),
    pageCount: Math.max(1, snapshot.pageCount || 1),
    nonEmptyMeasures,
    messageCount,
    createdAt,
    updatedAt,
  }
}

export async function listSavedScores(): Promise<ScoreSummary[]> {
  if (isTauriRuntime()) {
    return invoke<ScoreSummary[]>('db_list_scores')
  }
  try {
    const res = await fetch('/api/db/scores')
    if (res.ok) {
      return (await res.json()) as ScoreSummary[]
    }
  } catch {
    // fallback below
  }
  const store = readFallbackStore()
  return Object.values(store.scores)
    .map((r) => r.summary)
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getSavedScore(id: string): Promise<ScoreRecord | null> {
  if (isTauriRuntime()) {
    const record = await invoke<ScoreRecord | null>('db_get_score', { id })
    if (!record) return null
    return {
      ...record,
      snapshot: migrateScoreSnapshot(record.snapshot),
      messages: Array.isArray(record.messages) ? record.messages : [],
    }
  }
  try {
    const res = await fetch(`/api/db/score?id=${encodeURIComponent(id)}`)
    if (res.status === 404) return null
    if (res.ok) {
      const record = (await res.json()) as ScoreRecord
      return {
        ...record,
        snapshot: migrateScoreSnapshot(record.snapshot),
        messages: Array.isArray(record.messages) ? record.messages : [],
      }
    }
  } catch {
    // fallback below
  }
  const store = readFallbackStore()
  const found = store.scores[id]
  if (!found) return null
  return {
    ...found,
    snapshot: migrateScoreSnapshot(found.snapshot),
    messages: Array.isArray(found.messages) ? found.messages : [],
  }
}

export async function saveScoreToDb(
  id: string,
  snapshot: ScoreSnapshot,
  createdAt?: number,
): Promise<ScoreSummary> {
  const normalized = migrateScoreSnapshot(snapshot)
  if (isTauriRuntime()) {
    return invoke<ScoreSummary>('db_save_score', {
      input: { id, snapshot: normalized, createdAt },
    })
  }
  try {
    const res = await fetch('/api/db/scores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, snapshot: normalized, createdAt }),
    })
    if (res.ok) {
      return (await res.json()) as ScoreSummary
    }
  } catch {
    // fallback below
  }
  const store = readFallbackStore()
  const existing = store.scores[id]
  const now = Date.now()
  const messages = existing?.messages ?? []
  const summary = summarizeSnapshot(
    id,
    normalized,
    messages.length,
    existing?.summary.createdAt ?? createdAt ?? now,
    now,
  )
  store.scores[id] = { summary, snapshot: normalized, messages }
  writeFallbackStore(store)
  return summary
}

export async function saveScoreMessagesToDb(
  scoreId: string,
  messages: AiMessage[],
  snapshot?: ScoreSnapshot,
): Promise<void> {
  const slimMessages = serializeMessagesForStorage(messages)
  const normalizedSnapshot = snapshot ? migrateScoreSnapshot(snapshot) : undefined

  if (isTauriRuntime()) {
    await invoke('db_save_messages', {
      input: {
        scoreId,
        messages: slimMessages,
        ...(normalizedSnapshot ? { snapshot: normalizedSnapshot } : {}),
      },
    })
    return
  }
  try {
    const res = await fetch('/api/db/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scoreId,
        messages: slimMessages,
        ...(normalizedSnapshot ? { snapshot: normalizedSnapshot } : {}),
      }),
    })
    if (res.ok) return
  } catch {
    // fallback below
  }
  const store = readFallbackStore()
  const now = Date.now()
  const existing = store.scores[scoreId]
  const snap = normalizedSnapshot ?? existing?.snapshot
  if (!snap) return
  const summary = summarizeSnapshot(
    scoreId,
    snap,
    slimMessages.length,
    existing?.summary.createdAt ?? now,
    now,
  )
  store.scores[scoreId] = { summary, snapshot: snap, messages: slimMessages }
  writeFallbackStore(store)
}

export async function deleteSavedScore(id: string): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>('db_delete_score', { id })
  }
  try {
    const res = await fetch(`/api/db/score?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
    if (res.ok) {
      const data = (await res.json()) as { deleted?: boolean }
      return Boolean(data.deleted)
    }
  } catch {
    // fallback below
  }
  const store = readFallbackStore()
  if (!(id in store.scores)) return false
  delete store.scores[id]
  writeFallbackStore(store)
  return true
}

/**
 * One-time migration of a legacy localStorage autosave into SQLite if the
 * database has no saved scores yet.
 */
export async function migrateLegacyAutosaveIfNeeded(): Promise<ScoreSummary[]> {
  const existing = await listSavedScores()
  if (existing.length > 0) return existing
  if (typeof window === 'undefined') return existing
  try {
    if (window.localStorage.getItem(LEGACY_MIGRATION_FLAG)) return existing
    const legacy = loadAutosave()
    window.localStorage.setItem(LEGACY_MIGRATION_FLAG, '1')
    if (legacy && isMeaningfulScore(legacy)) {
      const saved = await saveScoreToDb(createScoreId(), legacy)
      return [saved]
    }
  } catch {
    // ignore migration errors
  }
  return existing
}
