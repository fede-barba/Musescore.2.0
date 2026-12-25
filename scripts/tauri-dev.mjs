import { spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const host = '127.0.0.1'

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, host, () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Impossibile ottenere una porta libera')))
        return
      }
      const { port } = addr
      server.close((err) => (err ? reject(err) : resolve(port)))
    })
  })
}

function canConnect(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port })
    socket.setTimeout(500)
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => {
      socket.destroy()
      resolve(false)
    })
    socket.once('timeout', () => {
      socket.destroy()
      resolve(false)
    })
  })
}

async function waitForPort(port, viteProc, timeoutMs = 30000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (viteProc.exitCode !== null) {
      throw new Error(`Vite è terminato in anticipo (codice ${viteProc.exitCode})`)
    }
    if (await canConnect(port)) return
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`Timeout in attesa di Vite su http://${host}:${port}`)
}

async function main() {
  const port = await getFreePort()
  const devUrl = `http://${host}:${port}`
  const viteBin = path.resolve(rootDir, 'node_modules', 'vite', 'bin', 'vite.js')
  const tauriBin = path.resolve(rootDir, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')

  let tauriProc = null
  let shuttingDown = false

  const viteProc = spawn(
    process.execPath,
    [viteBin, '--host', host, '--port', String(port), '--strictPort'],
    { cwd: rootDir, stdio: 'inherit' },
  )

  const cleanup = () => {
    if (shuttingDown) return
    shuttingDown = true
    if (tauriProc && tauriProc.exitCode === null) tauriProc.kill()
    if (viteProc.exitCode === null) viteProc.kill()
  }

  process.on('SIGINT', () => {
    cleanup()
    process.exit(130)
  })
  process.on('SIGTERM', () => {
    cleanup()
    process.exit(143)
  })
  process.on('exit', cleanup)

  await waitForPort(port, viteProc)

  const overrideConfig = JSON.stringify({
    build: {
      beforeDevCommand: '',
      devUrl,
    },
  })

  const extraArgs = process.argv.slice(2)
  console.log(`[tauri:dev] Vite attivo su ${devUrl}`)

  tauriProc = spawn(
    process.execPath,
    [tauriBin, 'dev', '--config', overrideConfig, ...extraArgs],
    { cwd: rootDir, stdio: 'inherit' },
  )

  tauriProc.on('exit', (code, signal) => {
    cleanup()
    if (signal) {
      process.kill(process.pid, signal)
      return
    }
    process.exit(code ?? 0)
  })

  viteProc.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`[tauri:dev] Vite terminato in modo imprevisto (codice ${code})`)
      cleanup()
      process.exit(code ?? 1)
    }
  })
}

main().catch((err) => {
  console.error('[tauri:dev]', err instanceof Error ? err.message : err)
  process.exit(1)
})
