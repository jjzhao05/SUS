import { inflateRawSync } from 'node:zlib'

export interface Column {
  shape: number[]
  data: ArrayLike<number> | string[]
}

/** Reads the named arrays from a NumPy .npz file, which is a zip of .npy files. */
export function readNpz(file: Buffer, names: string[]): Record<string, Column> {
  const end = file.lastIndexOf('PK\x05\x06', undefined, 'latin1')
  if (end < 0) throw new Error('Not an .npz file')
  const found: Record<string, Column> = {}
  let at = file.readUInt32LE(end + 16)
  for (let left = file.readUInt16LE(end + 10); left > 0; left--) {
    const packed = file.readUInt16LE(at + 10) === 8
    const size = file.readUInt32LE(at + 20)
    const nameLength = file.readUInt16LE(at + 28)
    const local = file.readUInt32LE(at + 42)
    const name = file.toString('utf8', at + 46, at + 46 + nameLength).replace(/\.npy$/, '')
    if (names.includes(name)) {
      const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28)
      const body = file.subarray(start, start + size)
      found[name] = readNpy(packed ? inflateRawSync(body) : body)
    }
    at += 46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32)
  }
  for (const name of names) if (!found[name]) throw new Error(`Array ${name} is missing`)
  return found
}

function readNpy(file: Buffer): Column {
  const wide = file[6]! > 1
  const start = (wide ? 12 : 10) + (wide ? file.readUInt32LE(8) : file.readUInt16LE(8))
  const header = file.toString('latin1', 10, start)
  const type = /'descr': '([^']+)'/.exec(header)?.[1] ?? ''
  const shape = (/'shape': \(([^)]*)\)/.exec(header)?.[1] ?? '').split(',').filter((n) => n.trim()).map(Number)
  if (header.includes("'fortran_order': True")) throw new Error('Column order is not supported')
  // A copy, because typed arrays need an aligned start.
  const bytes = new Uint8Array(file.subarray(start)).buffer
  if (type === '<f4') return { shape, data: new Float32Array(bytes) }
  if (type === '<i4') return { shape, data: new Int32Array(bytes) }
  if (type === '<i2') return { shape, data: new Int16Array(bytes) }
  if (type === '<i8') return { shape, data: Array.from(new BigInt64Array(bytes), Number) }
  if (type.startsWith('<U')) {
    const width = Number(type.slice(2))
    const codes = new Uint32Array(bytes)
    const text = Array.from({ length: codes.length / width }, (_, i) =>
      String.fromCodePoint(...codes.subarray(i * width, (i + 1) * width)).replace(/\0+$/, ''),
    )
    return { shape, data: text }
  }
  throw new Error(`Array type ${type} is not supported`)
}
