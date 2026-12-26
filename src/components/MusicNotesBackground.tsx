import { useEffect, useRef } from 'react'

type NoteKind = 'quarter' | 'eighth' | 'beamed' | 'doubleBeamed' | 'half' | 'sharp'

interface FloatingNote {
  x: number
  y: number
  size: number
  speedY: number
  swayAmp: number
  swayFreq: number
  phase: number
  rotation: number
  rotationSpeed: number
  opacity: number
  kind: NoteKind
  hue: string
}

const NOTE_KINDS: NoteKind[] = ['quarter', 'eighth', 'beamed', 'doubleBeamed', 'half', 'sharp']
const COLORS_LIGHT = ['#4f46e5', '#6366f1', '#7c3aed', '#8b5cf6', '#a78bfa']
const COLORS_DARK = ['#818cf8', '#a5b4fc', '#a78bfa', '#c4b5fd', '#6366f1']

function createNote(width: number, height: number, isDark: boolean, scatterY = false): FloatingNote {
  const depth = 0.4 + Math.random() * 0.8
  const palette = isDark ? COLORS_DARK : COLORS_LIGHT

  return {
    x: Math.random() * width,
    y: scatterY ? Math.random() * height : height + 40 + Math.random() * 120,
    size: 16 * depth + 10,
    speedY: 14 * depth + 6,
    swayAmp: 12 + Math.random() * 20,
    swayFreq: 0.4 + Math.random() * 0.6,
    phase: Math.random() * Math.PI * 2,
    rotation: (Math.random() - 0.5) * 0.35,
    rotationSpeed: (Math.random() - 0.5) * 0.12,
    opacity: (isDark ? 0.18 : 0.14) + depth * 0.12,
    kind: NOTE_KINDS[Math.floor(Math.random() * NOTE_KINDS.length)],
    hue: palette[Math.floor(Math.random() * palette.length)],
  }
}

function drawNote(ctx: CanvasRenderingContext2D, note: FloatingNote) {
  const s = note.size
  ctx.save()
  ctx.globalAlpha = note.opacity
  ctx.fillStyle = note.hue
  ctx.strokeStyle = note.hue
  ctx.lineWidth = Math.max(1.8, s * 0.085)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const drawHead = (cx: number, cy: number, hollow = false) => {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(-0.32)
    ctx.beginPath()
    ctx.ellipse(0, 0, s * 0.24, s * 0.17, 0, 0, Math.PI * 2)
    if (hollow) {
      ctx.stroke()
    } else {
      ctx.fill()
    }
    ctx.restore()
  }

  switch (note.kind) {
    case 'quarter': {
      drawHead(0, s * 0.35)
      ctx.beginPath()
      ctx.moveTo(s * 0.2, s * 0.31)
      ctx.lineTo(s * 0.2, -s * 0.55)
      ctx.stroke()
      break
    }
    case 'half': {
      drawHead(0, s * 0.35, true)
      ctx.beginPath()
      ctx.moveTo(s * 0.2, s * 0.31)
      ctx.lineTo(s * 0.2, -s * 0.55)
      ctx.stroke()
      break
    }
    case 'eighth': {
      drawHead(0, s * 0.35)
      ctx.beginPath()
      ctx.moveTo(s * 0.2, s * 0.31)
      ctx.lineTo(s * 0.2, -s * 0.55)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(s * 0.2, -s * 0.55)
      ctx.bezierCurveTo(s * 0.58, -s * 0.42, s * 0.62, -s * 0.08, s * 0.38, s * 0.08)
      ctx.stroke()
      break
    }
    case 'beamed': {
      drawHead(-s * 0.36, s * 0.38)
      drawHead(s * 0.36, s * 0.24)
      ctx.beginPath()
      ctx.moveTo(-s * 0.16, s * 0.34)
      ctx.lineTo(-s * 0.16, -s * 0.42)
      ctx.moveTo(s * 0.56, s * 0.2)
      ctx.lineTo(s * 0.56, -s * 0.56)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(-s * 0.16, -s * 0.42)
      ctx.lineTo(s * 0.56, -s * 0.56)
      ctx.lineWidth = Math.max(3, s * 0.14)
      ctx.stroke()
      break
    }
    case 'doubleBeamed': {
      drawHead(-s * 0.36, s * 0.4)
      drawHead(s * 0.36, s * 0.26)
      ctx.beginPath()
      ctx.moveTo(-s * 0.16, s * 0.36)
      ctx.lineTo(-s * 0.16, -s * 0.44)
      ctx.moveTo(s * 0.56, s * 0.22)
      ctx.lineTo(s * 0.56, -s * 0.58)
      ctx.stroke()
      ctx.lineWidth = Math.max(2.4, s * 0.11)
      ctx.beginPath()
      ctx.moveTo(-s * 0.16, -s * 0.44)
      ctx.lineTo(s * 0.56, -s * 0.58)
      ctx.moveTo(-s * 0.16, -s * 0.22)
      ctx.lineTo(s * 0.56, -s * 0.36)
      ctx.stroke()
      break
    }
    case 'sharp': {
      ctx.beginPath()
      ctx.moveTo(-s * 0.14, -s * 0.45)
      ctx.lineTo(-s * 0.14, s * 0.45)
      ctx.moveTo(s * 0.14, -s * 0.45)
      ctx.lineTo(s * 0.14, s * 0.45)
      ctx.moveTo(-s * 0.34, -s * 0.1)
      ctx.lineTo(s * 0.34, -s * 0.24)
      ctx.moveTo(-s * 0.34, s * 0.22)
      ctx.lineTo(s * 0.34, s * 0.08)
      ctx.stroke()
      break
    }
  }

  ctx.restore()
}

export function MusicNotesBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const isDark = true
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let width = window.innerWidth
    let height = window.innerHeight
    let dpr = Math.min(window.devicePixelRatio || 1, 2)
    let notes: FloatingNote[] = []
    let animationId = 0
    let lastTime = performance.now()
    let elapsed = 0
    let cachedGlow: CanvasGradient | null = null

    const rebuildGlow = () => {
      const glow = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        0,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.55,
      )
      glow.addColorStop(0, isDark ? 'rgba(99, 102, 241, 0.12)' : 'rgba(124, 58, 237, 0.07)')
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)')
      cachedGlow = glow
    }

    const resize = () => {
      width = window.innerWidth
      height = window.innerHeight
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      rebuildGlow()

      const targetCount = Math.max(18, Math.min(42, Math.floor((width * height) / 36000)))
      if (notes.length < targetCount) {
        for (let i = notes.length; i < targetCount; i++) {
          notes.push(createNote(width, height, isDark, true))
        }
      } else if (notes.length > targetCount) {
        notes = notes.slice(0, targetCount)
      }
    }

    const drawStaffLines = (dark: boolean) => {
      const centerY = height * 0.5
      const gap = 16
      ctx.save()
      ctx.strokeStyle = dark ? 'rgba(129, 140, 248, 0.08)' : 'rgba(79, 70, 229, 0.06)'
      ctx.lineWidth = 1
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath()
        for (let x = 0; x <= width; x += 24) {
          const wave = Math.sin(x * 0.0028 + elapsed * 0.45 + i * 0.12) * 18
          const y = centerY + i * gap + wave
          if (x === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.stroke()
      }
      ctx.restore()
    }

    const render = (now: number) => {
      if (document.hidden) {
        animationId = 0
        return
      }
      const dt = Math.min((now - lastTime) / 1000, 0.05)
      lastTime = now
      if (!reducedMotion) elapsed += dt

      ctx.clearRect(0, 0, width, height)

      if (cachedGlow) {
        ctx.fillStyle = cachedGlow
        ctx.fillRect(0, 0, width, height)
      }

      drawStaffLines(isDark)

      for (let i = 0; i < notes.length; i++) {
        const note = notes[i]
        if (!reducedMotion) {
          note.y -= note.speedY * dt
          note.rotation += note.rotationSpeed * dt
          if (note.y < -60) {
            notes[i] = createNote(width, height, isDark, false)
            continue
          }
        }

        const swayX = Math.sin(elapsed * note.swayFreq + note.phase) * note.swayAmp
        ctx.save()
        ctx.translate(note.x + swayX, note.y)
        ctx.rotate(note.rotation)
        drawNote(ctx, note)
        ctx.restore()
      }

      if (!reducedMotion) {
        animationId = requestAnimationFrame(render)
      }
    }

    const handleVisibilityChange = () => {
      if (!document.hidden && !reducedMotion && animationId === 0) {
        lastTime = performance.now()
        animationId = requestAnimationFrame(render)
      }
    }

    resize()
    render(performance.now())
    window.addEventListener('resize', resize)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      cancelAnimationFrame(animationId)
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [])

  return <canvas ref={canvasRef} className="music-notes-bg" aria-hidden="true" />
}
