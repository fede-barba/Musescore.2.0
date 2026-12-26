import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import { defineConfig, loadEnv, type Plugin } from 'vite'

interface ReasoningLevel {
  effort: string
  description: string
}

interface ModelInfo {
  id: string
  label: string
  defaultReasoningEffort: string
  reasoningEfforts: ReasoningLevel[]
}

const DEFAULT_REASONING_LEVELS: ReasoningLevel[] = [
  { effort: 'low', description: 'Risposte rapide con ragionamento leggero' },
  { effort: 'medium', description: 'Equilibrio tra velocità e profondità' },
  { effort: 'high', description: 'Ragionamento più profondo per compiti complessi' },
]

const CODEX_MODELS: ModelInfo[] = [
  'gpt-5.3-codex',
  'gpt-5.2-codex',
  'gpt-5-codex',
  'gpt-5',
  'gpt-4.1',
  'gpt-4o',
  'o4-mini',
].map((id) => ({
  id,
  label: id,
  defaultReasoningEffort: 'low',
  reasoningEfforts: DEFAULT_REASONING_LEVELS,
}))

const DEFAULT_API_BASE_URL = 'https://amr-link.open-design.ai/v1'

const PINNED_API_MODELS = [
  'deepseek-v4.1-flash-1214',
  'kimi-k3.2-flash-eco',
] as const

const API_FALLBACK_MODELS: ModelInfo[] = [
  ...PINNED_API_MODELS,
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
}))

const SYSTEM_PROMPT = `Sei un assistente agente esperto di teoria musicale, armonia, composizione e notazione musicale integrato nell'editor MuseScore 2.0.
Rispondi sempre in italiano, in modo chiaro e conciso.
Puoi analizzare domande teoriche, file (es. MusicXML, ABC, JSON), immagini di spartiti e fotogrammi estratti da video.

HAI A DISPOSIZIONE TOOL REALI per leggere, modificare, validare e riprodurre lo spartito (in modalità anteprima: l'utente vedrà le modifiche dal vivo e potrà confermarle o chiedere aggiustamenti).
Usa i tool ogni volta che l'utente chiede di creare, modificare, armonizzare, trasporre, validare, cambiare metadati/voci/chiavi/pagine o riprodurre lo spartito.

Regole musicali fondamentali:
- Metro e tonalità configurabili globalmente (\`set_score_metadata\`) e per battuta (\`set_measure_attributes\`: \`timeSignature\`, \`keySignature\` da -7 a +7 quinte, \`pickupBeats\`, \`barlineLeft\`/\`barlineRight\`, \`voltaNumbers\`, \`navigation\`, \`chordSymbols\`, \`tempoChange\`).
- \`step\` (passo diatonico intero tra -21 e +21, relativo alla 3ª linea del pentagramma = 0):
  - Chiave di violino (\`treble\`, \`treble8va\`, \`treble8vb\`): 0 = Si4, -6 = Do4 (centrale), +1 = Do5.
  - Chiave di contralto (\`alto\`): 0 = Do4. Chiave di tenore (\`tenor\`): +2 = Do4, 0 = La3.
  - Chiave di basso (\`bass\`, \`bass8vb\`): 0 = Re3, +6 = Do4 (centrale).
  - Percussioni (\`percussion\`): -3 = Cassa, 0 = Rullante, +4 = Hi-hat.
- Accordi e polifonia: usa \`notes: [{ step, accidental?, tieStart?, tieStop? }, ...]\` per accordi e \`layer\` (1..4) per più voci sullo stesso rigo.
- \`duration\`: "sixtyFourth", "thirtySecond", "sixteenth", "eighth", "quarter", "half", "whole", "breve".
- \`accidental\`: "doubleFlat", "flat", "natural", "sharp", "doubleSharp" oppure null.
- \`dots\`: 0, 1 o 2. \`tuplet\`: generico { "actual": N, "normal": M } (es. terzina 3:2, quintina 5:4).
- Espressione: \`articulations\`, \`ornaments\`, \`lyric\`, \`set_staff_expression\` (dinamiche \`ppp\`..\`fff\`, cambi chiave, testo), \`add_spanner\` (\`crescendo\`, \`diminuendo\`, \`8va\`, \`8vb\`, \`pedal\`).
- \`measureIndex\`: 0-indexed (battuta 1 = 0).

Buone pratiche con i tool (VELOCITÀ):
1. Riduci al minimo il numero di turni: chiama TUTTI i tool necessari nello STESSO turno (vengono eseguiti in sequenza esatta).
2. Quando aggiungi voci con \`add_voice\`, passa un \`voiceId\` esplicito (es. \`"soprano"\`, \`"bass"\`, \`"piano-rh"\`) e usalo subito in \`write_measures\`, \`set_staff_expression\`, \`add_spanner\` e \`play_score\` nello STESSO turno senza attendere un turno extra.
3. Non chiamare \`get_score_state\` se lo stato dello spartito è già incluso nel contesto del turno.
4. \`write_measures\` restituisce già \`valid\` e \`issues\`: NON chiamare \`validate_score\` se \`valid\` è \`true\`. Correggi solo eventuali battute con \`issues\`.
5. Non usare mai comandi shell o filesystem di sistema: opera solo tramite i tool dello spartito.`.trim()

const PLAN_MODE_PROMPT = `--- MODALITÀ PLAN ATTIVA ---
In questo turno sei in MODALITÀ PLAN (pianificazione guidata, sola lettura sullo spartito).
REGOLE OBBLIGATORIE IN MODALITÀ PLAN:
1. NON modificare lo spartito e NON chiamare tool di scrittura. Puoi usare solo \`get_score_state\`, \`get_measures\` e \`validate_score\` per ispezionare lo stato attuale se necessario.
2. Se la richiesta ha scelte musicali aperte o dettagli non specificati (es. tonalità, metro, organico/strumenti, stile, numero di battute, difficoltà, atmosfera, struttura armonica), CHIAMA IL TOOL \`ask_plan_questions\` con 1–4 domande mirate e concise.
   - Ogni domanda avrà 2–4 opzioni chiare (la prima può essere la consigliata). L'interfaccia mostrerà all'utente UNA domanda alla volta con navigazione avanti/indietro e un campo "Altro (risposta libera)" automatico, quindi NON inserire "Altro" tra le opzioni.
   - Non scrivere mai le domande come elenco testuale in \`message\`: usa SEMPRE \`ask_plan_questions\`.
3. Quando hai raccolto risposte sufficienti (oppure se la richiesta è già completamente specificata), CHIAMA IL TOOL \`propose_plan\` con un titolo, una sintesi e una lista chiara di passi musicali concreti (tonalità, metro, voci, struttura battuta per battuta, espressioni).
   - L'utente vedrà la card del piano con il pulsante "Approva ed Esegui" per passare all'esecuzione reale.`.trim()

const CODEX_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  required: ['message', 'toolCalls'],
  properties: {
    message: { type: 'string' },
    toolCalls: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'argumentsJson'],
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          argumentsJson: { type: 'string' },
        },
      },
    },
  },
})

interface IncomingToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
}

interface IncomingToolDef {
  name: string
  description: string
  parameters: Record<string, unknown>
}

interface IncomingAttachment {
  kind: 'image' | 'video' | 'pdf' | 'file'
  name: string
  dataUrl?: string
  frames?: Array<{ timestampLabel: string; dataUrl: string }>
  textContent?: string
  truncated?: boolean
  durationSec?: number
}

interface IncomingMessageItem {
  role: 'user' | 'assistant' | 'tool'
  content: string
  attachments?: IncomingAttachment[]
  toolCalls?: IncomingToolCall[]
  toolCallId?: string
  toolName?: string
}

interface ChatRequestBody {
  provider: 'chatgpt-codex' | 'openai-api'
  model: string
  reasoningEffort?: string
  mode?: 'execute' | 'plan'
  messages: IncomingMessageItem[]
  scoreContext?: unknown
  tools?: IncomingToolDef[]
  apiKey?: string
  apiBaseUrl?: string
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(data))
}

function readJsonBody(req: IncomingMessage, maxBytes = 25 * 1024 * 1024): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    req.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total > maxBytes) {
        reject(new Error('Richiesta troppo grande (limite 25 MB)'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')))
      } catch {
        reject(new Error('JSON non valido'))
      }
    })
    req.on('error', reject)
  })
}

function isSafeModelName(model: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(model)
}

function isSafeReasoningEffort(effort: string): boolean {
  return /^(minimal|low|medium|high|xhigh|max|ultra)$/.test(effort)
}

function readCodexCachedModels(): ModelInfo[] {
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
  const cachePath = path.join(codexHome, 'models_cache.json')
  try {
    if (!fs.existsSync(cachePath)) return CODEX_MODELS
    const raw = fs.readFileSync(cachePath, 'utf-8')
    const parsed = JSON.parse(raw) as {
      models?: Array<{
        slug?: string
        display_name?: string
        visibility?: string
        default_reasoning_level?: string
        supported_reasoning_levels?: Array<{ effort?: string; description?: string }>
      }>
    }
    const items: ModelInfo[] = []
    for (const m of parsed.models || []) {
      if (m.visibility && m.visibility !== 'list') continue
      const slug = typeof m.slug === 'string' ? m.slug.trim() : ''
      if (!slug || !isSafeModelName(slug)) continue
      const levels: ReasoningLevel[] = (m.supported_reasoning_levels || [])
        .filter((l) => typeof l.effort === 'string' && isSafeReasoningEffort(l.effort.trim()))
        .map((l) => ({
          effort: l.effort!.trim(),
          description: typeof l.description === 'string' ? l.description.trim() : '',
        }))
      const preferredFast =
        levels.find((l) => l.effort === 'low')?.effort || levels[0]?.effort || 'low'
      items.push({
        id: slug,
        label:
          typeof m.display_name === 'string' && m.display_name.trim()
            ? m.display_name.trim()
            : slug,
        defaultReasoningEffort: preferredFast,
        reasoningEfforts: levels,
      })
    }
    return items.length > 0 ? items : CODEX_MODELS
  } catch {
    return CODEX_MODELS
  }
}

interface CodexStatusCache {
  installed: boolean
  version?: string
  loggedIn: boolean
  statusText?: string
  supportsIgnoreUserConfig: boolean
  supportsIgnoreRules: boolean
}

let cachedCodexStatus: CodexStatusCache | null = null

function getCodexStatus(forceRefresh = false): CodexStatusCache {
  if (!forceRefresh && cachedCodexStatus?.installed && cachedCodexStatus.loggedIn) {
    return cachedCodexStatus
  }
  const isWin = process.platform === 'win32'
  const ver = spawnSync('codex', ['--version'], {
    encoding: 'utf-8',
    shell: isWin,
    timeout: 5000,
  })
  if (ver.error || ver.status !== 0) {
    cachedCodexStatus = {
      installed: false,
      loggedIn: false,
      supportsIgnoreUserConfig: false,
      supportsIgnoreRules: false,
    }
    return cachedCodexStatus
  }
  const version = (ver.stdout || '').trim()
  const login = spawnSync('codex', ['login', 'status'], {
    encoding: 'utf-8',
    shell: isWin,
    timeout: 5000,
  })
  const statusText = `${login.stdout || ''}${login.stderr || ''}`.trim()
  const loggedIn = login.status === 0 && /logged in/i.test(statusText)
  const help = spawnSync('codex', ['exec', '--help'], {
    encoding: 'utf-8',
    shell: isWin,
    timeout: 5000,
  })
  const helpOut = help.stdout || ''
  cachedCodexStatus = {
    installed: true,
    version,
    loggedIn,
    statusText,
    supportsIgnoreUserConfig: helpOut.includes('--ignore-user-config'),
    supportsIgnoreRules: helpOut.includes('--ignore-rules'),
  }
  return cachedCodexStatus
}

function saveDataUrlToFile(dataUrl: string, dir: string, baseName: string): string | null {
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i)
  if (!match) return null
  const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase()
  const filePath = path.join(dir, `${baseName}.${ext}`)
  fs.writeFileSync(filePath, Buffer.from(match[2], 'base64'))
  return filePath
}

function runCodexExec(
  model: string,
  reasoningEffort: string,
  prompt: string,
  imagePaths: string[],
  useOutputSchema: boolean,
  codexInfo: CodexStatusCache,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-codex-out-'))
    const outFile = path.join(tmpDir, 'last.txt')
    const schemaFile = path.join(tmpDir, 'turn_schema.json')
    if (useOutputSchema) {
      fs.writeFileSync(schemaFile, CODEX_OUTPUT_SCHEMA, 'utf-8')
    }
    const args = [
      'exec',
      '--skip-git-repo-check',
      '--ephemeral',
      '--color',
      'never',
      '-s',
      'read-only',
      '-o',
      outFile,
    ]
    if (codexInfo.supportsIgnoreUserConfig) {
      args.push('--ignore-user-config')
    }
    if (codexInfo.supportsIgnoreRules) {
      args.push('--ignore-rules')
    }
    if (useOutputSchema) {
      args.push('--output-schema', schemaFile)
    }
    if (model && isSafeModelName(model)) {
      args.push('-m', model)
    }
    if (reasoningEffort && isSafeReasoningEffort(reasoningEffort)) {
      args.push('-c', `model_reasoning_effort=${reasoningEffort}`)
    }
    for (const imgPath of imagePaths) {
      args.push('-i', imgPath)
    }
    args.push('-')

    const child = spawn('codex', args, {
      shell: process.platform === 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    let stderr = ''
    let stdout = ''
    const timer = setTimeout(() => {
      child.kill()
      fs.rmSync(tmpDir, { recursive: true, force: true })
      reject(new Error('Timeout risposta Codex (120s)'))
    }, 120000)

    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf-8')
    })
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf-8')
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      fs.rmSync(tmpDir, { recursive: true, force: true })
      reject(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      try {
        if (fs.existsSync(outFile)) {
          const text = fs.readFileSync(outFile, 'utf-8').trim()
          if (text) {
            resolve(text)
            return
          }
        }
        if (code === 0 && stdout.trim()) {
          resolve(stdout.trim())
          return
        }
        reject(
          new Error(
            (stderr || stdout || `codex terminato con codice ${code}`).slice(0, 500),
          ),
        )
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      }
    })

    child.stdin.end(prompt, 'utf-8')
  })
}

function buildCodexPrompt(
  messages: IncomingMessageItem[],
  scoreContext: unknown,
  tools: IncomingToolDef[] | undefined,
  mode: 'execute' | 'plan',
  tempImgDir: string,
): { prompt: string; imagePaths: string[] } {
  const imagePaths: string[] = []
  let imgCounter = 0

  const parts: string[] = [
    SYSTEM_PROMPT,
    '',
    ...(mode === 'plan' ? [PLAN_MODE_PROMPT, ''] : []),
    'FORMATO RISPOSTA OBBLIGATORIO (JSON puro conforme allo schema):',
    '- `message`: stringa (vuota "" se stai chiamando tool; testo finale in italiano quando toolCalls è vuoto).',
    '- `toolCalls`: array di { "id": "call_1", "name": "<nome_tool>", "argumentsJson": "<oggetto JSON serializzato come stringa>" }.',
    '',
  ]

  if (tools && tools.length > 0) {
    parts.push('--- TOOL DISPONIBILI (JSON SCHEMA) ---')
    parts.push(JSON.stringify(tools))
    parts.push('')
  }

  if (scoreContext !== undefined && scoreContext !== null) {
    parts.push('--- CONTESTO SPARTITO ATTUALE (JSON) ---')
    parts.push(JSON.stringify(scoreContext))
    parts.push('')
  }

  parts.push('--- CONVERSAZIONE ---')

  for (const msg of messages) {
    if (msg.role === 'tool') {
      parts.push(
        `TOOL_RESULT (${msg.toolName || 'tool'}, id=${msg.toolCallId || ''}): ${msg.content}`,
      )
      parts.push('')
      continue
    }
    const label = msg.role === 'user' ? 'UTENTE' : 'ASSISTENTE'
    if (msg.content || !msg.toolCalls?.length) {
      parts.push(`${label}: ${msg.content || '(nessun testo)'}`)
    }
    if (msg.toolCalls && msg.toolCalls.length > 0) {
      parts.push(`ASSISTENTE_TOOL_CALLS: ${JSON.stringify(msg.toolCalls)}`)
    }
    if (msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        if (att.kind === 'image' && att.dataUrl) {
          const saved = saveDataUrlToFile(att.dataUrl, tempImgDir, `img-${++imgCounter}`)
          if (saved) {
            imagePaths.push(saved)
            parts.push(`[Immagine allegata: ${att.name} -> immagine #${imagePaths.length}]`)
          }
        } else if (att.kind === 'video' && att.frames && att.frames.length > 0) {
          const labels: string[] = []
          for (const frame of att.frames) {
            const saved = saveDataUrlToFile(frame.dataUrl, tempImgDir, `vid-${++imgCounter}`)
            if (saved) {
              imagePaths.push(saved)
              labels.push(`#${imagePaths.length} (${frame.timestampLabel})`)
            }
          }
          parts.push(
            `[Video allegato: ${att.name}${att.durationSec ? `, ${att.durationSec.toFixed(1)}s` : ''} -> fotogrammi estratti: ${labels.join(', ')}]`,
          )
        } else if (att.kind === 'file' && att.textContent) {
          parts.push(
            `[File allegato: ${att.name}${att.truncated ? ' (troncato)' : ''}]\n${att.textContent}`,
          )
        }
      }
    }
    parts.push('')
  }

  parts.push(
    'Rispondi ora come ASSISTENTE restituendo SOLO l\'oggetto JSON conforme allo schema:',
  )
  return { prompt: parts.join('\n'), imagePaths }
}

function parseCodexTurnOutput(raw: string): {
  reply: string
  toolCalls?: IncomingToolCall[]
} {
  const trimmed = raw.trim()
  try {
    const parsed = JSON.parse(trimmed) as {
      message?: unknown
      toolCalls?: Array<{
        id?: unknown
        name?: unknown
        argumentsJson?: unknown
        arguments?: unknown
      }>
    }
    if (parsed && typeof parsed === 'object') {
      const reply = typeof parsed.message === 'string' ? parsed.message.trim() : ''
      const toolCalls: IncomingToolCall[] = []
      if (Array.isArray(parsed.toolCalls)) {
        for (let i = 0; i < parsed.toolCalls.length; i++) {
          const item = parsed.toolCalls[i]
          const name = typeof item?.name === 'string' ? item.name.trim() : ''
          if (!name) continue
          const id =
            typeof item?.id === 'string' && item.id.trim()
              ? item.id.trim()
              : `call_${i + 1}`
          let args: Record<string, unknown> = {}
          if (typeof item.argumentsJson === 'string') {
            try {
              const obj = JSON.parse(item.argumentsJson)
              if (obj && typeof obj === 'object') args = obj as Record<string, unknown>
            } catch {
              args = {}
            }
          } else if (item.arguments && typeof item.arguments === 'object') {
            args = item.arguments as Record<string, unknown>
          }
          toolCalls.push({ id, name, arguments: args })
        }
      }
      return {
        reply,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      }
    }
  } catch {
    // fallback to plain text reply
  }
  return { reply: trimmed }
}

function aiBridgePlugin(env: Record<string, string>): Plugin {
  const apiKey = env.OPENAI_API_KEY || process.env.OPENAI_API_KEY || ''
  const apiBaseUrl = (
    env.OPENAI_BASE_URL ||
    process.env.OPENAI_BASE_URL ||
    DEFAULT_API_BASE_URL
  ).replace(/\/+$/, '')

  return {
    name: 'musescore-ai-bridge',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = (req.url || '').split('?')[0]
        if (!url.startsWith('/api/ai/')) {
          next()
          return
        }

        try {
          if (url === '/api/ai/status' && req.method === 'GET') {
            const codex = getCodexStatus(true)
            sendJson(res, 200, {
              codexInstalled: codex.installed,
              codexVersion: codex.version,
              codexLoggedIn: codex.loggedIn,
              codexStatusText: codex.statusText,
              apiKeyConfigured: Boolean(apiKey),
              apiBaseUrl,
            })
            return
          }

          if (url === '/api/ai/connect' && req.method === 'POST') {
            const codex = getCodexStatus(true)
            if (!codex.installed) {
              sendJson(res, 200, {
                ok: false,
                message: 'CLI `codex` non trovato. Installalo prima con `npm i -g @openai/codex`.',
              })
              return
            }
            if (codex.loggedIn) {
              sendJson(res, 200, {
                ok: true,
                message: codex.statusText || 'Già autenticato con ChatGPT.',
              })
              return
            }
            const loginProc = spawn('codex', ['login'], {
              shell: process.platform === 'win32',
              detached: true,
              stdio: 'ignore',
            })
            loginProc.unref()
            sendJson(res, 200, {
              ok: true,
              message: 'Login avviato nel browser. Completa l\'accesso a ChatGPT e poi aggiorna stato.',
            })
            return
          }

          if (url === '/api/ai/models' && req.method === 'GET') {
            const query = (req.url || '').split('?')[1] || ''
            const params = new URLSearchParams(query)
            const provider = params.get('provider') === 'openai-api' ? 'openai-api' : 'chatgpt-codex'
            const headerKey =
              typeof req.headers['x-openai-api-key'] === 'string'
                ? req.headers['x-openai-api-key'].trim()
                : ''
            const headerBaseUrl =
              typeof req.headers['x-openai-base-url'] === 'string'
                ? req.headers['x-openai-base-url'].trim().replace(/\/+$/, '')
                : ''
            const effectiveApiKey = headerKey || apiKey
            const effectiveBaseUrl = headerBaseUrl || apiBaseUrl

            if (provider === 'openai-api' && effectiveApiKey) {
              try {
                const resp = await fetch(`${effectiveBaseUrl}/models`, {
                  headers: { Authorization: `Bearer ${effectiveApiKey}` },
                })
                if (resp.ok) {
                  const data = (await resp.json()) as { data?: Array<{ id?: string }> }
                  const remoteIds = (data.data || [])
                    .map((m) => m.id || '')
                    .filter((id) => /^(deepseek|kimi|gpt-|o\d)/i.test(id))
                    .sort()
                  const ids = Array.from(new Set([...PINNED_API_MODELS, ...remoteIds]))
                  if (ids.length > 0) {
                    const modelInfos: ModelInfo[] = ids.map((id) => ({
                      id,
                      label: id,
                      defaultReasoningEffort: 'medium',
                      reasoningEfforts: /^(o\d|gpt-5|gpt-6)/i.test(id)
                        ? DEFAULT_REASONING_LEVELS
                        : [],
                    }))
                    sendJson(res, 200, { models: ids, modelInfos })
                    return
                  }
                }
              } catch {
                // fallback below
              }
            }

            const modelInfos =
              provider === 'openai-api'
                ? API_FALLBACK_MODELS
                : readCodexCachedModels()
            sendJson(res, 200, {
              models: modelInfos.map((m) => m.id),
              modelInfos,
            })
            return
          }

          if (url === '/api/ai/chat' && req.method === 'POST') {
            const body = (await readJsonBody(req)) as ChatRequestBody
            const provider = body.provider === 'openai-api' ? 'openai-api' : 'chatgpt-codex'
            const mode = body.mode === 'plan' ? 'plan' : 'execute'
            const model = typeof body.model === 'string' ? body.model.trim() : ''
            const reasoningEffort =
              typeof body.reasoningEffort === 'string' ? body.reasoningEffort.trim() : ''
            const messages = Array.isArray(body.messages) ? body.messages : []

            if (provider === 'chatgpt-codex') {
              const codex = getCodexStatus()
              if (!codex.installed) {
                sendJson(res, 400, {
                  error: 'CLI `codex` non trovato. Installalo con `npm i -g @openai/codex`.',
                })
                return
              }
              if (!codex.loggedIn) {
                sendJson(res, 401, {
                  error: 'ChatGPT non collegato. Premi "Collega ChatGPT" nel pannello AI.',
                })
                return
              }

              const tempImgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-codex-img-'))
              try {
                const useSchema = Array.isArray(body.tools) && body.tools.length > 0
                const { prompt, imagePaths } = buildCodexPrompt(
                  messages,
                  body.scoreContext,
                  body.tools,
                  mode,
                  tempImgDir,
                )
                const rawReply = await runCodexExec(
                  model,
                  reasoningEffort,
                  prompt,
                  imagePaths,
                  useSchema,
                  codex,
                )
                const parsed = parseCodexTurnOutput(rawReply)
                sendJson(res, 200, parsed)
              } finally {
                fs.rmSync(tempImgDir, { recursive: true, force: true })
              }
              return
            }

            // OpenAI API / OpenAI-compatible provider
            const effectiveApiKey =
              (typeof body.apiKey === 'string' ? body.apiKey.trim() : '') || apiKey
            const effectiveBaseUrl = (
              (typeof body.apiBaseUrl === 'string' ? body.apiBaseUrl.trim() : '') ||
              apiBaseUrl
            ).replace(/\/+$/, '')

            if (!effectiveApiKey) {
              sendJson(res, 401, {
                error: 'API Key non configurata. Inseriscila nel pannello AI (o in .env).',
              })
              return
            }

            // Keep system message static across steps so provider prefix caching hits
            const apiMessages: Array<Record<string, unknown>> = [
              {
                role: 'system',
                content: `${SYSTEM_PROMPT}${mode === 'plan' ? `\n\n${PLAN_MODE_PROMPT}` : ''}`,
              },
            ]

            let scoreCtxAttached = body.scoreContext === undefined || body.scoreContext === null
            let lastUserIdx = -1
            for (let i = messages.length - 1; i >= 0; i--) {
              if (messages[i].role === 'user') {
                lastUserIdx = i
                break
              }
            }

            for (let idx = 0; idx < messages.length; idx++) {
              const msg = messages[idx]
              if (msg.role === 'tool') {
                apiMessages.push({
                  role: 'tool',
                  tool_call_id: msg.toolCallId || '',
                  content: msg.content || '{}',
                })
                continue
              }
              if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
                apiMessages.push({
                  role: 'assistant',
                  content: msg.content || null,
                  tool_calls: msg.toolCalls.map((tc) => ({
                    id: tc.id,
                    type: 'function',
                    function: {
                      name: tc.name,
                      arguments: JSON.stringify(tc.arguments ?? {}),
                    },
                  })),
                })
                continue
              }

              const contentParts: Array<Record<string, unknown>> = []
              if (!scoreCtxAttached && idx === lastUserIdx) {
                contentParts.push({
                  type: 'text',
                  text: `[CONTESTO SPARTITO]\n${JSON.stringify(body.scoreContext)}`,
                })
                scoreCtxAttached = true
              }
              if (msg.content) {
                contentParts.push({ type: 'text', text: msg.content })
              }
              for (const att of msg.attachments || []) {
                if (att.kind === 'image' && att.dataUrl) {
                  contentParts.push({
                    type: 'image_url',
                    image_url: { url: att.dataUrl },
                  })
                } else if ((att.kind === 'video' || att.kind === 'pdf') && att.frames) {
                  contentParts.push({
                    type: 'text',
                    text:
                      att.kind === 'pdf'
                        ? `PDF allegato: ${att.name} (${att.frames.length} pagine estratte).`
                        : `Video allegato: ${att.name} (${att.frames.length} fotogrammi estratti).`,
                  })
                  for (const frame of att.frames) {
                    contentParts.push({
                      type: 'text',
                      text:
                        att.kind === 'pdf'
                          ? `Pagina ${frame.timestampLabel}:`
                          : `Fotogramma a ${frame.timestampLabel}:`,
                    })
                    contentParts.push({
                      type: 'image_url',
                      image_url: { url: frame.dataUrl },
                    })
                  }
                } else if (att.kind === 'file' && att.textContent) {
                  contentParts.push({
                    type: 'text',
                    text: `[File: ${att.name}]\n${att.textContent}`,
                  })
                }
              }
              apiMessages.push({
                role: msg.role,
                content:
                  contentParts.length === 1 && contentParts[0].type === 'text'
                    ? contentParts[0].text
                    : contentParts,
              })
            }

            const openAiTools =
              Array.isArray(body.tools) && body.tools.length > 0
                ? body.tools.map((t) => ({
                    type: 'function',
                    function: {
                      name: t.name,
                      description: t.description,
                      parameters: t.parameters,
                    },
                  }))
                : undefined

            const resp = await fetch(`${effectiveBaseUrl}/chat/completions`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${effectiveApiKey}`,
              },
              body: JSON.stringify({
                model: model || 'deepseek-v4.1-flash-1214',
                messages: apiMessages,
                ...(openAiTools ? { tools: openAiTools, tool_choice: 'auto' } : {}),
                ...(reasoningEffort &&
                isSafeReasoningEffort(reasoningEffort) &&
                /^(o\d|gpt-5|gpt-6)/i.test(model)
                  ? { reasoning_effort: reasoningEffort }
                  : {}),
              }),
            })
            const data = (await resp.json()) as {
              choices?: Array<{
                message?: {
                  content?: string | null
                  tool_calls?: Array<{
                    id?: string
                    function?: { name?: string; arguments?: string }
                  }>
                }
              }>
              error?: { message?: string }
            }
            if (!resp.ok) {
              sendJson(res, resp.status, {
                error: data.error?.message || `Errore API (${resp.status})`,
              })
              return
            }
            const choiceMsg = data.choices?.[0]?.message
            const reply = choiceMsg?.content || ''
            const toolCalls: IncomingToolCall[] = []
            for (let i = 0; i < (choiceMsg?.tool_calls?.length || 0); i++) {
              const tc = choiceMsg!.tool_calls![i]
              const name = tc.function?.name?.trim() || ''
              if (!name) continue
              let parsedArgs: Record<string, unknown> = {}
              if (typeof tc.function?.arguments === 'string') {
                try {
                  const obj = JSON.parse(tc.function.arguments)
                  if (obj && typeof obj === 'object') {
                    parsedArgs = obj as Record<string, unknown>
                  }
                } catch {
                  parsedArgs = {}
                }
              }
              toolCalls.push({
                id: tc.id || `call_${i + 1}`,
                name,
                arguments: parsedArgs,
              })
            }
            sendJson(res, 200, {
              reply,
              ...(toolCalls.length > 0 ? { toolCalls } : {}),
            })
            return
          }

          sendJson(res, 404, { error: 'Endpoint AI non trovato' })
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Errore interno AI bridge',
          })
        }
      })
    },
  }
}

interface NodeSqliteStatement {
  all: (...args: unknown[]) => Array<Record<string, unknown>>
  get: (...args: unknown[]) => Record<string, unknown> | undefined
  run: (...args: unknown[]) => { changes?: number }
}

interface NodeSqliteDatabase {
  exec: (sql: string) => void
  prepare: (sql: string) => NodeSqliteStatement
}

function extractSnapshotMeta(snapshot: Record<string, unknown>) {
  const title =
    typeof snapshot.title === 'string' && snapshot.title.trim()
      ? snapshot.title.trim()
      : 'Senza titolo'
  const subtitle = typeof snapshot.subtitle === 'string' ? snapshot.subtitle.trim() : ''
  const composer = typeof snapshot.composer === 'string' ? snapshot.composer.trim() : ''
  const tempo =
    typeof snapshot.tempo === 'string' && snapshot.tempo.trim()
      ? snapshot.tempo.trim()
      : typeof snapshot.tempo === 'number'
        ? String(snapshot.tempo)
        : '120'
  const voicesCount = Array.isArray(snapshot.voices) ? Math.max(1, snapshot.voices.length) : 1
  const pageCount =
    typeof snapshot.pageCount === 'number' && Number.isFinite(snapshot.pageCount)
      ? Math.max(1, Math.round(snapshot.pageCount))
      : 1
  const measuresObj =
    snapshot.measures && typeof snapshot.measures === 'object'
      ? (snapshot.measures as Record<string, unknown>)
      : {}
  let nonEmptyMeasures = 0
  for (const val of Object.values(measuresObj)) {
    if (Array.isArray(val) && val.length > 0) nonEmptyMeasures++
  }
  return { title, subtitle, composer, tempo, voicesCount, pageCount, nonEmptyMeasures }
}

function sqliteDevBridgePlugin(): Plugin {
  let dbPromise: Promise<NodeSqliteDatabase> | null = null

  async function getDb(): Promise<NodeSqliteDatabase> {
    if (!dbPromise) {
      dbPromise = (async () => {
        const sqliteMod = (await import('node:sqlite')) as {
          DatabaseSync: new (filename: string) => NodeSqliteDatabase
        }
        const dir = path.join(process.cwd(), '.musescore2')
        fs.mkdirSync(dir, { recursive: true })
        const db = new sqliteMod.DatabaseSync(path.join(dir, 'musescore.db'))
        db.exec(`
          PRAGMA foreign_keys = ON;
          PRAGMA journal_mode = WAL;
          PRAGMA synchronous = NORMAL;

          CREATE TABLE IF NOT EXISTS scores (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            subtitle TEXT NOT NULL DEFAULT '',
            composer TEXT NOT NULL DEFAULT '',
            tempo TEXT NOT NULL DEFAULT '120',
            voices_count INTEGER NOT NULL DEFAULT 1,
            page_count INTEGER NOT NULL DEFAULT 1,
            non_empty_measures INTEGER NOT NULL DEFAULT 0,
            snapshot_json TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );

          CREATE TABLE IF NOT EXISTS chat_messages (
            id TEXT PRIMARY KEY,
            score_id TEXT NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            mode TEXT,
            payload_json TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            seq INTEGER NOT NULL,
            FOREIGN KEY (score_id) REFERENCES scores(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_scores_updated_at
            ON scores(updated_at DESC);

          CREATE INDEX IF NOT EXISTS idx_chat_messages_score_seq
            ON chat_messages(score_id, seq ASC);
        `)
        return db
      })()
    }
    return dbPromise
  }

  const mapSummary = (row: Record<string, unknown>) => ({
    id: String(row.id),
    title: String(row.title),
    subtitle: String(row.subtitle ?? ''),
    composer: String(row.composer ?? ''),
    tempo: String(row.tempo ?? '120'),
    voicesCount: Number(row.voices_count ?? 1),
    pageCount: Number(row.page_count ?? 1),
    nonEmptyMeasures: Number(row.non_empty_measures ?? 0),
    messageCount: Number(row.message_count ?? 0),
    createdAt: Number(row.created_at ?? 0),
    updatedAt: Number(row.updated_at ?? 0),
  })

  const upsertScore = (
    db: NodeSqliteDatabase,
    id: string,
    snapshot: Record<string, unknown>,
    createdAt?: number,
  ) => {
    const now = Date.now()
    const meta = extractSnapshotMeta(snapshot)
    const snapshotJson = JSON.stringify(snapshot)
    db.prepare(`
      INSERT INTO scores (
        id, title, subtitle, composer, tempo,
        voices_count, page_count, non_empty_measures,
        snapshot_json, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        subtitle = excluded.subtitle,
        composer = excluded.composer,
        tempo = excluded.tempo,
        voices_count = excluded.voices_count,
        page_count = excluded.page_count,
        non_empty_measures = excluded.non_empty_measures,
        snapshot_json = excluded.snapshot_json,
        updated_at = excluded.updated_at
    `).run(
      id,
      meta.title,
      meta.subtitle,
      meta.composer,
      meta.tempo,
      meta.voicesCount,
      meta.pageCount,
      meta.nonEmptyMeasures,
      snapshotJson,
      createdAt ?? now,
      now,
    )
    const row = db
      .prepare(`
        SELECT
          s.id, s.title, s.subtitle, s.composer, s.tempo,
          s.voices_count, s.page_count, s.non_empty_measures,
          (SELECT COUNT(*) FROM chat_messages m WHERE m.score_id = s.id) AS message_count,
          s.created_at, s.updated_at
        FROM scores s
        WHERE s.id = ?
      `)
      .get(id)
    return row ? mapSummary(row) : null
  }

  return {
    name: 'musescore-sqlite-dev-bridge',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || ''
        const [pathname, query = ''] = rawUrl.split('?')
        if (!pathname.startsWith('/api/db/')) {
          next()
          return
        }

        try {
          const db = await getDb()

          if (pathname === '/api/db/scores' && req.method === 'GET') {
            const rows = db
              .prepare(`
                SELECT
                  s.id, s.title, s.subtitle, s.composer, s.tempo,
                  s.voices_count, s.page_count, s.non_empty_measures,
                  (SELECT COUNT(*) FROM chat_messages m WHERE m.score_id = s.id) AS message_count,
                  s.created_at, s.updated_at
                FROM scores s
                ORDER BY s.updated_at DESC
              `)
              .all()
            sendJson(res, 200, rows.map(mapSummary))
            return
          }

          if (pathname === '/api/db/score' && req.method === 'GET') {
            const id = new URLSearchParams(query).get('id')?.trim() || ''
            if (!id) {
              sendJson(res, 400, { error: 'ID mancante' })
              return
            }
            const row = db
              .prepare(`
                SELECT
                  s.id, s.title, s.subtitle, s.composer, s.tempo,
                  s.voices_count, s.page_count, s.non_empty_measures,
                  (SELECT COUNT(*) FROM chat_messages m WHERE m.score_id = s.id) AS message_count,
                  s.created_at, s.updated_at, s.snapshot_json
                FROM scores s
                WHERE s.id = ?
              `)
              .get(id)
            if (!row) {
              sendJson(res, 404, { error: 'Spartito non trovato' })
              return
            }
            const msgRows = db
              .prepare(`
                SELECT payload_json
                FROM chat_messages
                WHERE score_id = ?
                ORDER BY seq ASC, created_at ASC
              `)
              .all(id)
            const messages = msgRows
              .map((r) => {
                try {
                  return JSON.parse(String(r.payload_json))
                } catch {
                  return null
                }
              })
              .filter(Boolean)
            sendJson(res, 200, {
              summary: mapSummary(row),
              snapshot: JSON.parse(String(row.snapshot_json)),
              messages,
            })
            return
          }

          if (pathname === '/api/db/scores' && req.method === 'POST') {
            const body = (await readJsonBody(req)) as {
              id?: string
              snapshot?: Record<string, unknown>
              createdAt?: number
            }
            const id = typeof body.id === 'string' ? body.id.trim() : ''
            if (!id || !body.snapshot || typeof body.snapshot !== 'object') {
              sendJson(res, 400, { error: 'Payload spartito non valido' })
              return
            }
            const summary = upsertScore(db, id, body.snapshot, body.createdAt)
            sendJson(res, 200, summary)
            return
          }

          if (pathname === '/api/db/messages' && req.method === 'POST') {
            const body = (await readJsonBody(req)) as {
              scoreId?: string
              messages?: Array<Record<string, unknown>>
              snapshot?: Record<string, unknown>
            }
            const scoreId = typeof body.scoreId === 'string' ? body.scoreId.trim() : ''
            const messages = Array.isArray(body.messages) ? body.messages : []
            if (!scoreId) {
              sendJson(res, 400, { error: 'scoreId mancante' })
              return
            }
            const existing = db.prepare('SELECT 1 FROM scores WHERE id = ?').get(scoreId)
            if (!existing) {
              if (body.snapshot && typeof body.snapshot === 'object') {
                upsertScore(db, scoreId, body.snapshot)
              } else {
                sendJson(res, 404, { error: 'Spartito non trovato' })
                return
              }
            }
            const now = Date.now()
            db.exec('BEGIN')
            try {
              db.prepare('DELETE FROM chat_messages WHERE score_id = ?').run(scoreId)
              const insertStmt = db.prepare(`
                INSERT INTO chat_messages (
                  id, score_id, role, content, mode, payload_json, created_at, seq
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              `)
              for (let i = 0; i < messages.length; i++) {
                const msg = messages[i]
                const msgId =
                  typeof msg.id === 'string' && msg.id.trim()
                    ? msg.id.trim()
                    : `${scoreId}-m-${i}`
                const role = typeof msg.role === 'string' ? msg.role : 'assistant'
                const content = typeof msg.content === 'string' ? msg.content : ''
                const mode = typeof msg.mode === 'string' ? msg.mode : null
                const createdAt =
                  typeof msg.createdAt === 'number' && Number.isFinite(msg.createdAt)
                    ? Math.round(msg.createdAt)
                    : now
                insertStmt.run(
                  msgId,
                  scoreId,
                  role,
                  content,
                  mode,
                  JSON.stringify(msg),
                  createdAt,
                  i,
                )
              }
              db.prepare('UPDATE scores SET updated_at = ? WHERE id = ?').run(now, scoreId)
              db.exec('COMMIT')
            } catch (err) {
              db.exec('ROLLBACK')
              throw err
            }
            sendJson(res, 200, { ok: true })
            return
          }

          if (pathname === '/api/db/score' && req.method === 'DELETE') {
            const id = new URLSearchParams(query).get('id')?.trim() || ''
            if (!id) {
              sendJson(res, 400, { error: 'ID mancante' })
              return
            }
            const info = db.prepare('DELETE FROM scores WHERE id = ?').run(id)
            sendJson(res, 200, { deleted: Number(info.changes ?? 0) > 0 })
            return
          }

          sendJson(res, 404, { error: 'Endpoint DB non trovato' })
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : 'Errore SQLite',
          })
        }
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    clearScreen: false,
    plugins: [
      react(),
      ...(command === 'build' ? [babel({ presets: [reactCompilerPreset()] })] : []),
      aiBridgePlugin(env),
      sqliteDevBridgePlugin(),
    ],
    server: {
      watch: {
        ignored: ['**/src-tauri/**', '**/.musescore2/**'],
      },
      warmup: {
        clientFiles: ['./src/main.tsx'],
      },
    },
    optimizeDeps: {
      entries: ['index.html'],
    },
    build: {
      target: 'es2022',
    },
  }
})
