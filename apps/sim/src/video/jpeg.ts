/**
 * Small baseline JPEG encoder (YCbCr 4:4:4, 8-bit), pure TypeScript, no native deps.
 * Built for the simulator's camera feeds: ~320x240 frames at a few fps per viewer.
 *
 * Huffman tables are our own canonical tables (allowed by the standard, declared in DHT)
 * rather than the Annex K examples: slightly larger files, but trivially correct.
 */

/** Natural (row-major) index -> zig-zag position. */
const ZIGZAG = [
  0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42, 3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18, 24, 31, 40, 44, 53,
  10, 19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60, 21, 34, 37, 47, 50, 56, 59, 61, 35, 36, 48, 49, 57,
  58, 62, 63,
]

const LUMA_QT = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51,
  87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
]
const CHROMA_QT = [
  17,
  18,
  24,
  47,
  99,
  99,
  99,
  99,
  18,
  21,
  26,
  66,
  99,
  99,
  99,
  99,
  24,
  26,
  56,
  99,
  99,
  99,
  99,
  99,
  47,
  66,
  99,
  99,
  99,
  99,
  99,
  99,
  ...Array<number>(32).fill(99),
]

/** AAN DCT row/column scale factors. */
const AASF = [1, 1.387039845, 1.306562965, 1.175875602, 1, 0.785694958, 0.5411961, 0.275899379]

interface HuffTable {
  readonly bits: number[] // count of codes per length 1..16
  readonly values: number[]
  /** Indexed by symbol; length 0 = symbol has no code. */
  readonly code: Uint16Array
  readonly length: Uint8Array
}

/** Canonical codes from (length, symbols) groups; Kraft sum must stay < 1 (no all-ones code). */
function buildTable(groups: readonly (readonly [length: number, symbols: readonly number[]])[]): HuffTable {
  const bits = Array<number>(16).fill(0)
  groups.forEach(([len, syms]) => (bits[len - 1]! += syms.length))
  const values = [...groups].sort((a, b) => a[0] - b[0]).flatMap(([, s]) => s)
  const byLen = [...groups].sort((a, b) => a[0] - b[0])
  const codeOf = new Uint16Array(256)
  const lengthOf = new Uint8Array(256)
  let code = 0
  let len = 1
  byLen.forEach(([l, syms]) => {
    code <<= l - len
    len = l
    syms.forEach((s) => {
      codeOf[s] = code++
      lengthOf[s] = l
    })
  })
  return { bits, values, code: codeOf, length: lengthOf }
}

const DC_TABLE = buildTable([[4, Array.from({ length: 12 }, (_, i) => i)]])
const AC_COMMON = [0x00, 0x01, 0x02, 0x11]
const AC_REST = [
  0xf0,
  ...Array.from({ length: 16 }, (_, run) => Array.from({ length: 10 }, (_, s) => (run << 4) | (s + 1))).flat(),
].filter((s) => !AC_COMMON.includes(s))
const AC_TABLE = buildTable([
  [3, AC_COMMON],
  [9, AC_REST],
])

function scaledTable(base: readonly number[], quality: number): number[] {
  const q = Math.min(100, Math.max(1, Math.round(quality)))
  const sf = q < 50 ? 5000 / q : 200 - q * 2
  return base.map((v) => Math.min(255, Math.max(1, Math.floor((v * sf + 50) / 100))))
}

const divisors = (qt: readonly number[]): Float64Array =>
  Float64Array.from({ length: 64 }, (_, k) => 1 / (qt[k]! * AASF[k >> 3]! * AASF[k & 7]! * 8))

class BitWriter {
  private readonly out: number[] = []
  private acc = 0
  private n = 0
  bytes(...b: number[]): void {
    this.out.push(...b)
  }
  word(v: number): void {
    this.out.push((v >> 8) & 0xff, v & 0xff)
  }
  bits(code: number, len: number): void {
    this.acc = (this.acc << len) | (code & ((1 << len) - 1))
    this.n += len
    while (this.n >= 8) {
      const byte = (this.acc >> (this.n - 8)) & 0xff
      this.out.push(byte)
      if (byte === 0xff) this.out.push(0) // byte stuffing
      this.n -= 8
    }
    this.acc &= (1 << this.n) - 1
  }
  flush(): void {
    if (this.n > 0) this.bits((1 << (8 - this.n)) - 1, 8 - this.n)
  }
  result(): Buffer {
    return Buffer.from(this.out)
  }
}

/** In-place AAN forward DCT on an 8x8 block (rows, then columns). */
function fdct(d: Float64Array): void {
  for (let pass = 0; pass < 2; pass += 1) {
    const step = pass === 0 ? 1 : 8
    const stride = pass === 0 ? 8 : 1
    for (let i = 0; i < 8; i += 1) {
      const a0 = i * stride
      const a1 = a0 + step
      const a2 = a1 + step
      const a3 = a2 + step
      const a4 = a3 + step
      const a5 = a4 + step
      const a6 = a5 + step
      const a7 = a6 + step
      const t0 = d[a0]! + d[a7]!
      const t7 = d[a0]! - d[a7]!
      const t1 = d[a1]! + d[a6]!
      const t6 = d[a1]! - d[a6]!
      const t2 = d[a2]! + d[a5]!
      const t5 = d[a2]! - d[a5]!
      const t3 = d[a3]! + d[a4]!
      const t4 = d[a3]! - d[a4]!
      const e10 = t0 + t3
      const e13 = t0 - t3
      const e11 = t1 + t2
      const e12 = t1 - t2
      d[a0] = e10 + e11
      d[a4] = e10 - e11
      const z1 = (e12 + e13) * 0.707106781
      d[a2] = e13 + z1
      d[a6] = e13 - z1
      const o10 = t4 + t5
      const o11 = t5 + t6
      const o12 = t6 + t7
      const z5 = (o10 - o12) * 0.382683433
      const z2 = 0.5411961 * o10 + z5
      const z4 = 1.306562965 * o12 + z5
      const z3 = o11 * 0.707106781
      const z11 = t7 + z3
      const z13 = t7 - z3
      d[a5] = z13 + z2
      d[a3] = z13 - z2
      d[a1] = z11 + z4
      d[a7] = z11 - z4
    }
  }
}

const category = (v: number): number => (v === 0 ? 0 : 32 - Math.clz32(Math.abs(v)))
const magnitudeBits = (v: number, cat: number): number => (v > 0 ? v : v + (1 << cat) - 1)

function emit(w: BitWriter, t: HuffTable, symbol: number): void {
  const len = t.length[symbol]!
  if (len === 0) throw new Error(`No Huffman code for symbol ${symbol}`)
  w.bits(t.code[symbol]!, len)
}

const ZZ_BUF = new Int32Array(64)

/** Quantises and entropy-codes one block; returns the new DC predictor. */
function encodeBlock(w: BitWriter, block: Float64Array, div: Float64Array, prevDc: number): number {
  fdct(block)
  const zz = ZZ_BUF
  for (let k = 0; k < 64; k += 1) {
    const v = block[k]! * div[k]!
    zz[ZIGZAG[k]!] = v > 0 ? Math.floor(v + 0.5) : Math.ceil(v - 0.5)
  }
  const diff = zz[0]! - prevDc
  const dcCat = category(diff)
  emit(w, DC_TABLE, dcCat)
  if (dcCat > 0) w.bits(magnitudeBits(diff, dcCat), dcCat)
  let last = 63
  while (last > 0 && zz[last] === 0) last -= 1
  let run = 0
  for (let k = 1; k <= last; k += 1) {
    const v = zz[k]!
    if (v === 0) {
      run += 1
      continue
    }
    while (run >= 16) {
      emit(w, AC_TABLE, 0xf0)
      run -= 16
    }
    const cat = Math.min(10, category(v))
    emit(w, AC_TABLE, (run << 4) | cat)
    w.bits(magnitudeBits(Math.max(-1023, Math.min(1023, v)), cat), cat)
    run = 0
  }
  if (last < 63) emit(w, AC_TABLE, 0x00)
  return zz[0]!
}

function writeHeaders(w: BitWriter, width: number, height: number, lq: number[], cq: number[]): void {
  w.bytes(0xff, 0xd8) // SOI
  w.bytes(0xff, 0xe0)
  w.word(16)
  w.bytes(0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0)
  w.word(1)
  w.word(1)
  w.bytes(0, 0) // APP0 / JFIF
  w.bytes(0xff, 0xdb)
  w.word(132)
  const zzOrder = (qt: number[]) => {
    const out = Array<number>(64)
    qt.forEach((v, k) => (out[ZIGZAG[k]!] = v))
    return out
  }
  w.bytes(0, ...zzOrder(lq), 1, ...zzOrder(cq)) // DQT
  w.bytes(0xff, 0xc0)
  w.word(17)
  w.bytes(8)
  w.word(height)
  w.word(width)
  w.bytes(3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1) // SOF0
  w.bytes(0xff, 0xc4)
  w.word(2 + 17 + DC_TABLE.values.length + 17 + AC_TABLE.values.length)
  w.bytes(0x00, ...DC_TABLE.bits, ...DC_TABLE.values, 0x10, ...AC_TABLE.bits, ...AC_TABLE.values) // DHT
  w.bytes(0xff, 0xda)
  w.word(12)
  w.bytes(3, 1, 0x00, 2, 0x00, 3, 0x00, 0, 63, 0) // SOS
}

/** Encodes packed RGB (w*h*3 bytes) to a baseline JPEG. */
export function encodeJpeg(rgb: Uint8Array, width: number, height: number, quality = 70): Buffer {
  if (rgb.length !== width * height * 3) throw new Error('RGB buffer does not match dimensions')
  const lq = scaledTable(LUMA_QT, quality)
  const cq = scaledTable(CHROMA_QT, quality)
  const ld = divisors(lq)
  const cd = divisors(cq)
  const w = new BitWriter()
  writeHeaders(w, width, height, lq, cq)
  const Y = new Float64Array(64)
  const U = new Float64Array(64)
  const V = new Float64Array(64)
  let dcY = 0
  let dcU = 0
  let dcV = 0
  for (let by = 0; by < height; by += 8) {
    for (let bx = 0; bx < width; bx += 8) {
      for (let k = 0; k < 64; k += 1) {
        const x = Math.min(width - 1, bx + (k & 7))
        const y = Math.min(height - 1, by + (k >> 3))
        const p = (y * width + x) * 3
        const r = rgb[p]!
        const g = rgb[p + 1]!
        const b = rgb[p + 2]!
        Y[k] = 0.299 * r + 0.587 * g + 0.114 * b - 128
        U[k] = -0.16874 * r - 0.33126 * g + 0.5 * b
        V[k] = 0.5 * r - 0.41869 * g - 0.08131 * b
      }
      dcY = encodeBlock(w, Y, ld, dcY)
      dcU = encodeBlock(w, U, cd, dcU)
      dcV = encodeBlock(w, V, cd, dcV)
    }
  }
  w.flush()
  w.bytes(0xff, 0xd9) // EOI
  return w.result()
}
