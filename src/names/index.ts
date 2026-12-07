import type { ByteBuf } from '@netifyjs/netify'

/**
 * Reads short strings off a buffer and reuses the ones it's seen
 * @class
 */
export class NameTable {
  /**
   * Longest string kept, in bytes
   */
  private static readonly limit: number = 24

  /**
   * How many strings are kept, a power of two
   */
  private static readonly slots: number = 256

  /**
   * Every one byte ASCII string, by its code
   */
  private static readonly letters: readonly string[] = Array.from(
    { length: 128 },
    (_: unknown, code: number): string => String.fromCharCode(code),
  )

  /**
   * Bytes of each kept string
   */
  private readonly spelt: (Uint8Array | undefined)[]

  /**
   * Each kept string
   */
  private readonly names: (string | undefined)[]

  /**
   * Starts with nothing kept
   */
  public constructor() {
    this.spelt = new Array<Uint8Array | undefined>(NameTable.slots)
    this.names = new Array<string | undefined>(NameTable.slots)
  }

  /**
   * Reads a string, reusing the last short one spelt the same
   * @param size how many bytes it takes
   * @param buffer where it comes from
   */
  public read(size: number, buffer: ByteBuf): string {
    if (size > NameTable.limit || size > buffer.readableBytes) {
      return buffer.readString(size)
    }

    const bytes = buffer.array
    const start = buffer.arrayOffset + buffer.readerIndex
    const letter =
      size === 1 ? NameTable.letters[bytes[start] ?? 128] : undefined
    if (letter !== undefined) {
      buffer.skipBytes(1)
      return letter
    }

    let hash = size
    for (let at = start; at < start + size; at++) {
      hash = (hash * 31 + (bytes[at] ?? 0)) | 0
    }

    const slot = hash & (NameTable.slots - 1)
    const spelt = this.spelt[slot]
    let same = spelt?.length === size
    for (let index = 0; same && index < size; index++) {
      same = spelt?.[index] === bytes[start + index]
    }

    const known = this.names[slot]
    if (same && known !== undefined) {
      buffer.skipBytes(size)
      return known
    }

    const name = buffer.readString(size)
    this.spelt[slot] = bytes.slice(start, start + size)
    this.names[slot] = name

    return name
  }
}
