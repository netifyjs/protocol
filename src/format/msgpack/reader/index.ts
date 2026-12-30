import { DecoderError, Runtime, type RuntimeBytes } from '@netifyjs/netify'
import { ByteCopy } from '../../bytes/copy/index.ts'

/**
 * Reads one MessagePack value into plain values, refusing extensions
 * @class
 */
export class MessagePackReader {
  /**
   * Cached runtime byte helpers
   */
  private static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Nothing to read
   */
  private static readonly empty: Uint8Array = new Uint8Array(0)

  /**
   * Most lists and maps one value nests
   */
  private static readonly deepest: number = 256

  /**
   * Most keys kept for reuse
   */
  private static readonly remembered: number = 4096

  /**
   * Longest key kept for reuse
   */
  private static readonly longestKey: number = 24

  /**
   * Shared 8-byte scratch array for float and 64-bit conversions
   */
  private static readonly scratchBytes: Uint8Array = new Uint8Array(8)

  /**
   * Number view over the shared scratch array
   */
  private static readonly scratchView: DataView = new DataView(
    MessagePackReader.scratchBytes.buffer,
  )

  /**
   * 32-bit unsigned word view over the shared scratch array
   */
  private static readonly scratchU32: Uint32Array = new Uint32Array(
    MessagePackReader.scratchBytes.buffer,
  )

  /**
   * 32-bit float view over the shared scratch array
   */
  private static readonly scratchF32: Float32Array = new Float32Array(
    MessagePackReader.scratchBytes.buffer,
  )

  /**
   * 64-bit float view over the shared scratch array
   */
  private static readonly scratchF64: Float64Array = new Float64Array(
    MessagePackReader.scratchBytes.buffer,
  )

  /**
   * Signed 64-bit integer view over the shared scratch array
   */
  private static readonly scratchI64: BigInt64Array = new BigInt64Array(
    MessagePackReader.scratchBytes.buffer,
  )

  /**
   * Unsigned 64-bit integer view over the shared scratch array
   */
  private static readonly scratchU64: BigUint64Array = new BigUint64Array(
    MessagePackReader.scratchBytes.buffer,
  )

  /**
   * Whether the host CPU is little endian
   */
  private static readonly hostLittle: boolean =
    new Uint8Array(Uint16Array.of(1).buffer)[0] === 1

  /**
   * The value being read
   */
  private bytes: Uint8Array

  /**
   * Where the next byte is
   */
  private at: number

  /**
   * Index just past the last byte of the current value
   */
  private limit: number

  /**
   * Short ASCII keys by hash, reused instead of decoded again
   */
  private readonly keys: Map<number, string>

  /**
   * Starts with nothing to read
   */
  public constructor() {
    this.bytes = MessagePackReader.empty
    this.at = 0
    this.limit = 0
    this.keys = new Map<number, string>()
  }

  /**
   * The one value the bytes hold
   * @param bytes a whole MessagePack value
   */
  public read(bytes: Uint8Array): unknown {
    return this.readRange(bytes, 0, bytes.length)
  }

  /**
   * Where the last read stopped
   */
  public get position(): number {
    return this.at
  }

  /**
   * Reads one value and leaves whatever follows it
   * @param bytes backing array
   * @param start first byte of the value
   * @param end index just past the packet
   * @param depth lists and maps it sits in
   */
  public readOne(
    bytes: Uint8Array,
    start: number,
    end: number,
    depth: number,
  ): unknown {
    this.bytes = bytes
    this.at = start
    this.limit = end

    try {
      return this.value(depth)
    } finally {
      this.bytes = MessagePackReader.empty
    }
  }

  /**
   * The one value in a byte range
   * @param bytes backing array holding the value
   * @param start index of its first byte
   * @param end index just past its last byte
   */
  public readRange(bytes: Uint8Array, start: number, end: number): unknown {
    this.bytes = bytes
    this.at = start
    this.limit = end

    try {
      const value = this.value(0)
      if (this.at !== end) throw new DecoderError('Packet is invalid')

      return value
    } finally {
      this.bytes = MessagePackReader.empty
    }
  }

  /**
   * Reads the next value
   * @param depth lists and maps it sits in
   */
  private value(depth: number): unknown {
    const at = this.at
    if (at >= this.limit) throw new DecoderError('Packet is invalid')

    const bytes = this.bytes
    const head = bytes[at] ?? 0
    this.at = at + 1
    if (head < 0x80) return head
    if (head >= 0xe0) return head - 0x100
    if (head < 0x90) return this.record(head & 0x0f, depth)
    if (head < 0xa0) return this.list(head & 0x0f, depth)
    if (head < 0xc0) return this.string(head & 0x1f)

    switch (head) {
      case 0xc0:
        return null
      case 0xc2:
        return false
      case 0xc3:
        return true
      case 0xc4:
        return this.blob(this.size(1))
      case 0xc5:
        return this.blob(this.size(2))
      case 0xc6:
        return this.blob(this.size(4))
      case 0xca:
        return this.float32()
      case 0xcb:
        return this.float64()
      case 0xcc:
        return this.size(1)
      case 0xcd:
        return this.size(2)
      case 0xce:
        return this.size(4)
      case 0xcf:
        return MessagePackReader.narrow(this.uint64())
      case 0xd0:
        return (this.size(1) << 24) >> 24
      case 0xd1:
        return (this.size(2) << 16) >> 16
      case 0xd2:
        return this.size(4) | 0
      case 0xd3:
        return MessagePackReader.narrow(this.int64())
      case 0xd9:
        return this.string(this.size(1))
      case 0xda:
        return this.string(this.size(2))
      case 0xdb:
        return this.string(this.size(4))
      case 0xdc:
        return this.list(this.size(2), depth)
      case 0xdd:
        return this.list(this.size(4), depth)
      case 0xde:
        return this.record(this.size(2), depth)
      case 0xdf:
        return this.record(this.size(4), depth)
      case 0xc1:
        throw new DecoderError('Packet is invalid')
      default:
        throw new DecoderError('Extension is not allowed')
    }
  }

  /**
   * A 64 bit number as a plain number if it fits one exactly
   * @param value what the wire carried
   */
  private static narrow(value: bigint): number | bigint {
    return value >= -9007199254740991n && value <= 9007199254740991n
      ? Number(value)
      : value
  }

  /**
   * Reads a big-endian unsigned count of 1, 2 or 4 bytes
   * @param width bytes it takes
   */
  private size(width: 1 | 2 | 4): number {
    const bytes = this.bytes
    const at = this.at
    if (at + width > this.limit) throw new DecoderError('Packet is invalid')

    this.at = at + width
    if (width === 1) return bytes[at] ?? 0
    if (width === 2) return ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0)

    return (
      (((bytes[at] ?? 0) << 24) |
        ((bytes[at + 1] ?? 0) << 16) |
        ((bytes[at + 2] ?? 0) << 8) |
        (bytes[at + 3] ?? 0)) >>>
      0
    )
  }

  /**
   * Reads a big-endian 32-bit float
   */
  private float32(): number {
    if (!MessagePackReader.hostLittle) return this.load(4).getFloat32(0)

    const at = this.at
    if (at + 4 > this.limit) throw new DecoderError('Packet is invalid')

    const bytes = this.bytes
    MessagePackReader.scratchU32[0] =
      ((bytes[at] ?? 0) << 24) |
      ((bytes[at + 1] ?? 0) << 16) |
      ((bytes[at + 2] ?? 0) << 8) |
      (bytes[at + 3] ?? 0)
    this.at = at + 4
    return MessagePackReader.scratchF32[0] ?? 0
  }

  /**
   * Reads a big-endian 64-bit float
   */
  private float64(): number {
    if (!MessagePackReader.hostLittle) return this.load(8).getFloat64(0)

    this.loadWords64()
    return MessagePackReader.scratchF64[0] ?? 0
  }

  /**
   * Reads a big-endian unsigned 64-bit integer
   */
  private uint64(): bigint {
    if (!MessagePackReader.hostLittle) return this.load(8).getBigUint64(0)

    this.loadWords64()
    return MessagePackReader.scratchU64[0] ?? 0n
  }

  /**
   * Reads a big-endian signed 64-bit integer
   */
  private int64(): bigint {
    if (!MessagePackReader.hostLittle) return this.load(8).getBigInt64(0)

    this.loadWords64()
    return MessagePackReader.scratchI64[0] ?? 0n
  }

  /**
   * Packs 8 big-endian bytes into the little-endian 32-bit scratch words
   */
  private loadWords64(): void {
    const at = this.at
    if (at + 8 > this.limit) throw new DecoderError('Packet is invalid')

    const bytes = this.bytes
    const words = MessagePackReader.scratchU32
    words[1] =
      ((bytes[at] ?? 0) << 24) |
      ((bytes[at + 1] ?? 0) << 16) |
      ((bytes[at + 2] ?? 0) << 8) |
      (bytes[at + 3] ?? 0)
    words[0] =
      ((bytes[at + 4] ?? 0) << 24) |
      ((bytes[at + 5] ?? 0) << 16) |
      ((bytes[at + 6] ?? 0) << 8) |
      (bytes[at + 7] ?? 0)
    this.at = at + 8
  }

  /**
   * Copies 4 or 8 bytes into the shared scratch buffer and hands back its view
   * @param width bytes the number takes
   */
  private load(width: 4 | 8): DataView {
    const at = this.at
    if (at + width > this.limit) {
      throw new DecoderError('Packet is invalid')
    }

    const bytes = this.bytes
    const scratch = MessagePackReader.scratchBytes
    scratch[0] = bytes[at] ?? 0
    scratch[1] = bytes[at + 1] ?? 0
    scratch[2] = bytes[at + 2] ?? 0
    scratch[3] = bytes[at + 3] ?? 0
    if (width === 8) {
      scratch[4] = bytes[at + 4] ?? 0
      scratch[5] = bytes[at + 5] ?? 0
      scratch[6] = bytes[at + 6] ?? 0
      scratch[7] = bytes[at + 7] ?? 0
    }

    this.at = at + width
    return MessagePackReader.scratchView
  }

  /**
   * Reads UTF-8 text
   * @param size bytes it takes
   */
  private string(size: number): string {
    const bytes = this.bytes
    const at = this.at
    const end = at + size
    if (end > this.limit) throw new DecoderError('Packet is invalid')

    this.at = end
    if (size === 0) return ''

    return MessagePackReader.runtimeBytes.utf8Slice(bytes, at, end)
  }

  /**
   * Reads raw bytes into a copy of their own
   * @param size bytes it takes
   */
  private blob(size: number): Uint8Array {
    const at = this.at
    const end = at + size
    if (end > this.limit) throw new DecoderError('Packet is invalid')

    this.at = end
    return ByteCopy.of(this.bytes, at, end)
  }

  /**
   * Reads a list's items
   * @param count items it claims
   * @param depth lists and maps it sits in
   */
  private list(count: number, depth: number): unknown[] {
    if (depth >= MessagePackReader.deepest) {
      throw new DecoderError('Packet is too deep')
    }

    if (count > this.limit - this.at) {
      throw new DecoderError('Packet is invalid')
    }

    const items = new Array<unknown>(count)
    for (let index = 0; index < count; index++) {
      items[index] = this.value(depth + 1)
    }

    return items
  }

  /**
   * Reads a map into a plain object
   * @param count entries it claims
   * @param depth lists and maps it sits in
   */
  private record(count: number, depth: number): Record<string, unknown> {
    if (depth >= MessagePackReader.deepest) {
      throw new DecoderError('Packet is too deep')
    }

    if (2 * count > this.limit - this.at) {
      throw new DecoderError('Packet is invalid')
    }

    const record: Record<string, unknown> = {}
    for (let index = 0; index < count; index++) {
      const key = this.key()
      if (Object.hasOwn(record, key)) throw new DecoderError('Key is repeated')

      record[key] = this.value(depth + 1)
    }

    return record
  }

  /**
   * Reads a map key, a string or a whole number
   */
  private key(): string {
    const bytes = this.bytes
    if (this.at >= this.limit) throw new DecoderError('Packet is invalid')

    const head = bytes[this.at] ?? 0
    if ((head & 0xe0) !== 0xa0) {
      if (!MessagePackReader.keyed(head))
        throw new DecoderError('Key is invalid')

      const key = this.value(0)
      return typeof key === 'string' ? this.checked(key) : String(key)
    }

    const size = head & 0x1f
    const start = this.at + 1
    if (size > MessagePackReader.longestKey || start + size > this.limit) {
      this.at = start
      return this.checked(this.string(size))
    }

    let hash = size
    for (let index = start; index < start + size; index++) {
      const byte = bytes[index] ?? 0x80
      if (byte >= 0x80) {
        this.at = start
        return this.checked(this.string(size))
      }

      hash = (Math.imul(hash, 31) + byte) | 0
    }

    const known = this.keys.get(hash)
    if (
      known !== undefined &&
      MessagePackReader.same(known, bytes, start, size)
    ) {
      this.at = start + size
      return known
    }

    this.at = start
    const key = this.checked(this.string(size))
    if (this.keys.size < MessagePackReader.remembered) this.keys.set(hash, key)

    return key
  }

  /**
   * Whether a value starting with this byte can be a key
   * @param head the value's first byte
   */
  private static keyed(head: number): boolean {
    return (
      head < 0x80 ||
      head >= 0xe0 ||
      (head >= 0xcc && head <= 0xd3) ||
      (head >= 0xd9 && head <= 0xdb)
    )
  }

  /**
   * Refuses a key that would reach into the prototype
   * @param key a decoded key
   */
  private checked(key: string): string {
    if (key === '__proto__') throw new DecoderError('Key is invalid')

    return key
  }

  /**
   * Whether an ASCII key matches the bytes at a spot
   * @param key a key read before
   * @param bytes the input
   * @param start where the key's bytes begin
   * @param size bytes the key takes
   */
  private static same(
    key: string,
    bytes: Uint8Array,
    start: number,
    size: number,
  ): boolean {
    if (key.length !== size) return false

    for (let index = 0; index < key.length; index++) {
      if (key.charCodeAt(index) !== bytes[start + index]) return false
    }

    return true
  }
}
