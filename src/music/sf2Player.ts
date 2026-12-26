/**
 * Lightweight, zero-dependency SoundFont2 (.sf2) parser & Web Audio sampler.
 * Works identically with both AudioContext (real-time) and OfflineAudioContext (WAV export).
 */

interface Sf2SampleHeader {
  name: string
  start: number
  end: number
  startLoop: number
  endLoop: number
  sampleRate: number
  originalPitch: number
  pitchCorrection: number
  sampleType: number
}

interface Sf2Generator {
  oper: number
  amount: number
}

interface Sf2Zone {
  keyLo: number
  keyHi: number
  velLo: number
  velHi: number
  instrumentId?: number
  sampleId?: number
  sampleModes: number
  overridingRootKey: number
  coarseTune: number
  fineTune: number
  releaseSec: number
  attackSec: number
  attenuationDb: number
}

interface Sf2Preset {
  bank: number
  program: number
  zones: Sf2Zone[]
}

interface Sf2Instrument {
  zones: Sf2Zone[]
}

interface ResolvedSf2Zone {
  pZone: Sf2Zone
  iZone: Sf2Zone
  hdr: Sf2SampleHeader
  sampleId: number
  rootKey: number
  pitchOffset: number
  attenLinear: number
  attackSec: number
  releaseSec: number
  shouldLoop: boolean
  loopStartSec: number
  loopEndSec: number
}

export interface Sf2Bank {
  samples: Int16Array
  sampleHeaders: Sf2SampleHeader[]
  presets: Map<string, Sf2Preset>
  instruments: Sf2Instrument[]
  bufferCache: WeakMap<BaseAudioContext, Map<number, AudioBuffer>>
  zoneCache: Map<number, ResolvedSf2Zone | null>
}

function readFourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  )
}

function readCString(bytes: Uint8Array, offset: number, length: number): string {
  let end = offset
  const max = offset + length
  while (end < max && bytes[end] !== 0) end++
  let s = ''
  for (let i = offset; i < end; i++) s += String.fromCharCode(bytes[i])
  return s.trim()
}

function timecentsToSec(tc: number): number {
  return Math.pow(2, tc / 1200)
}

function parseZone(gens: Sf2Generator[], global?: Sf2Zone): Sf2Zone {
  const z: Sf2Zone = global
    ? { ...global, instrumentId: undefined, sampleId: undefined }
    : {
        keyLo: 0,
        keyHi: 127,
        velLo: 0,
        velHi: 127,
        sampleModes: 0,
        overridingRootKey: -1,
        coarseTune: 0,
        fineTune: 0,
        releaseSec: 0.28,
        attackSec: 0.008,
        attenuationDb: 0,
      }

  for (const g of gens) {
    switch (g.oper) {
      case 43: // keyRange
        z.keyLo = g.amount & 0xff
        z.keyHi = (g.amount >> 8) & 0xff
        break
      case 44: // velRange
        z.velLo = g.amount & 0xff
        z.velHi = (g.amount >> 8) & 0xff
        break
      case 41: // instrument
        z.instrumentId = g.amount & 0xffff
        break
      case 53: // sampleID
        z.sampleId = g.amount & 0xffff
        break
      case 54: // sampleModes
        z.sampleModes = g.amount & 0xffff
        break
      case 58: // overridingRootKey
        z.overridingRootKey = g.amount & 0xffff
        break
      case 51: // coarseTune (signed)
        z.coarseTune = (g.amount << 16) >> 16
        break
      case 52: // fineTune (signed)
        z.fineTune = (g.amount << 16) >> 16
        break
      case 34: // attackVolEnv (timecents)
        z.attackSec = Math.max(0.002, Math.min(2, timecentsToSec((g.amount << 16) >> 16)))
        break
      case 38: // releaseVolEnv (timecents)
        z.releaseSec = Math.max(0.03, Math.min(3.5, timecentsToSec((g.amount << 16) >> 16)))
        break
      case 48: // initialAttenuation (centibels)
        z.attenuationDb = ((g.amount << 16) >> 16) / 10
        break
    }
  }
  return z
}

export function parseSf2(arrayBuffer: ArrayBuffer): Sf2Bank {
  const view = new DataView(arrayBuffer)
  const bytes = new Uint8Array(arrayBuffer)
  if (readFourCC(view, 0) !== 'RIFF' || readFourCC(view, 8) !== 'sfbk') {
    throw new Error('File SoundFont2 (.sf2) non valido.')
  }

  let smplOffset = 0
  let smplSize = 0
  const chunks = new Map<string, { offset: number; size: number }>()

  let pos = 12
  while (pos + 8 <= view.byteLength) {
    const id = readFourCC(view, pos)
    const size = view.getUint32(pos + 4, true)
    if (id === 'LIST') {
      const listType = readFourCC(view, pos + 8)
      let subPos = pos + 12
      const listEnd = pos + 8 + size
      while (subPos + 8 <= listEnd) {
        const subId = readFourCC(view, subPos)
        const subSize = view.getUint32(subPos + 4, true)
        if (listType === 'sdta' && subId === 'smpl') {
          smplOffset = subPos + 8
          smplSize = subSize
        } else if (listType === 'pdta') {
          chunks.set(subId, { offset: subPos + 8, size: subSize })
        }
        subPos += 8 + subSize + (subSize & 1)
      }
    }
    pos += 8 + size + (size & 1)
  }

  const samples = new Int16Array(arrayBuffer, smplOffset, Math.floor(smplSize / 2))

  // Parse shdr (46 bytes each)
  const shdrChunk = chunks.get('shdr')
  const sampleHeaders: Sf2SampleHeader[] = []
  if (shdrChunk) {
    const count = Math.floor(shdrChunk.size / 46)
    for (let i = 0; i < count; i++) {
      const o = shdrChunk.offset + i * 46
      sampleHeaders.push({
        name: readCString(bytes, o, 20),
        start: view.getUint32(o + 20, true),
        end: view.getUint32(o + 24, true),
        startLoop: view.getUint32(o + 28, true),
        endLoop: view.getUint32(o + 32, true),
        sampleRate: view.getUint32(o + 36, true),
        originalPitch: view.getUint8(o + 40),
        pitchCorrection: view.getInt8(o + 41),
        sampleType: view.getUint16(o + 44, true),
      })
    }
  }

  const readBags = (name: string): number[] => {
    const c = chunks.get(name)
    if (!c) return []
    const count = Math.floor(c.size / 4)
    const out: number[] = []
    for (let i = 0; i < count; i++) {
      out.push(view.getUint16(c.offset + i * 4, true))
    }
    return out
  }

  const readGens = (name: string): Sf2Generator[] => {
    const c = chunks.get(name)
    if (!c) return []
    const count = Math.floor(c.size / 4)
    const out: Sf2Generator[] = []
    for (let i = 0; i < count; i++) {
      const o = c.offset + i * 4
      out.push({
        oper: view.getUint16(o, true),
        amount: view.getUint16(o + 2, true),
      })
    }
    return out
  }

  const pbags = readBags('pbag')
  const pgens = readGens('pgen')
  const ibags = readBags('ibag')
  const igens = readGens('igen')

  // Parse inst (22 bytes each)
  const instChunk = chunks.get('inst')
  const instruments: Sf2Instrument[] = []
  if (instChunk) {
    const count = Math.floor(instChunk.size / 22)
    for (let i = 0; i < count - 1; i++) {
      const bagStart = view.getUint16(instChunk.offset + i * 22 + 20, true)
      const bagEnd = view.getUint16(instChunk.offset + (i + 1) * 22 + 20, true)
      const zones: Sf2Zone[] = []
      let globalZone: Sf2Zone | undefined
      for (let b = bagStart; b < bagEnd; b++) {
        const gStart = ibags[b] ?? 0
        const gEnd = ibags[b + 1] ?? igens.length
        const gens = igens.slice(gStart, gEnd)
        const hasSample = gens.some((g) => g.oper === 53)
        if (!hasSample && b === bagStart) {
          globalZone = parseZone(gens)
        } else if (hasSample) {
          zones.push(parseZone(gens, globalZone))
        }
      }
      instruments.push({ zones })
    }
  }

  // Parse phdr (38 bytes each)
  const phdrChunk = chunks.get('phdr')
  const presets = new Map<string, Sf2Preset>()
  if (phdrChunk) {
    const count = Math.floor(phdrChunk.size / 38)
    for (let i = 0; i < count - 1; i++) {
      const o = phdrChunk.offset + i * 38
      const program = view.getUint16(o + 20, true)
      const bank = view.getUint16(o + 22, true)
      const bagStart = view.getUint16(o + 24, true)
      const bagEnd = view.getUint16(phdrChunk.offset + (i + 1) * 38 + 24, true)
      const zones: Sf2Zone[] = []
      let globalZone: Sf2Zone | undefined
      for (let b = bagStart; b < bagEnd; b++) {
        const gStart = pbags[b] ?? 0
        const gEnd = pbags[b + 1] ?? pgens.length
        const gens = pgens.slice(gStart, gEnd)
        const hasInst = gens.some((g) => g.oper === 41)
        if (!hasInst && b === bagStart) {
          globalZone = parseZone(gens)
        } else if (hasInst) {
          zones.push(parseZone(gens, globalZone))
        }
      }
      presets.set(`${bank}:${program}`, { bank, program, zones })
    }
  }

  return {
    samples,
    sampleHeaders,
    presets,
    instruments,
    bufferCache: new WeakMap(),
    zoneCache: new Map(),
  }
}

const INV_32768 = 1 / 32768

function getSampleAudioBuffer(
  bank: Sf2Bank,
  ctx: BaseAudioContext,
  sampleId: number,
): AudioBuffer | null {
  let map = bank.bufferCache.get(ctx)
  if (!map) {
    map = new Map()
    bank.bufferCache.set(ctx, map)
  }
  const cached = map.get(sampleId)
  if (cached) return cached

  const hdr = bank.sampleHeaders[sampleId]
  if (!hdr || hdr.end <= hdr.start || hdr.sampleRate <= 0) return null
  const length = hdr.end - hdr.start
  const buf = ctx.createBuffer(1, length, hdr.sampleRate)
  const data = buf.getChannelData(0)
  const samples = bank.samples
  const start = hdr.start
  for (let i = 0; i < length; i++) {
    data[i] = samples[start + i] * INV_32768
  }
  map.set(sampleId, buf)
  return buf
}

function resolveZone(
  bank: Sf2Bank,
  isPercussion: boolean,
  program: number,
  midi: number,
  velMidi: number,
): ResolvedSf2Zone | null {
  const progNum = isPercussion ? 0 : Math.max(0, Math.min(127, program))
  const clampedMidi = Math.max(0, Math.min(127, midi))
  const cacheKey =
    ((isPercussion ? 1 : 0) << 21) | (progNum << 14) | (clampedMidi << 7) | velMidi
  const cached = bank.zoneCache.get(cacheKey)
  if (cached !== undefined) return cached

  const bankNum = isPercussion ? 128 : 0
  const preset =
    bank.presets.get(`${bankNum}:${progNum}`) ??
    bank.presets.get(`0:${progNum}`) ??
    bank.presets.get('0:0')
  if (!preset) {
    bank.zoneCache.set(cacheKey, null)
    return null
  }

  const pZone =
    preset.zones.find(
      (z) =>
        clampedMidi >= z.keyLo &&
        clampedMidi <= z.keyHi &&
        velMidi >= z.velLo &&
        velMidi <= z.velHi,
    ) ?? preset.zones[0]
  if (!pZone || pZone.instrumentId === undefined) {
    bank.zoneCache.set(cacheKey, null)
    return null
  }

  const inst = bank.instruments[pZone.instrumentId]
  if (!inst) {
    bank.zoneCache.set(cacheKey, null)
    return null
  }
  const iZone =
    inst.zones.find(
      (z) =>
        clampedMidi >= z.keyLo &&
        clampedMidi <= z.keyHi &&
        velMidi >= z.velLo &&
        velMidi <= z.velHi,
    ) ??
    inst.zones.find((z) => clampedMidi >= z.keyLo && clampedMidi <= z.keyHi) ??
    inst.zones[0]
  if (!iZone || iZone.sampleId === undefined) {
    bank.zoneCache.set(cacheKey, null)
    return null
  }

  const hdr = bank.sampleHeaders[iZone.sampleId]
  if (!hdr || hdr.end <= hdr.start || hdr.sampleRate <= 0) {
    bank.zoneCache.set(cacheKey, null)
    return null
  }

  const rootKey =
    iZone.overridingRootKey >= 0 && iZone.overridingRootKey <= 127
      ? iZone.overridingRootKey
      : hdr.originalPitch <= 127
        ? hdr.originalPitch
        : 60

  const pitchOffset =
    clampedMidi -
    rootKey +
    iZone.coarseTune +
    pZone.coarseTune +
    (iZone.fineTune + pZone.fineTune + hdr.pitchCorrection) / 100

  const shouldLoop = (iZone.sampleModes & 1) === 1 && hdr.endLoop > hdr.startLoop + 32
  const resolved: ResolvedSf2Zone = {
    pZone,
    iZone,
    hdr,
    sampleId: iZone.sampleId,
    rootKey,
    pitchOffset,
    attenLinear: Math.pow(10, -(iZone.attenuationDb + pZone.attenuationDb) / 20),
    attackSec: Math.min(0.08, iZone.attackSec),
    releaseSec: Math.min(1.4, Math.max(0.06, iZone.releaseSec)),
    shouldLoop,
    loopStartSec: shouldLoop ? (hdr.startLoop - hdr.start) / hdr.sampleRate : 0,
    loopEndSec: shouldLoop ? (hdr.endLoop - hdr.start) / hdr.sampleRate : 0,
  }
  bank.zoneCache.set(cacheKey, resolved)
  return resolved
}

/**
 * Schedules a single SoundFont2 note on `ctx` connected to `destination`.
 * Returns the created AudioBufferSourceNode and GainNode (for cancellation), or null if preset not found.
 */
export function scheduleSf2Note(
  bank: Sf2Bank,
  ctx: BaseAudioContext,
  destination: AudioNode,
  params: {
    program: number
    isPercussion: boolean
    midi: number
    velocity: number
    startTime: number
    durationSec: number
  },
): { source: AudioBufferSourceNode; gain: GainNode } | null {
  const velMidi = Math.max(1, Math.min(127, Math.round(params.velocity * 127)))
  const resolved = resolveZone(bank, params.isPercussion, params.program, params.midi, velMidi)
  if (!resolved) return null

  const buf = getSampleAudioBuffer(bank, ctx, resolved.sampleId)
  if (!buf) return null

  const src = ctx.createBufferSource()
  src.buffer = buf
  src.playbackRate.setValueAtTime(Math.pow(2, resolved.pitchOffset / 12), params.startTime)

  if (resolved.shouldLoop) {
    src.loop = true
    src.loopStart = resolved.loopStartSec
    src.loopEnd = resolved.loopEndSec
  }

  const gain = ctx.createGain()
  const peak = Math.min(0.95, Math.max(0.02, params.velocity * resolved.attenLinear * 0.48))
  const dur = Math.max(0.04, params.durationSec)

  gain.gain.setValueAtTime(0.0001, params.startTime)
  gain.gain.linearRampToValueAtTime(peak, params.startTime + resolved.attackSec)
  if (params.isPercussion) {
    gain.gain.exponentialRampToValueAtTime(0.0001, params.startTime + Math.max(dur, 0.45))
  } else {
    gain.gain.setValueAtTime(peak, params.startTime + dur)
    gain.gain.exponentialRampToValueAtTime(0.0001, params.startTime + dur + resolved.releaseSec)
  }

  src.connect(gain)
  gain.connect(destination)

  const stopAt = params.startTime + dur + (params.isPercussion ? 0.5 : resolved.releaseSec + 0.04)
  src.start(params.startTime)
  src.stop(stopAt)

  return { source: src, gain }
}

let cachedSf2Promise: Promise<Sf2Bank | null> | null = null
let cachedSf2Bank: Sf2Bank | null = null

export function getLoadedSf2Bank(): Sf2Bank | null {
  return cachedSf2Bank
}

/**
 * Loads the bundled offline General MIDI SoundFont (`TimGM6mb.sf2`) once and caches it.
 */
export function loadBundledSoundFont(url = '/soundfonts/TimGM6mb.sf2'): Promise<Sf2Bank | null> {
  if (cachedSf2Bank) return Promise.resolve(cachedSf2Bank)
  if (cachedSf2Promise) return cachedSf2Promise
  if (typeof fetch === 'undefined') return Promise.resolve(null)

  cachedSf2Promise = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.arrayBuffer()
    })
    .then((buf) => {
      cachedSf2Bank = parseSf2(buf)
      return cachedSf2Bank
    })
    .catch(() => {
      cachedSf2Promise = null
      return null
    })

  return cachedSf2Promise
}
