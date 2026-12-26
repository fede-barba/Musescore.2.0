import { invoke } from '@tauri-apps/api/core'
import {
  READ_ONLY_TOOL_NAMES,
  buildCompactScoreContext,
  executeScoreTool,
  getToolDefinitionsForMode,
  sanitizePlanQuestionBatch,
  sanitizeProposedPlan,
  sanitizeScoreEvent,
  type AiMode,
  type AiToolCall,
  type AiToolDefinition,
  type PlanQuestionBatch,
  type ProposedPlan,
  type ScoreController,
  type ScoreSnapshot,
} from './aiTools'
import type { ScoreEvent } from './scoreTypes'
import type { VideoFrame } from './videoFrames'

export type { AiMode, PlanQuestionBatch, ProposedPlan }

export const DEFAULT_API_BASE_URL = 'https://amr-link.open-design.ai/v1'
const API_KEY_STORAGE_KEY = 'musescore2:openai_api_key'
const API_BASE_URL_STORAGE_KEY = 'musescore2:openai_base_url'

export function getStoredApiKey(): string {
  if (typeof window === 'undefined') return ''
  try {
    return (window.localStorage.getItem(API_KEY_STORAGE_KEY) || '').trim()
  } catch {
    return ''
  }
}

export function setStoredApiKey(key: string): void {
  if (typeof window === 'undefined') return
  try {
    const trimmed = key.trim()
    if (trimmed) {
      window.localStorage.setItem(API_KEY_STORAGE_KEY, trimmed)
    } else {
      window.localStorage.removeItem(API_KEY_STORAGE_KEY)
    }
  } catch {
    // ignore storage errors
  }
}

export function getStoredApiBaseUrl(): string {
  if (typeof window === 'undefined') return ''
  try {
    return (window.localStorage.getItem(API_BASE_URL_STORAGE_KEY) || '').trim()
  } catch {
    return ''
  }
}

export function setStoredApiBaseUrl(url: string): void {
  if (typeof window === 'undefined') return
  try {
    const trimmed = url.trim().replace(/\/+$/, '')
    if (trimmed && trimmed !== DEFAULT_API_BASE_URL) {
      window.localStorage.setItem(API_BASE_URL_STORAGE_KEY, trimmed)
    } else {
      window.localStorage.removeItem(API_BASE_URL_STORAGE_KEY)
    }
  } catch {
    // ignore storage errors
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export type AiProvider = 'chatgpt-codex' | 'openai-api'

export interface AiAttachment {
  id: string
  kind: 'image' | 'video' | 'pdf' | 'file'
  name: string
  size: number
  mimeType: string
  /** Image data URL or first video/PDF page preview */
  previewUrl?: string
  dataUrl?: string
  frames?: VideoFrame[]
  durationSec?: number
  totalPages?: number
  textContent?: string
  truncated?: boolean
}

export interface ScorePatchEdit {
  voiceId: string
  measureIndex: number
  mode: 'replace' | 'append'
  events: ScoreEvent[]
}

export interface ScorePatch {
  summary: string
  edits: ScorePatchEdit[]
}

export interface AiToolExecutionLog {
  id: string
  name: string
  arguments: Record<string, unknown>
  status: 'running' | 'ok' | 'error'
  mutated?: boolean
  result?: Record<string, unknown>
  durationMs?: number
}

export interface AiMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  mode?: AiMode
  attachments?: AiAttachment[]
  toolLogs?: AiToolExecutionLog[]
  planQuestions?: PlanQuestionBatch & {
    answered?: boolean
    answers?: Record<string, string>
  }
  proposedPlan?: ProposedPlan & {
    status: 'pending' | 'approved'
  }
  patch?: ScorePatch
  applied?: boolean
  createdAt: number
}

export interface AiStatus {
  codexInstalled: boolean
  codexVersion?: string
  codexLoggedIn: boolean
  codexStatusText?: string
  apiKeyConfigured: boolean
  apiBaseUrl: string
}

export type ScoreContextSnapshot = ScoreSnapshot

export interface ReasoningLevel {
  effort: string
  description: string
}

export interface AiModelInfo {
  id: string
  label: string
  defaultReasoningEffort: string
  reasoningEfforts: ReasoningLevel[]
}

export interface WireMessage {
  role: 'user' | 'assistant' | 'tool'
  content: string
  attachments?: Array<{
    kind: 'image' | 'video' | 'pdf' | 'file'
    name: string
    dataUrl?: string
    frames?: Array<{ timestampLabel: string; dataUrl: string }>
    textContent?: string
    truncated?: boolean
    durationSec?: number
  }>
  toolCalls?: AiToolCall[]
  toolCallId?: string
  toolName?: string
}

interface RawAiStepResponse {
  reply?: string
  toolCalls?: AiToolCall[]
  error?: string
}

const DEFAULT_REASONING_LEVELS: ReasoningLevel[] = [
  { effort: 'low', description: 'Risposte rapide con ragionamento leggero' },
  { effort: 'medium', description: 'Equilibrio tra velocità e profondità' },
  { effort: 'high', description: 'Ragionamento più profondo per compiti complessi' },
]

export const FALLBACK_MODELS: Record<AiProvider, AiModelInfo[]> = {
  'chatgpt-codex': ['gpt-5-codex', 'gpt-5', 'gpt-4.1', 'gpt-4o', 'o4-mini'].map((id) => ({
    id,
    label: id,
    defaultReasoningEffort: 'low',
    reasoningEfforts: DEFAULT_REASONING_LEVELS,
  })),
  'openai-api': [
    'deepseek-v4.1-flash-1214',
    'kimi-k3.2-flash-eco',
    'gpt-4.1',
    'gpt-4.1-mini',
    'gpt-4o',
    'gpt-4o-mini',
    'o4-mini',
  ].map((id) => ({
    id,
    label: id,
    defaultReasoningEffort: 'low',
    reasoningEfforts: id.startsWith('o') ? DEFAULT_REASONING_LEVELS : [],
  })),
}

export const MAX_AGENT_STEPS = 8

export function validateScorePatch(raw: unknown): ScorePatch | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const rawEdits = obj.edits
  if (!Array.isArray(rawEdits) || rawEdits.length === 0) return null

  const edits: ScorePatchEdit[] = []
  for (const item of rawEdits) {
    if (!item || typeof item !== 'object') continue
    const e = item as Record<string, unknown>
    if (typeof e.voiceId !== 'string' || !e.voiceId.trim()) continue
    const measureIndex = Number(e.measureIndex)
    if (!Number.isInteger(measureIndex) || measureIndex < 0) continue
    const mode = e.mode === 'append' ? 'append' : 'replace'
    if (!Array.isArray(e.events)) continue
    const events = e.events
      .map(sanitizeScoreEvent)
      .filter((ev): ev is ScoreEvent => ev !== null)
    if (events.length === 0) continue
    edits.push({ voiceId: e.voiceId, measureIndex, mode, events })
  }

  if (edits.length === 0) return null
  return {
    summary:
      typeof obj.summary === 'string' && obj.summary.trim()
        ? obj.summary.trim()
        : `${edits.length} battute proposte`,
    edits,
  }
}

export function extractPatchFromReply(reply: string): {
  cleanReply: string
  patch: ScorePatch | null
} {
  const match = reply.match(/```(?:score-patch|json)\s*([\s\S]*?)```/i)
  if (!match) {
    return { cleanReply: reply.trim(), patch: null }
  }
  try {
    const parsed = JSON.parse(match[1])
    const patch = validateScorePatch(parsed)
    if (!patch) return { cleanReply: reply.trim(), patch: null }
    const cleanReply = reply.replace(match[0], '').trim()
    return { cleanReply: cleanReply || patch.summary, patch }
  } catch {
    return { cleanReply: reply.trim(), patch: null }
  }
}

export async function fetchAiStatus(): Promise<AiStatus> {
  if (isTauriRuntime()) {
    return invoke<AiStatus>('ai_status')
  }
  const res = await fetch('/api/ai/status')
  if (!res.ok) {
    throw new Error('Bridge AI locale non disponibile')
  }
  return res.json() as Promise<AiStatus>
}

export async function connectChatGptCodex(): Promise<{
  ok: boolean
  message: string
}> {
  if (isTauriRuntime()) {
    return invoke<{ ok: boolean; message: string }>('ai_connect')
  }
  const res = await fetch('/api/ai/connect', { method: 'POST' })
  const data = (await res.json()) as { ok: boolean; message: string }
  return data
}

export async function fetchAiModels(provider: AiProvider): Promise<AiModelInfo[]> {
  if (isTauriRuntime()) {
    try {
      const list = await invoke<AiModelInfo[]>('ai_models', { provider })
      return list.length > 0 ? list : FALLBACK_MODELS[provider]
    } catch {
      return FALLBACK_MODELS[provider]
    }
  }
  try {
    const headers: Record<string, string> = {}
    if (provider === 'openai-api') {
      const storedKey = getStoredApiKey()
      const storedBaseUrl = getStoredApiBaseUrl()
      if (storedKey) headers['x-openai-api-key'] = storedKey
      if (storedBaseUrl) headers['x-openai-base-url'] = storedBaseUrl
    }
    const res = await fetch(`/api/ai/models?provider=${encodeURIComponent(provider)}`, {
      headers,
    })
    if (!res.ok) return FALLBACK_MODELS[provider]
    const data = (await res.json()) as {
      models?: string[]
      modelInfos?: AiModelInfo[]
    }
    if (Array.isArray(data.modelInfos) && data.modelInfos.length > 0) {
      return data.modelInfos
    }
    if (Array.isArray(data.models) && data.models.length > 0) {
      return data.models.map((id) => ({
        id,
        label: id,
        defaultReasoningEffort: 'medium',
        reasoningEfforts: provider === 'chatgpt-codex' ? DEFAULT_REASONING_LEVELS : [],
      }))
    }
    return FALLBACK_MODELS[provider]
  } catch {
    return FALLBACK_MODELS[provider]
  }
}

async function sendAiStep(
  payload: {
    provider: AiProvider
    model: string
    reasoningEffort?: string
    mode: AiMode
    messages: WireMessage[]
    scoreContext?: Record<string, unknown>
    tools: AiToolDefinition[]
  },
  signal?: AbortSignal,
): Promise<{ reply: string; toolCalls: AiToolCall[] }> {
  if (signal?.aborted) {
    throw new DOMException('Operazione interrotta', 'AbortError')
  }

  const storedKey = payload.provider === 'openai-api' ? getStoredApiKey() : ''
  const storedBaseUrl = payload.provider === 'openai-api' ? getStoredApiBaseUrl() : ''
  const wirePayload = {
    ...payload,
    ...(storedKey ? { apiKey: storedKey } : {}),
    ...(storedBaseUrl ? { apiBaseUrl: storedBaseUrl } : {}),
  }

  if (isTauriRuntime()) {
    try {
      const data = await invoke<RawAiStepResponse>('ai_chat', { payload: wirePayload })
      return {
        reply: (data.reply || '').trim(),
        toolCalls: Array.isArray(data.toolCalls) ? data.toolCalls : [],
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'string'
            ? err
            : JSON.stringify(err) || 'Errore AI Tauri'
      throw new Error(msg)
    }
  }

  const res = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(wirePayload),
    signal,
  })
  const data = (await res.json()) as RawAiStepResponse
  if (!res.ok) {
    throw new Error(data.error || `Errore AI (${res.status})`)
  }
  return {
    reply: (data.reply || '').trim(),
    toolCalls: Array.isArray(data.toolCalls) ? data.toolCalls : [],
  }
}

export async function runAiAgentTurn(params: {
  provider: AiProvider
  model: string
  reasoningEffort?: string
  mode?: AiMode
  history: WireMessage[]
  controller: ScoreController
  signal?: AbortSignal
  maxSteps?: number
  onToolLogsChange?: (logs: AiToolExecutionLog[], step: number) => void
}): Promise<{
  reply: string
  toolLogs: AiToolExecutionLog[]
  mutated: boolean
  planQuestions?: PlanQuestionBatch
  proposedPlan?: ProposedPlan
  stoppedByUser?: boolean
  hitStepLimit?: boolean
}> {
  const mode: AiMode = params.mode ?? 'execute'
  const tools = getToolDefinitionsForMode(mode)
  const maxSteps = params.maxSteps ?? MAX_AGENT_STEPS
  const workingMessages: WireMessage[] = [...params.history]
  const toolLogs: AiToolExecutionLog[] = []
  let anyMutated = false
  // Snapshot compact context once at turn start for stable prompt prefix caching across steps
  const initialCompactContext = buildCompactScoreContext(params.controller.getState())

  for (let step = 1; step <= maxSteps; step++) {
    if (params.signal?.aborted) {
      return {
        reply: 'Operazione interrotta dall’utente.',
        toolLogs,
        mutated: anyMutated,
        stoppedByUser: true,
      }
    }

    params.onToolLogsChange?.([...toolLogs], step)

    // Keep the user turn's score context stable so OpenAI/DeepSeek/Kimi prefix cache hits on steps 2..N;
    // Codex ephemeral exec runs statelessly per step, so pass current compact context on each step.
    const stepScoreContext =
      params.provider === 'chatgpt-codex'
        ? step === 1
          ? initialCompactContext
          : buildCompactScoreContext(params.controller.getState())
        : initialCompactContext

    const response = await sendAiStep(
      {
        provider: params.provider,
        model: params.model,
        reasoningEffort: params.reasoningEffort,
        mode,
        messages: workingMessages,
        scoreContext: stepScoreContext,
        tools,
      },
      params.signal,
    )

    if (params.signal?.aborted) {
      return {
        reply: 'Operazione interrotta dall’utente.',
        toolLogs,
        mutated: anyMutated,
        stoppedByUser: true,
      }
    }

    if (response.toolCalls.length === 0) {
      // Fallback: if a model returned a legacy ```score-patch``` block, apply it into draft (only in execute mode)
      if (mode === 'execute') {
        const { cleanReply, patch } = extractPatchFromReply(response.reply)
        if (patch && patch.edits.length > 0) {
          const t0 = performance.now()
          const execRes = executeScoreTool(
            'write_measures',
            { edits: patch.edits },
            params.controller,
          )
          if (execRes.mutated) anyMutated = true
          toolLogs.push({
            id: `legacy-${Date.now()}`,
            name: 'write_measures',
            arguments: { edits: patch.edits },
            status: execRes.ok ? 'ok' : 'error',
            mutated: execRes.mutated,
            result: execRes.data,
            durationMs: Math.round(performance.now() - t0),
          })
          params.onToolLogsChange?.([...toolLogs], step)
        }

        return {
          reply: cleanReply || (anyMutated ? 'Ho aggiornato la bozza dello spartito.' : 'Fatto.'),
          toolLogs,
          mutated: anyMutated,
        }
      }

      return {
        reply: response.reply || 'Pronto a pianificare. Dimmi cosa desideri.',
        toolLogs,
        mutated: false,
      }
    }

    // Intercept interactive Plan UI tools before executing any other tool calls
    if (mode === 'plan') {
      const askCall = response.toolCalls.find((tc) => tc.name === 'ask_plan_questions')
      if (askCall) {
        const batch = sanitizePlanQuestionBatch(askCall.arguments)
        if (batch) {
          return {
            reply: response.reply || batch.intro || '',
            toolLogs,
            mutated: false,
            planQuestions: batch,
          }
        }
      }
      const planCall = response.toolCalls.find((tc) => tc.name === 'propose_plan')
      if (planCall) {
        const plan = sanitizeProposedPlan(planCall.arguments)
        if (plan) {
          return {
            reply: response.reply || '',
            toolLogs,
            mutated: false,
            proposedPlan: plan,
          }
        }
      }
    }

    // Record assistant tool_calls turn
    workingMessages.push({
      role: 'assistant',
      content: response.reply,
      toolCalls: response.toolCalls,
    })

    // Execute every tool call in order against the live draft controller
    for (const tc of response.toolCalls) {
      const logEntry: AiToolExecutionLog = {
        id: tc.id,
        name: tc.name,
        arguments: tc.arguments ?? {},
        status: 'running',
      }
      toolLogs.push(logEntry)
      params.onToolLogsChange?.([...toolLogs], step)

      const t0 = performance.now()
      const execRes =
        mode === 'plan' && !READ_ONLY_TOOL_NAMES.has(tc.name)
          ? {
              ok: false,
              mutated: false,
              data: {
                error:
                  'In modalità Plan non puoi modificare lo spartito. Usa `ask_plan_questions` o `propose_plan`.',
              },
            }
          : executeScoreTool(tc.name, tc.arguments ?? {}, params.controller)
      const durationMs = Math.round(performance.now() - t0)

      if (execRes.mutated) anyMutated = true
      logEntry.status = execRes.ok ? 'ok' : 'error'
      logEntry.mutated = execRes.mutated
      logEntry.result = execRes.data
      logEntry.durationMs = durationMs
      params.onToolLogsChange?.([...toolLogs], step)

      workingMessages.push({
        role: 'tool',
        toolCallId: tc.id,
        toolName: tc.name,
        content: JSON.stringify(execRes.data),
      })
    }
  }

  return {
    reply:
      'Ho raggiunto il limite massimo di 8 passaggi automatici. Controlla l’anteprima sullo spartito e dimmi se vuoi continuare o confermare.',
    toolLogs,
    mutated: anyMutated,
    hitStepLimit: true,
  }
}
