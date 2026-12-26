import { buildCompactScoreContext } from './aiTools'
import { importFromMidiBytes } from '../music/io/midiFile'
import {
  compactMscxXmlForAi,
  extractMscxFromMsczBytes,
  importFromMscxXml,
} from '../music/io/musescoreFile'
import {
  gunzipBytes,
  isGzipBytes,
  isZipBytes,
  readZipEntries,
} from '../music/io/zipReader'

export interface VideoFrame {
  timestampSec: number
  timestampLabel: string
  dataUrl: string
}

export interface ParsedUniversalFile {
  text: string
  truncated: boolean
  previewUrl?: string
  detectedFormat?: string
}

let pdfJsPromise: Promise<typeof import('pdfjs-dist')> | null = null

async function loadPdfJs(): Promise<typeof import('pdfjs-dist')> {
  if (!pdfJsPromise) {
    pdfJsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjsLib, workerMod]) => {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default
      return pdfjsLib
    })
  }
  return pdfJsPromise
}

function formatTimestamp(sec: number): string {
  const whole = Math.max(0, Math.floor(sec))
  const m = Math.floor(whole / 60)
  const s = whole % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      cleanup()
      resolve()
    }
    const onError = () => {
      cleanup()
      reject(new Error('Impossibile leggere il fotogramma del video'))
    }
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked)
      video.removeEventListener('error', onError)
    }
    video.addEventListener('seeked', onSeeked)
    video.addEventListener('error', onError)
    video.currentTime = timeSec
  })
}

export async function extractVideoFrames(
  file: File,
  maxFrames = 6,
  maxDim = 1024,
): Promise<{ durationSec: number; frames: VideoFrame[] }> {
  const objectUrl = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'metadata'
  video.src = objectUrl

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve()
      video.onerror = () => reject(new Error('Formato video non supportato dal browser'))
    })

    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0
    const count = durationSec < 1 ? 1 : Math.min(maxFrames, Math.max(2, Math.ceil(durationSec / 4)))

    const srcW = video.videoWidth || 640
    const srcH = video.videoHeight || 360
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(srcW * scale))
    canvas.height = Math.max(1, Math.round(srcH * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Canvas 2D non disponibile')
    }

    const frames: VideoFrame[] = []
    for (let i = 0; i < count; i++) {
      const ratio = count === 1 ? 0 : (i + 0.5) / count
      const targetTime = Math.min(Math.max(0, durationSec - 0.05), durationSec * ratio)
      await seekVideo(video, targetTime)
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      frames.push({
        timestampSec: targetTime,
        timestampLabel: formatTimestamp(targetTime),
        dataUrl: canvas.toDataURL('image/jpeg', 0.78),
      })
    }

    return { durationSec, frames }
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(objectUrl)
  }
}

export function readImageDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error(`Impossibile leggere l'immagine ${file.name}`))
    reader.readAsDataURL(file)
  })
}

export async function extractPdfPages(
  file: File,
  maxPages = 8,
  maxDim = 1400,
): Promise<{ totalPages: number; pages: VideoFrame[] }> {
  const [pdfjsLib, buf] = await Promise.all([loadPdfJs(), file.arrayBuffer()])
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) })
  const pdf = await loadingTask.promise
  try {
    const totalPages = pdf.numPages
    const count = Math.min(totalPages, maxPages)
    const pages: VideoFrame[] = []

    for (let pageNum = 1; pageNum <= count; pageNum++) {
      const page = await pdf.getPage(pageNum)
      const baseViewport = page.getViewport({ scale: 1 })
      const scale = Math.min(2.2, maxDim / Math.max(baseViewport.width, baseViewport.height, 1))
      const viewport = page.getViewport({ scale })

      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(viewport.width))
      canvas.height = Math.max(1, Math.round(viewport.height))
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        throw new Error('Canvas 2D non disponibile per il PDF')
      }
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)

      await page.render({ canvasContext: ctx, canvas, viewport }).promise
      pages.push({
        timestampSec: pageNum,
        timestampLabel: `p.${pageNum}`,
        dataUrl: canvas.toDataURL('image/jpeg', 0.85),
      })
    }

    return { totalPages, pages }
  } finally {
    await loadingTask.destroy()
  }
}

function startsWithBytes(bytes: Uint8Array, sig: number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false
  for (let i = 0; i < sig.length; i++) {
    if (bytes[offset + i] !== sig[i]) return false
  }
  return true
}

function detectBinarySignature(bytes: Uint8Array, fileName: string): string {
  const lower = fileName.toLowerCase()
  if (isZipBytes(bytes)) {
    if (lower.endsWith('.mscz')) return 'MuseScore compresso (.mscz / ZIP)'
    if (lower.endsWith('.mxl')) return 'MusicXML compresso (.mxl / ZIP)'
    if (lower.endsWith('.gp')) return 'Guitar Pro (.gp / ZIP)'
    if (lower.endsWith('.docx')) return 'Microsoft Word (.docx / ZIP)'
    if (lower.endsWith('.xlsx')) return 'Microsoft Excel (.xlsx / ZIP)'
    if (lower.endsWith('.pptx')) return 'Microsoft PowerPoint (.pptx / ZIP)'
    if (lower.endsWith('.odt')) return 'OpenDocument Text (.odt / ZIP)'
    return 'Archivio ZIP'
  }
  if (startsWithBytes(bytes, [0x4d, 0x54, 0x68, 0x64])) return 'Standard MIDI File (.mid)'
  if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46])) return 'Documento PDF'
  if (isGzipBytes(bytes)) return 'Archivio GZIP (.gz)'
  if (startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWithBytes(bytes, [0x57, 0x41, 0x56, 0x45], 8)) {
    return 'Audio WAV (RIFF)'
  }
  if (startsWithBytes(bytes, [0x49, 0x44, 0x33]) || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) {
    return 'Audio MP3'
  }
  if (startsWithBytes(bytes, [0x66, 0x4c, 0x61, 0x43])) return 'Audio FLAC'
  if (startsWithBytes(bytes, [0x4f, 0x67, 0x67, 0x53])) return 'Audio/Container OGG'
  if (startsWithBytes(bytes, [0x66, 0x74, 0x79, 0x70], 4)) return 'Media MP4/M4A'
  if (startsWithBytes(bytes, [0x53, 0x51, 0x4c, 0x69, 0x74, 0x65])) return 'Database SQLite'
  if (startsWithBytes(bytes, [0x52, 0x61, 0x72, 0x21])) return 'Archivio RAR'
  if (startsWithBytes(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return 'Archivio 7-Zip'
  if (startsWithBytes(bytes, [0x00, 0x61, 0x73, 0x6d])) return 'WebAssembly (.wasm)'
  if (startsWithBytes(bytes, [0x7f, 0x45, 0x4c, 0x46])) return 'Binario ELF'
  if (startsWithBytes(bytes, [0x4d, 0x5a])) return 'Eseguibile/Libreria Windows (PE)'
  const asciiHead = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 64)))
  if (asciiHead.includes('FICHIER GUITAR PRO')) return 'Guitar Pro binario (.gp3/.gp4/.gp5)'
  if (asciiHead.includes('BCFZ') || asciiHead.includes('BCFS')) return 'Guitar Pro 6 (.gpx)'
  if (asciiHead.includes('SIBELIUS')) return 'Sibelius (.sib)'
  if (lower.endsWith('.mus') || lower.endsWith('.musx')) return 'Finale (.mus/.musx)'
  return 'File binario generico'
}

function isAudioBytes(bytes: Uint8Array, mimeType: string, fileName: string): boolean {
  if (mimeType.startsWith('audio/')) return true
  if (/\.(mp3|wav|ogg|flac|m4a|aac|opus|aiff|aif)$/i.test(fileName)) return true
  return (
    (startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46]) &&
      startsWithBytes(bytes, [0x57, 0x41, 0x56, 0x45], 8)) ||
    startsWithBytes(bytes, [0x49, 0x44, 0x33]) ||
    startsWithBytes(bytes, [0x66, 0x4c, 0x61, 0x43]) ||
    startsWithBytes(bytes, [0x4f, 0x67, 0x67, 0x53])
  )
}

function extractReadableStrings(bytes: Uint8Array, maxChars = 10000): string[] {
  const maxScan = Math.min(bytes.length, 512 * 1024)
  const results: string[] = []
  const seen = new Set<string>()
  let totalChars = 0
  let current = ''

  const flush = () => {
    const trimmed = current.trim()
    current = ''
    if (trimmed.length < 4) return
    // Skip low-entropy noise strings
    if (/^(.)\1{5,}$/.test(trimmed)) return
    if (seen.has(trimmed)) return
    seen.add(trimmed)
    results.push(trimmed)
    totalChars += trimmed.length + 1
  }

  for (let i = 0; i < maxScan && totalChars < maxChars; i++) {
    const b = bytes[i]
    if ((b >= 0x20 && b <= 0x7e) || b === 0x09) {
      current += String.fromCharCode(b)
      if (current.length >= 240) flush()
    } else {
      flush()
    }
  }
  flush()
  return results
}

function formatHexHeader(bytes: Uint8Array, maxBytes = 256): string {
  const len = Math.min(bytes.length, maxBytes)
  const lines: string[] = []
  for (let offset = 0; offset < len; offset += 16) {
    const hexParts: string[] = []
    let ascii = ''
    for (let i = 0; i < 16; i++) {
      if (offset + i < len) {
        const b = bytes[offset + i]
        hexParts.push(b.toString(16).padStart(2, '0'))
        ascii += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.'
      } else {
        hexParts.push('  ')
      }
    }
    lines.push(`${offset.toString(16).padStart(4, '0')}: ${hexParts.join(' ')}  |${ascii}|`)
  }
  return lines.join('\n')
}

function stripOfficeXmlToText(xml: string): string {
  return xml
    .replace(/<\/(w:p|text:p|p|tr|row|li)>/gi, '\n')
    .replace(/<(w:tab|tab)\b[^>]*\/>/gi, '\t')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function looksLikeTextBytes(bytes: Uint8Array): 'utf16le' | 'utf16be' | 'utf8' | null {
  if (bytes.length === 0) return 'utf8'
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf16le'
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf16be'
  const sampleLen = Math.min(bytes.length, 4096)
  let nonText = 0
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i]
    if (b === 0) return null
    if (b < 0x09 || (b > 0x0d && b < 0x20)) nonText++
  }
  return nonText / sampleLen < 0.08 ? 'utf8' : null
}

async function probeAudioMetadata(
  bytes: Uint8Array,
  mimeType: string,
): Promise<{ durationSec?: number; sampleRate?: number; channels?: number }> {
  if (typeof window === 'undefined' || bytes.byteLength > 25 * 1024 * 1024) return {}
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) return {}
  let ctx: AudioContext | null = null
  try {
    ctx = new AudioCtx()
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    const buf = await ctx.decodeAudioData(copy as ArrayBuffer)
    return {
      durationSec: Math.round(buf.duration * 100) / 100,
      sampleRate: buf.sampleRate,
      channels: buf.numberOfChannels,
    }
  } catch {
    void mimeType
    return {}
  } finally {
    if (ctx) void ctx.close().catch(() => undefined)
  }
}

function clampText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false }
  return { text: text.slice(0, maxChars), truncated: true }
}

/**
 * Universal reader for ANY binary or text byte buffer so the AI agent can inspect
 * `.mscz`, `.mxl`, `.mid`, `.gp`, `.docx`, `.odt`, `.zip`, `.gz`, audio, plain text,
 * or unknown binary files without ever rejecting an upload.
 */
export async function inspectUniversalBytes(
  bytes: Uint8Array,
  fileName: string,
  mimeType = '',
  maxChars = 32000,
): Promise<ParsedUniversalFile> {
  const lower = fileName.toLowerCase()
  const detectedFormat = detectBinarySignature(bytes, fileName)

  // 1. ZIP containers (.mscz, .mxl, .gp, .docx, .odt, .zip, ...)
  if (isZipBytes(bytes)) {
    try {
      const entries = readZipEntries(bytes)
      const hasMscx =
        lower.endsWith('.mscz') ||
        entries.some((e) => !e.isDirectory && e.name.toLowerCase().endsWith('.mscx'))

      if (hasMscx) {
        const { mscxName, mscxXml, thumbnailDataUrl, entryNames } =
          await extractMscxFromMsczBytes(bytes)
        let parsedSummaryBlock = ''
        try {
          const snapshot = importFromMscxXml(mscxXml, fileName)
          const compact = buildCompactScoreContext(snapshot)
          parsedSummaryBlock = `SPARTITO DECODIFICATO (formato compatibile con i tool):\n${JSON.stringify(compact)}\n\n`
        } catch {
          // If XML structure is non-standard, fall back directly to raw XML below
        }
        const header = [
          `[File MuseScore .mscz estratto: ${fileName} (${formatBytes(bytes.length)})]`,
          `File interni (${entryNames.length}): ${entryNames.slice(0, 20).join(', ')}`,
          `Sorgente XML: ${mscxName}`,
          '',
        ].join('\n')
        const remainingBudget = parsedSummaryBlock
          ? Math.max(0, maxChars - header.length - parsedSummaryBlock.length - 64)
          : Math.max(4000, maxChars - header.length - 64)
        const compactXml =
          remainingBudget >= 1000
            ? compactMscxXmlForAi(mscxXml, remainingBudget)
            : { text: '', truncated: false }
        const combined = compactXml.text
          ? `${header}${parsedSummaryBlock}XML MUSESCORE (${mscxName}):\n${compactXml.text}`
          : `${header}${parsedSummaryBlock}`
        const clamped = clampText(combined, maxChars)
        return {
          text: clamped.text,
          truncated: clamped.truncated || compactXml.truncated,
          previewUrl: thumbnailDataUrl,
          detectedFormat: 'MuseScore (.mscz)',
        }
      }

      // Office documents inside ZIP (.docx / .odt)
      const docxEntry = entries.find((e) => e.name.toLowerCase() === 'word/document.xml')
      if (docxEntry) {
        const plain = stripOfficeXmlToText(await docxEntry.readText())
        const clamped = clampText(
          `[Documento Word .docx estratto: ${fileName}]\n\n${plain}`,
          maxChars,
        )
        return { ...clamped, detectedFormat: 'Word (.docx)' }
      }
      const odtEntry = entries.find((e) => e.name.toLowerCase() === 'content.xml')
      if (odtEntry && lower.endsWith('.odt')) {
        const plain = stripOfficeXmlToText(await odtEntry.readText())
        const clamped = clampText(
          `[Documento OpenDocument .odt estratto: ${fileName}]\n\n${plain}`,
          maxChars,
        )
        return { ...clamped, detectedFormat: 'OpenDocument (.odt)' }
      }

      // Generic ZIP / .mxl / .gp / code archives
      const entryList = entries
        .filter((e) => !e.isDirectory)
        .slice(0, 40)
        .map((e) => `- ${e.name} (${formatBytes(e.uncompressedSize)})`)
        .join('\n')

      const prioritized = entries
        .filter(
          (e) =>
            !e.isDirectory &&
            !e.name.toLowerCase().startsWith('meta-inf/') &&
            /\.(musicxml|xml|gpif|mscx|json|txt|md|abc|csv|ly|mei|krn)$/i.test(e.name),
        )
        .sort((a, b) => {
          const score = (n: string) =>
            /\.(musicxml|mscx|gpif)$/i.test(n) ? 0 : /\.xml$/i.test(n) ? 1 : 2
          return score(a.name) - score(b.name)
        })

      const sections: string[] = [
        `[${detectedFormat}: ${fileName} (${formatBytes(bytes.length)})]`,
        `Contenuto archivio (${entries.length} voci):`,
        entryList,
      ]

      let used = sections.join('\n').length
      let truncated = false
      for (const entry of prioritized.slice(0, 4)) {
        if (used >= maxChars - 500) {
          truncated = true
          break
        }
        try {
          const text = await entry.readText()
          const room = maxChars - used - 120
          const slice = text.length > room ? text.slice(0, room) : text
          if (text.length > room) truncated = true
          sections.push(`\n--- ${entry.name} ---\n${slice}`)
          used += slice.length + entry.name.length + 20
        } catch {
          // skip unreadable entry
        }
      }

      const clamped = clampText(sections.join('\n'), maxChars)
      return {
        text: clamped.text,
        truncated: clamped.truncated || truncated,
        detectedFormat,
      }
    } catch {
      // Fall through to generic binary inspection if ZIP is malformed
    }
  }

  // 2. Binary MIDI (.mid / .midi)
  if (startsWithBytes(bytes, [0x4d, 0x54, 0x68, 0x64])) {
    try {
      const snapshot = importFromMidiBytes(bytes, fileName)
      const compact = buildCompactScoreContext(snapshot)
      const text = [
        `[File MIDI decodificato: ${fileName} (${formatBytes(bytes.length)})]`,
        JSON.stringify(compact, null, 2),
      ].join('\n')
      const clamped = clampText(text, maxChars)
      return { ...clamped, detectedFormat: 'MIDI (.mid)' }
    } catch {
      // Fall through to generic binary inspection
    }
  }

  // 3. GZIP compressed stream (.gz)
  if (isGzipBytes(bytes)) {
    try {
      const inner = await gunzipBytes(bytes)
      const innerName = fileName.replace(/\.gz$/i, '') || `${fileName}.bin`
      return await inspectUniversalBytes(inner, innerName, '', maxChars)
    } catch {
      // Fall through to generic binary inspection
    }
  }

  // 4. Plain text (UTF-8 / UTF-16)
  const textEncoding = looksLikeTextBytes(bytes)
  if (textEncoding) {
    const raw = new TextDecoder(textEncoding).decode(bytes)
    if (lower.endsWith('.mscx')) {
      const compact = compactMscxXmlForAi(raw, maxChars)
      return {
        text: compact.text,
        truncated: compact.truncated,
        detectedFormat: 'MuseScore XML (.mscx)',
      }
    }
    const clamped = clampText(raw, maxChars)
    return { ...clamped, detectedFormat: 'Testo' }
  }

  // 5. Audio binary metadata + embedded tags
  if (isAudioBytes(bytes, mimeType, fileName)) {
    const meta = await probeAudioMetadata(bytes, mimeType)
    const tags = extractReadableStrings(bytes, 3000).slice(0, 40)
    const lines = [
      `[File audio: ${fileName} (${formatBytes(bytes.length)})]`,
      `Formato rilevato: ${detectedFormat}`,
      ...(meta.durationSec !== undefined ? [`Durata: ${meta.durationSec}s`] : []),
      ...(meta.sampleRate !== undefined ? [`Sample rate: ${meta.sampleRate} Hz`] : []),
      ...(meta.channels !== undefined ? [`Canali: ${meta.channels}`] : []),
      'Nota: il modello non riceve la forma d’onda grezza; usa metadati/tag oppure chiedi all’utente MIDI/MusicXML per trascrizione esatta nota per nota.',
    ]
    if (tags.length > 0) {
      lines.push('\nStringhe/tag estratti:\n' + tags.join('\n'))
    }
    const clamped = clampText(lines.join('\n'), maxChars)
    return { ...clamped, detectedFormat }
  }

  // 6. Generic / proprietary binary fallback (never rejects!)
  const strings = extractReadableStrings(bytes, Math.min(12000, Math.floor(maxChars * 0.6)))
  const hexDump = formatHexHeader(bytes, 256)
  const lines = [
    `[File binario ispezionato: ${fileName} (${formatBytes(bytes.length)})]`,
    `Tipo MIME: ${mimeType || 'sconosciuto'}`,
    `Formato rilevato dai magic bytes: ${detectedFormat}`,
    'Nota: file binario non testuale; di seguito header esadecimale e stringhe leggibili estratte dal binario.',
    '',
    '--- HEADER HEX (primi 256 byte) ---',
    hexDump,
  ]
  if (strings.length > 0) {
    lines.push('', `--- STRINGHE LEGGIBILI ESTRATTE (${strings.length}) ---`, strings.join('\n'))
  }
  const clamped = clampText(lines.join('\n'), maxChars)
  return { ...clamped, detectedFormat }
}

export async function readAnyFileAttachment(
  file: File,
  maxChars = 32000,
): Promise<ParsedUniversalFile> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  return inspectUniversalBytes(bytes, file.name, file.type, maxChars)
}

export async function readTextAttachment(
  file: File,
  maxChars = 32000,
): Promise<{ text: string; truncated: boolean }> {
  const res = await readAnyFileAttachment(file, maxChars)
  return { text: res.text, truncated: res.truncated }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
