export interface VideoFrame {
  timestampSec: number
  timestampLabel: string
  dataUrl: string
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

export async function readTextAttachment(
  file: File,
  maxChars = 24000,
): Promise<{ text: string; truncated: boolean }> {
  const headBytes = new Uint8Array(await file.slice(0, 2048).arrayBuffer())
  if (headBytes.some((b) => b === 0)) {
    throw new Error(`Formato binario non supportato: ${file.name}. Usa PDF, immagini, video o file di testo/MusicXML.`)
  }
  const raw = await file.text()
  if (raw.length <= maxChars) {
    return { text: raw, truncated: false }
  }
  return { text: raw.slice(0, maxChars), truncated: true }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
