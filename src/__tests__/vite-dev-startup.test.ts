import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveConfig } from 'vite'
import { describe, expect, it } from 'vitest'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

describe('vite dev startup performance guardrails', () => {
  it('ignores src-tauri in the dev file watcher so Rust target artifacts do not saturate fs', async () => {
    const config = await resolveConfig({ root: rootDir }, 'serve', 'development')
    const ignored = config.server.watch?.ignored
    const patterns = Array.isArray(ignored) ? ignored : ignored ? [ignored] : []
    expect(patterns.some((p) => String(p).includes('src-tauri'))).toBe(true)
  })

  it('scopes optimizeDeps.entries to index.html so dep scanning skips src-tauri HTML artifacts', async () => {
    const config = await resolveConfig({ root: rootDir }, 'serve', 'development')
    const entries = config.optimizeDeps.entries
    const list = Array.isArray(entries) ? entries : entries ? [entries] : []
    expect(list).toContain('index.html')
  })

  it('warms up the client entry file during dev startup', async () => {
    const config = await resolveConfig({ root: rootDir }, 'serve', 'development')
    const warmup = config.server.warmup?.clientFiles ?? []
    expect(warmup.some((f) => f.includes('main.tsx'))).toBe(true)
  })

  it('runs the Babel React Compiler plugin only in production builds, keeping dev transforms fast', async () => {
    const devConfig = await resolveConfig({ root: rootDir }, 'serve', 'development')
    const buildConfig = await resolveConfig({ root: rootDir }, 'build', 'production')
    const hasRolldownBabel = (plugins: readonly { name: string }[]) =>
      plugins.some((p) => p.name === '@rolldown/plugin-babel')

    expect(hasRolldownBabel(devConfig.plugins)).toBe(false)
    expect(hasRolldownBabel(buildConfig.plugins)).toBe(true)
  })
})
