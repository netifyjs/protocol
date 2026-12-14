import { ByteBuf, Runtime, type RuntimeBytes } from '@netifyjs/netify'

/**
 * Shared byte buffers and low-level MessagePack wire helpers
 * @class
 */
export class ShapeBytes {
  /**
   * Cached runtime byte helpers
   */
  public static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Shared 8-byte scratch array for float and 64-bit conversions
   */
  public static readonly scratchBytes: Uint8Array = new Uint8Array(8)

  /**
   * DataView over the shared 8-byte scratch array
   */
  public static readonly scratchView: DataView = new DataView(
    ShapeBytes.scratchBytes.buffer,
  )

  /**
   * Deepest nested packet allowed
   */
  public static readonly deepest: number = 256

  /**
   * Encodes short static key strings once at registration
   */
  private static readonly textEncoder: TextEncoder = new TextEncoder()

  /**
   * Largest small copy made with new Uint8Array and copyBytes
   */
  private static readonly smallCopy: number = 192

  /**
   * Encodes a short string as a MessagePack fixstr, or null
   * @param text any key or packet name
   */
  public static encodeKey(text: string): Uint8Array | null {
    const raw = ShapeBytes.textEncoder.encode(text)
    if (raw.length > 31) return null

    const bytes = new Uint8Array(1 + raw.length)
    bytes[0] = 0xa0 | raw.length
    bytes.set(raw, 1)
    return bytes
  }

  /**
   * Writes a string into a target buffer at offset and returns the next offset
   * @param target where the bytes go
   * @param at index to write at
   * @param value text to encode
   */
  public static writeString(
    target: Uint8Array,
    at: number,
    value: string,
  ): number {
    const length = value.length
    if (length < 0x40) {
      const header = length < 0x20 ? 1 : 2
      const start = at + header
      let ascii = true
      for (let index = 0; index < length; index++) {
        const code = value.charCodeAt(index)
        if (code >= 0x80) {
          ascii = false
          break
        }

        target[start + index] = code
      }

      if (ascii) {
        if (header === 1) {
          target[at] = 0xa0 | length
        } else {
          target[at] = 0xd9
          target[at + 1] = length
        }

        return start + length
      }
    }

    const most = 3 * length
    const reserved =
      length < 0x20 ? 1 : length < 0x100 ? 2 : length < 0x10000 ? 3 : 5
    const size = ShapeBytes.runtimeBytes.utf8Write(
      target,
      value,
      at + reserved,
      most,
    )
    const header = size < 0x20 ? 1 : size < 0x100 ? 2 : size < 0x10000 ? 3 : 5

    if (header !== reserved) {
      target.copyWithin(at + header, at + reserved, at + reserved + size)
    }

    if (header === 1) {
      target[at] = 0xa0 | size
    } else if (header === 2) {
      target[at] = 0xd9
      target[at + 1] = size
    } else if (header === 3) {
      target[at] = 0xda
      target[at + 1] = size >>> 8
      target[at + 2] = size
    } else {
      target[at] = 0xdb
      target[at + 1] = size >>> 24
      target[at + 2] = size >>> 16
      target[at + 3] = size >>> 8
      target[at + 4] = size
    }

    return at + header + size
  }

  /**
   * Writes binary bytes into a target buffer at offset and returns the next offset
   * @param target where the bytes go
   * @param at index to write at
   * @param value raw bytes to encode
   */
  public static writeBytes(
    target: Uint8Array,
    at: number,
    value: Uint8Array,
  ): number {
    const size = value.length
    let header: number
    if (size < 0x100) {
      target[at] = 0xc4
      target[at + 1] = size
      header = 2
    } else if (size < 0x10000) {
      target[at] = 0xc5
      target[at + 1] = size >>> 8
      target[at + 2] = size
      header = 3
    } else {
      target[at] = 0xc6
      target[at + 1] = size >>> 24
      target[at + 2] = size >>> 16
      target[at + 3] = size >>> 8
      target[at + 4] = size
      header = 5
    }

    if (size >= 24) target.set(value, at + header)
    else ByteBuf.copyBytes(value, 0, target, at + header, size)

    return at + header + size
  }

  /**
   * Copies raw bytes out of a MessagePack buffer
   * @param bytes backing buffer
   * @param start first byte
   * @param size byte count
   */
  public static copySlice(
    bytes: Uint8Array,
    start: number,
    size: number,
  ): Uint8Array {
    if (size > ShapeBytes.smallCopy) {
      return bytes.slice(start, start + size)
    }

    const copy = new Uint8Array(size)
    ByteBuf.copyBytes(bytes, start, copy, 0, size)
    return copy
  }

  /**
   * Joins several small byte arrays into one
   * @param parts byte arrays in order
   */
  public static join(parts: readonly Uint8Array[]): Uint8Array {
    let length = 0
    for (const part of parts) length += part.length

    const joined = new Uint8Array(length)
    let offset = 0
    for (const part of parts) {
      joined.set(part, offset)
      offset += part.length
    }

    return joined
  }
}
