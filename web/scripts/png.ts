import { inflateSync } from 'node:zlib'
import type { Picture } from '../src/lib/traceMap.ts'

/** Reads a PNG picture with full colors or with a palette, which is all that the minimaps use. */
export function readPng(file: Buffer): Picture {
  const parts: Buffer[] = []
  let [width, height, depth, kind] = [0, 0, 8, 6]
  let [palette, alphas] = [Buffer.alloc(0), Buffer.alloc(0)]
  for (let at = 8; at < file.length; ) {
    const size = file.readUInt32BE(at)
    const name = file.toString('latin1', at + 4, at + 8)
    const body = file.subarray(at + 8, at + 8 + size)
    if (name === 'IHDR') [width, height, depth, kind] = [body.readUInt32BE(0), body.readUInt32BE(4), body[8]!, body[9]!]
    if (name === 'IHDR' && body[12]) throw new Error('Interlaced PNG files are not supported')
    if (name === 'PLTE') palette = Buffer.from(body)
    if (name === 'tRNS') alphas = Buffer.from(body)
    if (name === 'IDAT') parts.push(body)
    at += 12 + size
  }
  const colors = kind === 6 && depth === 8
  if (!colors && !(kind === 3 && depth <= 8)) throw new Error(`PNG color type ${kind} with ${depth} bits is not supported`)

  const step = colors ? 4 : 1
  const row = Math.ceil((width * (colors ? 32 : depth)) / 8)
  const packed = inflateSync(Buffer.concat(parts))
  const bytes = new Uint8Array(row * height)
  for (let y = 0; y < height; y++) {
    const filter = packed[y * (row + 1)]!
    for (let x = 0; x < row; x++) {
      const i = y * row + x
      const left = x >= step ? bytes[i - step]! : 0
      const up = y > 0 ? bytes[i - row]! : 0
      const corner = x >= step && y > 0 ? bytes[i - row - step]! : 0
      // Each byte is stored as the difference from a guess. The last guess is the closest neighbor to left + up - corner.
      const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)]
      const guess = [0, left, up, (left + up) >> 1, a <= b && a <= c ? left : b <= c ? up : corner][filter]!
      bytes[i] = packed[y * (row + 1) + 1 + x]! + guess
    }
  }
  if (colors) return { width, height, data: bytes }

  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const bit = x * depth
      const color = (bytes[y * row + (bit >> 3)]! >> (8 - depth - (bit & 7))) & ((1 << depth) - 1)
      data.set([palette[color * 3]!, palette[color * 3 + 1]!, palette[color * 3 + 2]!, alphas[color] ?? 255], (y * width + x) * 4)
    }
  }
  return { width, height, data }
}
