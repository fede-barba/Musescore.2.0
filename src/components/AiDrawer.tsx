import { useEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_API_BASE_URL,
  connectChatGptCodex,
  fetchAiModels,
  fetchAiStatus,
  getStoredApiBaseUrl,
  getStoredApiKey,
  runAiAgentTurn,
  setStoredApiBaseUrl,
  setStoredApiKey,
  type AiAttachment,
  type AiMessage,
  type AiMode,
  type AiModelInfo,
  type AiProvider,
  type AiStatus,
  type AiToolExecutionLog,
  type ProposedPlan,
} from './aiClient'
import { PlanQuestionsCard, ProposedPlanCard } from './PlanWidgets'
import type { ScoreController } from './aiTools'
import {
  extractPdfPages,
  extractVideoFrames,
  formatBytes,
  readAnyFileAttachment,
  readImageDataUrl,
} from './videoFrames'

function formatErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message
  if (typeof err === 'string' && err.trim()) return err
  return fallback
}
import './AiDrawer.css'

interface AiDrawerProps {
  open: boolean
  onClose: () => void
  scoreController: ScoreController
  messages: AiMessage[]
  onMessagesChange: (next: AiMessage[]) => void
  hasDraft: boolean
  viewingOriginal: boolean
  onToggleViewingOriginal: () => void
  onConfirmDraft: () => void
  onDiscardDraft: () => void
  canUndoAi: boolean
  onUndoAi: () => void
}

const QUICK_PROMPTS = [
  {
    icon: 'melody',
    text: 'Crea un brano per Soprano e Basso di 4 battute in Do maggiore, verifica il metro e fallo suonare',
  },
  {
    icon: 'theory',
    text: 'Spiegami la cadenza plagale',
  },
  {
    icon: 'rhythm',
    text: 'Imposta tempo 96 BPM, aggiungi terzine di crome alla battuta 1 e valida lo spartito',
  },
] as const

const EFFORT_LABELS: Record<string, string> = {
  minimal: 'Min',
  low: 'Basso',
  medium: 'Medio',
  high: 'Alto',
  xhigh: 'Extra',
  max: 'Max',
  ultra: 'Ultra',
}

function SparkleIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3L12 3z" />
    </svg>
  )
}

function TrashMiniIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18" />
      <path d="M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6" />
      <path d="M18.5 6l-.8 13a2 2 0 0 1-2 1.88H8.3a2 2 0 0 1-2-1.88L5.5 6" />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6L6 18M6 6l12 12" />
    </svg>
  )
}

function RefreshIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  )
}

function UndoIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 14L4 9l5-5" />
      <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
    </svg>
  )
}

function PaperclipIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  )
}

function SendIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 19V5M5 12l7-7 7 7" />
    </svg>
  )
}

function ChevronDownIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  )
}

function FileIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
    </svg>
  )
}

function MusicNoteIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  )
}

function PromptIcon({ kind }: { kind: 'melody' | 'theory' | 'rhythm' }) {
  if (kind === 'melody') return <MusicNoteIcon />
  if (kind === 'theory') {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      </svg>
    )
  }
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  )
}

function ArrowRightIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  )
}

function StopIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2.5" />
    </svg>
  )
}

function BrainIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 1.98-3A2.5 2.5 0 0 1 9.5 2z" />
      <path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-1.98-3A2.5 2.5 0 0 0 14.5 2z" />
    </svg>
  )
}

function ToolLogList({ logs }: { logs: AiToolExecutionLog[] }) {
  if (logs.length === 0) return null
  return (
    <div className="ai-tool-logs" aria-label="Azioni eseguite sullo spartito">
      {logs.map((log) => (
        <details key={log.id} className="ai-tool-log-item">
          <summary>
            <span className={`ai-tool-dot is-${log.status}`} />
            <span className="ai-tool-name">{log.name}</span>
            <span className="ai-tool-meta">
              {log.status === 'running'
                ? 'in corso…'
                : log.status === 'error'
                  ? 'errore'
                  : log.durationMs !== undefined
                    ? `${log.durationMs}ms`
                    : 'ok'}
            </span>
          </summary>
          <div className="ai-tool-log-body">
            {`args: ${JSON.stringify(log.arguments, null, 2)}`}
            {log.result ? `\n\nresult: ${JSON.stringify(log.result, null, 2)}` : ''}
          </div>
        </details>
      ))}
    </div>
  )
}

export function AiDrawer({
  open,
  onClose,
  scoreController,
  messages,
  onMessagesChange,
  hasDraft,
  viewingOriginal,
  onToggleViewingOriginal,
  onConfirmDraft,
  onDiscardDraft,
  canUndoAi,
  onUndoAi,
}: AiDrawerProps) {
  const [provider, setProvider] = useState<AiProvider>(() =>
    getStoredApiKey() ? 'openai-api' : 'chatgpt-codex',
  )
  const [mode, setMode] = useState<AiMode>('execute')
  const [models, setModels] = useState<AiModelInfo[]>([])
  const [modelByProvider, setModelByProvider] = useState<Partial<Record<AiProvider, string>>>({})
  const [reasoningEffort, setReasoningEffort] = useState('')
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [savedApiKey, setSavedApiKey] = useState(() => getStoredApiKey())
  const [savedApiBaseUrl, setSavedApiBaseUrl] = useState(() => getStoredApiBaseUrl())
  const [apiKeyDraft, setApiKeyDraft] = useState(() => getStoredApiKey())
  const [apiBaseUrlDraft, setApiBaseUrlDraft] = useState(
    () => getStoredApiBaseUrl() || DEFAULT_API_BASE_URL,
  )
  const [showApiKey, setShowApiKey] = useState(false)
  const [editingApiKey, setEditingApiKey] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const [input, setInput] = useState('')
  const [attachments, setAttachments] = useState<AiAttachment[]>([])
  const [attaching, setAttaching] = useState(false)
  const [sending, setSending] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [liveToolLogs, setLiveToolLogs] = useState<AiToolExecutionLog[]>([])
  const [liveStep, setLiveStep] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const listEndRef = useRef<HTMLDivElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const liveToolLogsRef = useRef<AiToolExecutionLog[]>([])

  const model = useMemo(() => {
    const saved = modelByProvider[provider]
    if (saved && models.some((m) => m.id === saved)) return saved
    return models[0]?.id ?? ''
  }, [modelByProvider, provider, models])

  const selectedModelInfo = useMemo(
    () => models.find((m) => m.id === model) ?? models[0] ?? null,
    [models, model],
  )

  const reasoningLevels = useMemo(
    () => selectedModelInfo?.reasoningEfforts ?? [],
    [selectedModelInfo],
  )

  const effectiveReasoningEffort = useMemo(() => {
    if (!selectedModelInfo || reasoningLevels.length === 0) return ''
    if (reasoningLevels.some((l) => l.effort === reasoningEffort)) {
      return reasoningEffort
    }
    if (reasoningLevels.some((l) => l.effort === selectedModelInfo.defaultReasoningEffort)) {
      return selectedModelInfo.defaultReasoningEffort
    }
    return reasoningLevels[0].effort
  }, [selectedModelInfo, reasoningLevels, reasoningEffort])

  const activeEffortDescription = useMemo(() => {
    const found = reasoningLevels.find((l) => l.effort === effectiveReasoningEffort)
    return found?.description || ''
  }, [reasoningLevels, effectiveReasoningEffort])

  const refreshStatus = async () => {
    try {
      const s = await fetchAiStatus()
      setStatus(s)
      if (!s.codexLoggedIn && (s.apiKeyConfigured || Boolean(getStoredApiKey()))) {
        setProvider('openai-api')
      }
    } catch {
      setStatus(null)
    }
  }

  useEffect(() => {
    if (!open) return
    let active = true
    void fetchAiStatus()
      .then((s) => {
        if (!active) return
        setStatus(s)
        if (!s.codexLoggedIn && (s.apiKeyConfigured || Boolean(getStoredApiKey()))) {
          setProvider('openai-api')
        }
      })
      .catch(() => {
        if (!active) return
        setStatus(null)
      })
    return () => {
      active = false
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    let active = true
    void fetchAiModels(provider).then((list) => {
      if (!active) return
      setModels(list)
      setModelByProvider((prev) => {
        const existing = prev[provider]
        if (existing && list.some((m) => m.id === existing)) return prev
        return { ...prev, [provider]: list[0]?.id || '' }
      })
    })
    return () => {
      active = false
    }
  }, [open, provider])

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, sending])

  useEffect(() => {
    if (!sending) return
    const startedAt = Date.now()
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000))
    }, 1000)
    return () => window.clearInterval(id)
  }, [sending])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const maxHeight = 160
    const nextHeight = Math.min(el.scrollHeight, maxHeight)
    el.style.height = `${Math.max(nextHeight, 24)}px`
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden'
  }, [input, mode, open])

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList)
    if (files.length === 0) return
    setAttaching(true)
    setError(null)

    const added: AiAttachment[] = []
    try {
      for (const file of files) {
        const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        if (file.type.startsWith('image/')) {
          const dataUrl = await readImageDataUrl(file)
          added.push({
            id,
            kind: 'image',
            name: file.name,
            size: file.size,
            mimeType: file.type,
            previewUrl: dataUrl,
            dataUrl,
          })
        } else if (file.type.startsWith('video/')) {
          const { durationSec, frames } = await extractVideoFrames(file, 6)
          added.push({
            id,
            kind: 'video',
            name: file.name,
            size: file.size,
            mimeType: file.type,
            previewUrl: frames[0]?.dataUrl,
            frames,
            durationSec,
          })
        } else if (
          file.type === 'application/pdf' ||
          file.name.toLowerCase().endsWith('.pdf')
        ) {
          const { totalPages, pages } = await extractPdfPages(file, 8)
          added.push({
            id,
            kind: 'pdf',
            name: file.name,
            size: file.size,
            mimeType: 'application/pdf',
            previewUrl: pages[0]?.dataUrl,
            frames: pages,
            totalPages,
          })
        } else {
          const { text, truncated, previewUrl } = await readAnyFileAttachment(file)
          added.push({
            id,
            kind: 'file',
            name: file.name,
            size: file.size,
            mimeType: file.type || 'application/octet-stream',
            ...(previewUrl ? { previewUrl } : {}),
            textContent: text,
            truncated,
          })
        }
      }
      setAttachments((prev) => [...prev, ...added])
    } catch (err) {
      setError(formatErrorMessage(err, 'Errore lettura allegato'))
    } finally {
      setAttaching(false)
    }
  }

  const handleConnect = async () => {
    setConnecting(true)
    setStatusMessage(null)
    try {
      const res = await connectChatGptCodex()
      setStatusMessage(res.message)
      await refreshStatus()
    } catch (err) {
      setStatusMessage(formatErrorMessage(err, 'Errore connessione'))
    } finally {
      setConnecting(false)
    }
  }

  const handleStopAgent = () => {
    abortRef.current?.abort()
  }

  const handleSend = async (
    overrideText?: string,
    options?: { mode?: AiMode; baseMessages?: AiMessage[] },
  ) => {
    let text = (overrideText ?? input).trim()
    let effectiveMode: AiMode = options?.mode ?? mode

    if (/^\/plan\b/i.test(text)) {
      effectiveMode = 'plan'
      setMode('plan')
      text = text.replace(/^\/plan\s*/i, '').trim()
    }

    const useAttachments = overrideText === undefined ? attachments : []
    if ((!text && useAttachments.length === 0) || sending) return

    const userMsg: AiMessage = {
      id: `m-${Date.now()}-u`,
      role: 'user',
      content: text,
      mode: effectiveMode,
      attachments: useAttachments.length > 0 ? [...useAttachments] : undefined,
      createdAt: Date.now(),
    }

    const baseHistory = options?.baseMessages ?? messages
    const nextHistory = [...baseHistory, userMsg]
    onMessagesChange(nextHistory)
    if (overrideText === undefined) {
      setInput('')
      setAttachments([])
    }
    setSending(true)
    setElapsedSec(0)
    liveToolLogsRef.current = []
    setLiveToolLogs([])
    setLiveStep(1)
    setError(null)

    const ac = new AbortController()
    abortRef.current = ac

    try {
      const lastIndex = nextHistory.length - 1
      const result = await runAiAgentTurn({
        provider,
        model,
        reasoningEffort: reasoningLevels.length > 0 ? effectiveReasoningEffort : undefined,
        mode: effectiveMode,
        history: nextHistory.map((m, idx) => {
          let content = m.content
          if (!content && m.planQuestions) {
            content = `Ho posto ${m.planQuestions.questions.length} domande di pianificazione:\n${m.planQuestions.questions.map((q, i) => `${i + 1}. ${q.question}`).join('\n')}`
          } else if (!content && m.proposedPlan) {
            content = `Piano proposto: ${m.proposedPlan.title}\n${m.proposedPlan.summary}\n${m.proposedPlan.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`
          }

          // Only send heavy binary payloads (images, video frames, PDF pages) for the active turn;
          // older turns keep compact text references so follow-up messages stay fast.
          const isCurrentTurn = idx === lastIndex
          if (!isCurrentTurn && m.attachments && m.attachments.length > 0) {
            const notes = m.attachments
              .map((a) => `[Allegato precedente: ${a.name}]`)
              .join(' ')
            content = content ? `${content}\n${notes}` : notes
          }

          const wireAttachments = isCurrentTurn
            ? m.attachments?.map((a) => ({
                kind: a.kind,
                name: a.name,
                dataUrl: a.dataUrl,
                frames: a.frames?.map((f) => ({
                  timestampLabel: f.timestampLabel,
                  dataUrl: f.dataUrl,
                })),
                textContent: a.textContent,
                truncated: a.truncated,
                durationSec: a.durationSec,
              }))
            : m.attachments
                ?.filter((a) => a.kind === 'file' && a.textContent)
                .map((a) => ({
                  kind: a.kind,
                  name: a.name,
                  textContent: a.textContent,
                  truncated: a.truncated,
                }))

          return {
            role: m.role,
            content,
            ...(wireAttachments && wireAttachments.length > 0
              ? { attachments: wireAttachments }
              : {}),
          }
        }),
        controller: scoreController,
        signal: ac.signal,
        onToolLogsChange: (logs, step) => {
          liveToolLogsRef.current = logs
          setLiveToolLogs(logs)
          setLiveStep(step)
        },
      })

      onMessagesChange([
        ...nextHistory,
        {
          id: `m-${Date.now()}-a`,
          role: 'assistant',
          content: result.reply,
          mode: effectiveMode,
          toolLogs: result.toolLogs.length > 0 ? result.toolLogs : undefined,
          planQuestions: result.planQuestions
            ? { ...result.planQuestions, answered: false }
            : undefined,
          proposedPlan: result.proposedPlan
            ? { ...result.proposedPlan, status: 'pending' }
            : undefined,
          createdAt: Date.now(),
        },
      ])
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        onMessagesChange([
          ...nextHistory,
          {
            id: `m-${Date.now()}-a`,
            role: 'assistant',
            content: 'Operazione interrotta.',
            toolLogs: liveToolLogsRef.current.length > 0 ? liveToolLogsRef.current : undefined,
            createdAt: Date.now(),
          },
        ])
      } else {
        setError(formatErrorMessage(err, 'Errore AI'))
      }
    } finally {
      abortRef.current = null
      liveToolLogsRef.current = []
      setSending(false)
      setElapsedSec(0)
      setLiveToolLogs([])
      setLiveStep(0)
    }
  }

  const handleSubmitPlanAnswers = (
    messageId: string,
    answers: Record<string, string>,
    formattedText: string,
  ) => {
    const updatedMessages = messages.map((m) =>
      m.id === messageId && m.planQuestions
        ? { ...m, planQuestions: { ...m.planQuestions, answered: true, answers } }
        : m,
    )
    onMessagesChange(updatedMessages)
    void handleSend(formattedText, { mode: 'plan', baseMessages: updatedMessages })
  }

  const handleApprovePlan = (messageId: string, plan: ProposedPlan) => {
    const updatedMessages = messages.map((m) =>
      m.id === messageId && m.proposedPlan
        ? { ...m, proposedPlan: { ...m.proposedPlan, status: 'approved' as const } }
        : m,
    )
    onMessagesChange(updatedMessages)
    setMode('execute')
    const execPrompt = [
      `Approvo il piano "${plan.title}". Eseguilo ora sullo spartito passo dopo passo:`,
      ...plan.steps.map((s, i) => `${i + 1}. ${s}`),
    ].join('\n')
    void handleSend(execPrompt, { mode: 'execute', baseMessages: updatedMessages })
  }

  const handleRequestPlanChanges = () => {
    setMode('plan')
    textareaRef.current?.focus()
  }

  const handleSaveApiConfig = () => {
    const cleanKey = apiKeyDraft.trim()
    const cleanUrl = apiBaseUrlDraft.trim().replace(/\/+$/, '') || DEFAULT_API_BASE_URL
    setStoredApiKey(cleanKey)
    setStoredApiBaseUrl(cleanUrl)
    setSavedApiKey(cleanKey)
    setSavedApiBaseUrl(cleanUrl === DEFAULT_API_BASE_URL ? '' : cleanUrl)
    setApiKeyDraft(cleanKey)
    setApiBaseUrlDraft(cleanUrl)
    setEditingApiKey(false)
    setError(null)
    setStatusMessage(
      cleanKey
        ? 'API Key salvata in locale sul dispositivo.'
        : 'API Key locale rimossa.',
    )
    void fetchAiModels('openai-api').then((list) => {
      setModels(list)
      setModelByProvider((prev) => {
        const existing = prev['openai-api']
        if (existing && list.some((m) => m.id === existing)) return prev
        return { ...prev, 'openai-api': list[0]?.id || '' }
      })
    })
  }

  const handleClearApiKey = () => {
    setStoredApiKey('')
    setSavedApiKey('')
    setApiKeyDraft('')
    setEditingApiKey(false)
    setStatusMessage('API Key locale rimossa.')
  }

  if (!open) return null

  const hasApiKey = Boolean(savedApiKey || status?.apiKeyConfigured)
  const isConnected =
    provider === 'chatgpt-codex' ? Boolean(status?.codexLoggedIn) : hasApiKey

  return (
    <aside
      className={`ai-drawer${dragOver ? ' is-drag-over' : ''}`}
      aria-label="Assistente AI musicale"
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setDragOver(false)
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        if (e.dataTransfer.files?.length) {
          void handleFiles(e.dataTransfer.files)
        }
      }}
    >
      {dragOver && (
        <div className="ai-drop-overlay" aria-hidden="true">
          <div className="ai-drop-card">
            <PaperclipIcon />
            <span>Rilascia file, immagini o video</span>
          </div>
        </div>
      )}

      <header className="ai-drawer-header">
        <div className="ai-title-row">
          <div className="ai-brand">
            <span className="ai-brand-badge">
              <SparkleIcon />
            </span>
            <div className="ai-brand-text">
              <span className="ai-title">Assistente AI</span>
              <span className={`ai-status-pill${isConnected ? ' is-ok' : ''}`}>
                <span className="ai-status-dot" />
                {provider === 'chatgpt-codex'
                  ? status?.codexLoggedIn
                    ? 'Collegato'
                    : status?.codexInstalled
                      ? 'Disconnesso'
                      : 'CLI assente'
                  : hasApiKey
                    ? 'API attiva'
                    : 'Key assente'}
              </span>
            </div>
          </div>

          <div className="ai-header-actions">
            {messages.length > 0 && !sending && (
              <button
                type="button"
                className="ai-icon-btn"
                onClick={() => {
                  onMessagesChange([])
                  setError(null)
                }}
                title="Svuota conversazione di questo spartito"
                aria-label="Svuota conversazione"
              >
                <TrashMiniIcon />
              </button>
            )}
            {canUndoAi && (
              <button
                type="button"
                className="ai-icon-btn ai-undo-btn"
                onClick={onUndoAi}
                title="Annulla ultima modifica AI"
                aria-label="Annulla ultima modifica AI"
              >
                <UndoIcon />
              </button>
            )}
            <button
              type="button"
              className="ai-icon-btn"
              onClick={refreshStatus}
              title="Aggiorna stato"
              aria-label="Aggiorna stato"
            >
              <RefreshIcon />
            </button>
            <button
              type="button"
              className="ai-icon-btn"
              onClick={onClose}
              aria-label="Chiudi pannello AI"
            >
              <CloseIcon />
            </button>
          </div>
        </div>

        <div className="ai-config-grid">
          <div className="ai-segmented" role="group" aria-label="Provider AI">
            <button
              type="button"
              className={`ai-seg-btn${provider === 'chatgpt-codex' ? ' is-active' : ''}`}
              onClick={() => setProvider('chatgpt-codex')}
            >
              ChatGPT
            </button>
            <button
              type="button"
              className={`ai-seg-btn${provider === 'openai-api' ? ' is-active' : ''}`}
              onClick={() => setProvider('openai-api')}
            >
              API Key
            </button>
          </div>

          <div className="ai-select-wrap">
            <select
              className="ai-select"
              value={model}
              onChange={(e) =>
                setModelByProvider((prev) => ({ ...prev, [provider]: e.target.value }))
              }
              aria-label="Modello AI"
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <span className="ai-select-chevron">
              <ChevronDownIcon />
            </span>
          </div>
        </div>

        {reasoningLevels.length > 0 && (
          <div className="ai-reasoning-bar">
            <div className="ai-reasoning-head">
              <span className="ai-reasoning-label">
                <BrainIcon />
                Ragionamento
              </span>
              {activeEffortDescription && (
                <span className="ai-reasoning-hint" title={activeEffortDescription}>
                  {EFFORT_LABELS[effectiveReasoningEffort] || effectiveReasoningEffort}
                </span>
              )}
            </div>
            <div
              className="ai-reasoning-track"
              role="radiogroup"
              aria-label="Livello di ragionamento"
            >
              {reasoningLevels.map((lvl) => {
                const isActive = lvl.effort === effectiveReasoningEffort
                const label = EFFORT_LABELS[lvl.effort] || lvl.effort
                return (
                  <button
                    key={lvl.effort}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    className={`ai-effort-btn${isActive ? ' is-active' : ''}${lvl.effort === 'ultra' ? ' is-ultra' : ''}`}
                    onClick={() => setReasoningEffort(lvl.effort)}
                    title={lvl.description || lvl.effort}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {provider === 'chatgpt-codex' && !status?.codexLoggedIn && (
          <button
            type="button"
            className="ai-connect-cta"
            onClick={handleConnect}
            disabled={connecting}
          >
            {connecting ? 'Avvio collegamento…' : 'Collega abbonamento ChatGPT'}
          </button>
        )}

        {provider === 'openai-api' && (!hasApiKey || editingApiKey) && (
          <div className="ai-apikey-card">
            <div className="ai-apikey-row">
              <input
                type={showApiKey ? 'text' : 'password'}
                className="ai-apikey-input"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleSaveApiConfig()
                  }
                }}
                placeholder="Incolla la tua API Key…"
                autoComplete="off"
                spellCheck={false}
                aria-label="API Key"
              />
              <button
                type="button"
                className="ai-apikey-btn"
                onClick={() => setShowApiKey((v) => !v)}
                title={showApiKey ? 'Nascondi chiave' : 'Mostra chiave'}
              >
                {showApiKey ? 'Nascondi' : 'Mostra'}
              </button>
            </div>
            <input
              type="url"
              className="ai-apikey-input"
              value={apiBaseUrlDraft}
              onChange={(e) => setApiBaseUrlDraft(e.target.value)}
              placeholder={DEFAULT_API_BASE_URL}
              autoComplete="off"
              spellCheck={false}
              aria-label="Endpoint API"
            />
            <div className="ai-apikey-actions">
              <button
                type="button"
                className="ai-apikey-btn is-primary"
                onClick={handleSaveApiConfig}
              >
                Salva in locale
              </button>
              {editingApiKey && (
                <button
                  type="button"
                  className="ai-apikey-btn"
                  onClick={() => {
                    setApiKeyDraft(savedApiKey)
                    setApiBaseUrlDraft(savedApiBaseUrl || DEFAULT_API_BASE_URL)
                    setEditingApiKey(false)
                  }}
                >
                  Annulla
                </button>
              )}
            </div>
          </div>
        )}

        {provider === 'openai-api' && hasApiKey && !editingApiKey && (
          <div className="ai-apikey-summary">
            <span>
              {savedApiKey ? 'API Key salvata in locale' : 'API Key attiva da .env'}
            </span>
            <div className="ai-apikey-summary-actions">
              <button
                type="button"
                className="ai-apikey-link"
                onClick={() => {
                  setApiKeyDraft(savedApiKey)
                  setApiBaseUrlDraft(savedApiBaseUrl || status?.apiBaseUrl || DEFAULT_API_BASE_URL)
                  setEditingApiKey(true)
                }}
              >
                Modifica
              </button>
              {savedApiKey && (
                <button
                  type="button"
                  className="ai-apikey-link is-danger"
                  onClick={handleClearApiKey}
                >
                  Rimuovi
                </button>
              )}
            </div>
          </div>
        )}

        {statusMessage && <div className="ai-banner">{statusMessage}</div>}

        {hasDraft && (
          <div className="ai-draft-drawer-banner">
            <div className="ai-draft-drawer-title">
              {viewingOriginal ? 'Confronto: originale' : 'Anteprima modifiche AI attiva'}
            </div>
            <div className="ai-draft-drawer-actions">
              <button
                type="button"
                className="ai-draft-mini-btn is-confirm"
                onClick={onConfirmDraft}
              >
                Conferma
              </button>
              <button
                type="button"
                className="ai-draft-mini-btn is-discard"
                onClick={onDiscardDraft}
              >
                Scarta
              </button>
              <button
                type="button"
                className="ai-draft-mini-btn"
                onClick={onToggleViewingOriginal}
              >
                {viewingOriginal ? 'Anteprima' : 'Originale'}
              </button>
            </div>
          </div>
        )}
      </header>

      <div className="ai-messages">
        {messages.length === 0 && (
          <div className="ai-empty">
            <div className="ai-empty-orb">
              <SparkleIcon />
            </div>
            <h3 className="ai-empty-title">Come posso aiutarti?</h3>
            <p className="ai-empty-sub">
              Teoria musicale, analisi di immagini o video e scrittura diretta di
              battute nello spartito.
            </p>
            <div className="ai-quick-prompts">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q.text}
                  type="button"
                  className="ai-chip-btn"
                  onClick={() => void handleSend(q.text)}
                  disabled={sending}
                >
                  <span className="ai-chip-icon">
                    <PromptIcon kind={q.icon} />
                  </span>
                  <span className="ai-chip-text">{q.text}</span>
                  <span className="ai-chip-arrow">
                    <ArrowRightIcon />
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div key={msg.id} className={`ai-msg is-${msg.role}`}>
            {msg.attachments && msg.attachments.length > 0 && (
              <div className="ai-msg-attachments">
                {msg.attachments.map((att) => (
                  <div key={att.id} className="ai-att-pill">
                    {att.previewUrl ? (
                      <img src={att.previewUrl} alt={att.name} className="ai-att-thumb" />
                    ) : (
                      <span className="ai-att-icon">
                        <FileIcon />
                      </span>
                    )}
                    <span className="ai-att-label">
                      {att.name}
                      {att.kind === 'video' && att.frames
                        ? ` · ${att.frames.length} frame`
                        : att.kind === 'pdf' && att.frames
                          ? ` · ${att.frames.length}${att.totalPages && att.totalPages > att.frames.length ? `/${att.totalPages}` : ''} pag.`
                          : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {msg.toolLogs && msg.toolLogs.length > 0 && (
              <ToolLogList logs={msg.toolLogs} />
            )}

            {msg.content && <div className="ai-msg-text">{msg.content}</div>}

            {msg.planQuestions && (
              <PlanQuestionsCard
                batch={msg.planQuestions}
                disabled={sending}
                onSubmitAnswers={(answers, formattedText) =>
                  handleSubmitPlanAnswers(msg.id, answers, formattedText)
                }
              />
            )}

            {msg.proposedPlan && (
              <ProposedPlanCard
                plan={msg.proposedPlan}
                disabled={sending}
                onApproveAndExecute={() => handleApprovePlan(msg.id, msg.proposedPlan!)}
                onRequestChanges={handleRequestPlanChanges}
              />
            )}
          </div>
        ))}

        {sending && (
          <div className="ai-msg is-assistant" aria-label="Elaborazione in corso">
            {liveToolLogs.length > 0 && <ToolLogList logs={liveToolLogs} />}
            <div className="ai-thinking">
              <span className="ai-dot-loader">
                <span />
                <span />
                <span />
              </span>
              <span className="ai-thinking-label">
                {liveStep > 1
                  ? `Passaggio ${liveStep}/8`
                  : reasoningLevels.length > 0 && effectiveReasoningEffort
                    ? `Ragionamento ${EFFORT_LABELS[effectiveReasoningEffort]?.toLowerCase() || effectiveReasoningEffort}`
                    : 'Elaborazione'}
                {elapsedSec > 0 ? ` · ${elapsedSec}s` : '…'}
              </span>
              <button
                type="button"
                className="ai-stop-btn"
                onClick={handleStopAgent}
              >
                Ferma
              </button>
            </div>
          </div>
        )}
        {error && <div className="ai-error">{error}</div>}
        <div ref={listEndRef} />
      </div>

      <footer className="ai-composer">
        {attachments.length > 0 && (
          <div className="ai-pending-attachments">
            {attachments.map((att) => (
              <div key={att.id} className="ai-pending-item">
                {att.previewUrl ? (
                  <img src={att.previewUrl} alt={att.name} className="ai-att-thumb" />
                ) : (
                  <span className="ai-file-icon">
                    <FileIcon />
                  </span>
                )}
                <div className="ai-pending-meta">
                  <span className="ai-pending-name">{att.name}</span>
                  <span className="ai-pending-size">
                    {formatBytes(att.size)}
                    {att.kind === 'video' && att.frames
                      ? ` · ${att.frames.length} frame`
                      : att.kind === 'pdf' && att.frames
                        ? ` · ${att.frames.length}${att.totalPages && att.totalPages > att.frames.length ? `/${att.totalPages}` : ''} pag.`
                        : ''}
                  </span>
                </div>
                <button
                  type="button"
                  className="ai-pending-remove"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((a) => a.id !== att.id))
                  }
                  aria-label={`Rimuovi ${att.name}`}
                >
                  <CloseIcon />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className={`ai-composer-card${mode === 'plan' ? ' is-plan-mode' : ''}`}>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) {
                void handleFiles(e.target.files)
              }
              e.target.value = ''
            }}
          />

          <textarea
            ref={textareaRef}
            className="ai-textarea"
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              mode === 'plan'
                ? 'Descrivi cosa vuoi progettare in modalità Plan…'
                : 'Chiedi o trascina file, immagini, video…'
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void handleSend()
              }
            }}
          />

          <div className="ai-composer-toolbar">
            <div className="ai-composer-toolbar-left">
              <button
                type="button"
                className="ai-attach-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={attaching}
                title="Allega qualsiasi file (.mscz, .mxl, .mid, PDF, immagini, video, binari)"
                aria-label="Allega file"
              >
                {attaching ? <span className="ai-spinner" /> : <PaperclipIcon />}
              </button>

              <div className="ai-mode-segmented" role="radiogroup" aria-label="Modalità assistente">
                <button
                  type="button"
                  role="radio"
                  aria-checked={mode === 'execute'}
                  className={`ai-mode-btn${mode === 'execute' ? ' is-active' : ''}`}
                  onClick={() => setMode('execute')}
                  disabled={sending}
                  title="Esegue subito modifiche e comandi sullo spartito"
                >
                  Esegui
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={mode === 'plan'}
                  className={`ai-mode-btn is-plan${mode === 'plan' ? ' is-active' : ''}`}
                  onClick={() => setMode('plan')}
                  disabled={sending}
                  title="Fa domande passo-passo e propone un piano prima di modificare lo spartito"
                >
                  Plan
                </button>
              </div>
            </div>

            <div className="ai-composer-toolbar-right">
              <span className="ai-mode-hint">
                {mode === 'plan' ? 'Sola lettura' : 'Anteprima live'}
              </span>

              {sending ? (
                <button
                  type="button"
                  className="ai-send-btn is-stop"
                  onClick={handleStopAgent}
                  title="Ferma elaborazione"
                  aria-label="Ferma elaborazione"
                >
                  <StopIcon />
                </button>
              ) : (
                <button
                  type="button"
                  className="ai-send-btn"
                  onClick={() => void handleSend()}
                  disabled={attaching || (!input.trim() && attachments.length === 0)}
                  aria-label="Invia"
                >
                  <SendIcon />
                </button>
              )}
            </div>
          </div>
        </div>
      </footer>
    </aside>
  )
}
