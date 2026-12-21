import { Runtime, type RuntimeBytes } from '@netifyjs/netify'

import type { InvalidOptions } from '../../../../protocol/invalid/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import type { TreeShape } from '../../../tree/index.ts'
import type { MessagePackShape } from '../../shape/codec/index.ts'

/**
 * One packet the MessagePack protocol knows
 */
export type MessagePackEntry = {
  /**
   * Its name on the wire
   */
  readonly name: string

  /**
   * Its packet class
   */
  readonly type: SchemaType<object>

  /**
   * Per-packet invalid handling override, or null
   */
  readonly invalid: InvalidOptions | null

  /**
   * Its name pre-encoded as a MessagePack fixstr, or null
   */
  readonly nameBytes: Uint8Array | null

  /**
   * Pre-encoded fixmap header, type key and name bytes, or null
   */
  readonly prefixBytes: Uint8Array | null

  /**
   * Its schema as plain value steps
   */
  readonly shape: TreeShape<object>

  /**
   * Compiled direct MessagePack codec, or null
   */
  readonly fast: MessagePackShape<object> | null
}

/**
 * Inspects MessagePack map headers and dispatches cached fast-path reads
 * @class
 */
export class MessagePackHeader {
  /**
   * Cached runtime byte helpers
   */
  private static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Key naming each packet's type
   */
  private readonly key: string

  /**
   * Key pre-encoded as a MessagePack fixstr, or null
   */
  private readonly keyBytes: Uint8Array | null

  /**
   * Pre-encoded header bytes of the last packet read directly, or null
   */
  private lastNameBytes: Uint8Array | null

  /**
   * Entry for the last packet read directly, or null
   */
  private lastNamed: MessagePackEntry | null

  /**
   * Readable fast-path entries by 32-bit FNV-1a ASCII name hash, null on collision
   */
  private readonly byHash: Map<number, MessagePackEntry | null>

  /**
   * @param key key naming each packet's type
   * @param keyBytes pre-encoded fixstr bytes for key, or null
   */
  public constructor(key: string, keyBytes: Uint8Array | null) {
    this.key = key
    this.keyBytes = keyBytes
    this.lastNameBytes = null
    this.lastNamed = null
    this.byHash = new Map<number, MessagePackEntry | null>()
  }

  /**
   * Indexes a readable packet entry by its raw ASCII wire name hash
   * @param entry registered packet entry
   */
  public register(entry: MessagePackEntry): void {
    const nameBytes = entry.nameBytes
    if (nameBytes === null || entry.prefixBytes === null) return

    const hash = MessagePackHeader.hashAscii(nameBytes, 1, nameBytes.length)
    if (hash < 0) return

    if (this.byHash.has(hash)) {
      this.byHash.set(hash, null)
      return
    }

    this.byHash.set(hash, entry)
  }

  /**
   * Pre-encoded map header, type key and packet name bytes, or null
   * @param keyBytes pre-encoded fixstr bytes for key, or null
   * @param nameBytes pre-encoded fixstr bytes for packet name, or null
   * @param entries total map entries including the tag
   */
  public static buildPrefix(
    keyBytes: Uint8Array | null,
    nameBytes: Uint8Array | null,
    entries: number,
  ): Uint8Array | null {
    if (keyBytes === null || nameBytes === null) return null

    if (entries <= 15) {
      const prefix = new Uint8Array(1 + keyBytes.length + nameBytes.length)
      prefix[0] = 0x80 | entries
      prefix.set(keyBytes, 1)
      prefix.set(nameBytes, 1 + keyBytes.length)
      return prefix
    }

    if (entries <= 0xffff) {
      const prefix = new Uint8Array(3 + keyBytes.length + nameBytes.length)
      prefix[0] = 0xde
      prefix[1] = entries >>> 8
      prefix[2] = entries & 0xff
      prefix.set(keyBytes, 3)
      prefix.set(nameBytes, 3 + keyBytes.length)
      return prefix
    }

    return null
  }

  /**
   * Whether bytes at an offset equal a constant array
   * @param bytes backing array
   * @param at starting offset
   * @param expected bytes to match
   */
  public static matches(
    bytes: Uint8Array,
    at: number,
    expected: Uint8Array,
  ): boolean {
    for (let index = 0; index < expected.length; index++) {
      if (bytes[at + index] !== expected[index]) return false
    }

    return true
  }

  /**
   * Packet wire name from the leading MessagePack type entry, or null
   * @param bytes encoded frame bytes
   * @param start first byte of the MessagePack map
   * @param end frame end offset
   */
  public packetName(
    bytes: Uint8Array,
    start: number,
    end: number,
  ): string | null {
    if (start >= end) return null

    const head = bytes[start] ?? 0
    let at: number
    if (head >= 0x81 && head <= 0x8f) {
      at = start + 1
    } else if (head === 0xde && start + 3 <= end) {
      const count = ((bytes[start + 1] ?? 0) << 8) | (bytes[start + 2] ?? 0)
      if (count === 0) return null

      at = start + 3
    } else if (head === 0xdf && start + 5 <= end) {
      const count =
        (((bytes[start + 1] ?? 0) << 24) |
          ((bytes[start + 2] ?? 0) << 16) |
          ((bytes[start + 3] ?? 0) << 8) |
          (bytes[start + 4] ?? 0)) >>>
        0
      if (count === 0) return null

      at = start + 5
    } else {
      return null
    }

    const keyEnd = MessagePackHeader.matchKeyBytes(
      bytes,
      at,
      end,
      this.key,
      this.keyBytes,
    )
    if (keyEnd < 0 || keyEnd >= end) return null

    return MessagePackHeader.readStringAt(bytes, keyEnd, end)
  }

  /**
   * Decodes a standard-order fixmap into a packet, or null
   * @param bytes backing array
   * @param start first byte of the packet
   * @param end index just past the packet
   * @param names readable packet entries by wire name
   */
  public tryFastRead(
    bytes: Uint8Array,
    start: number,
    end: number,
    names: Map<string, MessagePackEntry>,
  ): object | null {
    const lastPrefix = this.lastNameBytes
    if (
      lastPrefix !== null &&
      start + lastPrefix.length <= end &&
      MessagePackHeader.matches(bytes, start, lastPrefix)
    ) {
      return (
        this.lastNamed?.fast?.read(bytes, start + lastPrefix.length, end) ??
        null
      )
    }

    const keyBytes = this.keyBytes
    if (keyBytes === null || start >= end) return null

    const head = bytes[start] ?? 0
    let count: number
    let at: number
    if (head >= 0x81 && head <= 0x8f) {
      count = head & 0x0f
      at = start + 1
    } else if (head === 0xde && start + 3 <= end) {
      count = ((bytes[start + 1] ?? 0) << 8) | (bytes[start + 2] ?? 0)
      at = start + 3
    } else {
      return null
    }

    const keyLength = keyBytes.length
    if (at + keyLength > end) return null

    for (let index = 0; index < keyLength; index++) {
      if (bytes[at + index] !== keyBytes[index]) return null
    }

    at += keyLength
    if (at >= end) return null

    const nameHead = bytes[at] ?? 0
    if ((nameHead & 0xe0) !== 0xa0) return null

    const nameLength = nameHead & 0x1f
    const nameStart = at + 1
    const nameEnd = nameStart + nameLength
    if (nameEnd > end) return null

    let entry: MessagePackEntry | null = null
    let hash = 0x811c9dc5
    let ascii = true
    for (let index = nameStart; index < nameEnd; index++) {
      const byte = bytes[index] ?? 0
      if (byte >= 0x80) {
        ascii = false
        break
      }

      hash = Math.imul(hash ^ byte, 0x01000193)
    }

    if (ascii) {
      const candidate = this.byHash.get(hash >>> 0)
      const nameBytes = candidate?.nameBytes ?? null
      if (
        candidate !== undefined &&
        candidate !== null &&
        nameBytes !== null &&
        at + nameBytes.length === nameEnd &&
        MessagePackHeader.matches(bytes, at, nameBytes)
      ) {
        entry = candidate
      }
    }

    if (entry === null) {
      const name = MessagePackHeader.runtimeBytes.utf8Slice(
        bytes,
        nameStart,
        nameEnd,
      )
      entry = names.get(name) ?? null
    }

    const fast = entry?.fast ?? null
    if (entry === null || fast === null) return null
    if (count > fast.entries || count < fast.fewest) return null

    if (count === fast.entries && entry.prefixBytes !== null) {
      this.lastNameBytes = entry.prefixBytes
      this.lastNamed = entry
    }

    return fast.read(bytes, nameEnd, end, count)
  }

  /**
   * Unsigned 32-bit FNV-1a hash of an ASCII byte range, or -1 for non-ASCII
   * @param bytes backing array
   * @param start first byte
   * @param finish index just past the last byte
   */
  private static hashAscii(
    bytes: Uint8Array,
    start: number,
    finish: number,
  ): number {
    let hash = 0x811c9dc5
    for (let index = start; index < finish; index++) {
      const byte = bytes[index] ?? 0
      if (byte >= 0x80) return -1

      hash = Math.imul(hash ^ byte, 0x01000193)
    }

    return hash >>> 0
  }

  /**
   * Offset just past a matching MessagePack key string, or -1
   * @param bytes encoded frame bytes
   * @param at starting offset of the key string
   * @param end frame end offset
   * @param key expected key string
   * @param keyBytes pre-encoded fixstr bytes for key, or null
   */
  private static matchKeyBytes(
    bytes: Uint8Array,
    at: number,
    end: number,
    key: string,
    keyBytes: Uint8Array | null,
  ): number {
    if (keyBytes !== null) {
      const length = keyBytes.length
      if (at + length > end) return -1

      return MessagePackHeader.matches(bytes, at, keyBytes) ? at + length : -1
    }

    const head = bytes[at] ?? 0
    let length: number
    let start: number
    if ((head & 0xe0) === 0xa0) {
      length = head & 0x1f
      start = at + 1
    } else if (head === 0xd9 && at + 2 <= end) {
      length = bytes[at + 1] ?? 0
      start = at + 2
    } else if (head === 0xda && at + 3 <= end) {
      length = ((bytes[at + 1] ?? 0) << 8) | (bytes[at + 2] ?? 0)
      start = at + 3
    } else if (head === 0xdb && at + 5 <= end) {
      length =
        (((bytes[at + 1] ?? 0) << 24) |
          ((bytes[at + 2] ?? 0) << 16) |
          ((bytes[at + 3] ?? 0) << 8) |
          (bytes[at + 4] ?? 0)) >>>
        0
      start = at + 5
    } else {
      return -1
    }

    const finish = start + length
    if (finish > end) return -1

    return MessagePackHeader.runtimeBytes.utf8Slice(bytes, start, finish) ===
      key
      ? finish
      : -1
  }

  /**
   * Decodes one MessagePack string at an offset, or null
   * @param bytes encoded frame bytes
   * @param at starting offset of the string
   * @param end frame end offset
   */
  private static readStringAt(
    bytes: Uint8Array,
    at: number,
    end: number,
  ): string | null {
    const head = bytes[at] ?? 0
    let length: number
    let start: number
    if ((head & 0xe0) === 0xa0) {
      length = head & 0x1f
      start = at + 1
    } else if (head === 0xd9 && at + 2 <= end) {
      length = bytes[at + 1] ?? 0
      start = at + 2
    } else if (head === 0xda && at + 3 <= end) {
      length = ((bytes[at + 1] ?? 0) << 8) | (bytes[at + 2] ?? 0)
      start = at + 3
    } else if (head === 0xdb && at + 5 <= end) {
      length =
        (((bytes[at + 1] ?? 0) << 24) |
          ((bytes[at + 2] ?? 0) << 16) |
          ((bytes[at + 3] ?? 0) << 8) |
          (bytes[at + 4] ?? 0)) >>>
        0
      start = at + 5
    } else {
      return null
    }

    const finish = start + length
    if (finish > end) return null

    return MessagePackHeader.runtimeBytes.utf8Slice(bytes, start, finish)
  }
}
