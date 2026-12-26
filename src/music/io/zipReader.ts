/**
 * Zero-dependency ZIP and GZIP reader built on standard Web Compression Streams
 * (`DecompressionStream`), supporting both browser/Tauri WebView and Node 22+.
 */

export interface ZipEntry {
  name: string
  compressionMethod: number
  compressedSize: number
  uncompressedSize: number
  isDirectory: boolean
  readBytes: () => Promise<Uint8Array>
  readText: () => Promise<string>
}

export function isZipBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  )
}

export function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
}

async function decompressStreamBytes(
  compressed: Uint8Array,
  format: 'deflate-raw' | 'gzip',
): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream non disponibile in questo ambiente.')
  }
  const ds = new DecompressionStream(format)
  const writer = ds.writable.getWriter()
  const copy = new Uint8Array(compressed.byteLength)
  copy.set(compressed)
  const writePromise = writer.write(copy).then(() => writer.close())

  const chunks: Uint8Array[] = []
  let total = 0
  const reader = ds.readable.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      chunks.push(value)
      total += value.byteLength
    }
  }
  await writePromise

  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}

export async function gunzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  return decompressStreamBytes(bytes, 'gzip')
}

function findEocdOffset(bytes: Uint8Array): number {
  const minPos = Math.max(0, bytes.length - 65557)
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      return i
    }
  }
  return -1
}

export function readZipEntries(bytes: Uint8Array): ZipEntry[] {
  if (!isZipBytes(bytes)) {
    throw new Error('Archivio ZIP non valido.')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const decoder = new TextDecoder('utf-8')
  const eocdOffset = findEocdOffset(bytes)
  if (eocdOffset < 0) {
    throw new Error('Archivio ZIP incompleto o danneggiato (EOCD assente).')
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true)
  const cdOffset = view.getUint32(eocdOffset + 16, true)

  const entries: ZipEntry[] = []
  let pos = cdOffset

  for (let i = 0; i < totalEntries && pos + 46 <= bytes.length; i++) {
    const sig = view.getUint32(pos, true)
    if (sig !== 0x02014b50) break

    const compressionMethod = view.getUint16(pos + 10, true)
    const compressedSize = view.getUint32(pos + 20, true)
    const uncompressedSize = view.getUint32(pos + 24, true)
    const nameLen = view.getUint16(pos + 28, true)
    const extraLen = view.getUint16(pos + 30, true)
    const commentLen = view.getUint16(pos + 32, true)
    const localHeaderOffset = view.getUint32(pos + 42, true)

    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen))
    pos += 46 + nameLen + extraLen + commentLen

    const isDirectory = name.endsWith('/')

    const readBytes = async (): Promise<Uint8Array> => {
      if (isDirectory) return new Uint8Array(0)
      if (localHeaderOffset + 30 > bytes.length) {
        throw new Error(`Header locale ZIP fuori limite per ${name}`)
      }
      const localSig = view.getUint32(localHeaderOffset, true)
      if (localSig !== 0x04034b50) {
        throw new Error(`Firma header locale ZIP non valida per ${name}`)
      }
      const localNameLen = view.getUint16(localHeaderOffset + 26, true)
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true)
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
      const dataEnd = Math.min(bytes.length, dataStart + compressedSize)
      const slice = bytes.subarray(dataStart, dataEnd)

      if (compressionMethod === 0) {
        return new Uint8Array(slice)
      }
      if (compressionMethod === 8) {
        return decompressStreamBytes(slice, 'deflate-raw')
      }
      throw new Error(`Metodo di compressione ZIP non supportato (${compressionMethod}) per ${name}`)
    }

    const readText = async (): Promise<string> => {
      const raw = await readBytes()
      return decoder.decode(raw)
    }

    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      isDirectory,
      readBytes,
      readText,
    })
  }

  return entries
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i]
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Creates a valid uncompressed (STORED) ZIP archive in memory (useful for tests & packaging).
 */
export function createStoredZipBytes(
  files: Array<{ name: string; data: Uint8Array | string }>,
): Uint8Array {
  const encoder = new TextEncoder()
  const localParts: Uint8Array[] = []
  const cdParts: Uint8Array[] = []
  let offset = 0

  for (const file of files) {
    const nameBytes = encoder.encode(file.name)
    const dataBytes = typeof file.data === 'string' ? encoder.encode(file.data) : file.data
    const crc = crc32(dataBytes)

    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(8, 0, true) // STORED
    lv.setUint32(14, crc, true)
    lv.setUint32(18, dataBytes.length, true)
    lv.setUint32(22, dataBytes.length, true)
    lv.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    local.set(dataBytes, 30 + nameBytes.length)
    localParts.push(local)

    const cd = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(cd.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(10, 0, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, dataBytes.length, true)
    cv.setUint32(24, dataBytes.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    cd.set(nameBytes, 46)
    cdParts.push(cd)

    offset += local.length
  }

  const cdSize = cdParts.reduce((s, p) => s + p.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)

  const total = offset + cdSize + eocd.length
  const out = new Uint8Array(total)
  let pos = 0
  for (const p of localParts) {
    out.set(p, pos)
    pos += p.length
  }
  for (const p of cdParts) {
    out.set(p, pos)
    pos += p.length
  }
  out.set(eocd, pos)
  return out
}
