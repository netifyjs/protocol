import type { RuntimeBytes } from '@netifyjs/netify'

import type { RegisteredPacket } from '../../../describe/index.ts'
import type { InvalidOptions } from '../../../protocol/invalid/index.ts'
import type { Role } from '../../../protocol/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import { TreeFields, TreeShape, type TreeStyle } from '../../tree/index.ts'
import { JsonFormatter } from '../format/compiler/index.ts'
import { JsonByteReader } from '../read/compiler/index.ts'
import { JsonWire } from '../wire/index.ts'
import { JsonByteWriter } from '../write/compiler/index.ts'
import type { Formatter } from '../format/formatter/index.ts'
import type { ByteReader } from '../read/reader/index.ts'
import type { FastBytes } from '../write/pair/index.ts'

/**
 * One packet registered on a JSON protocol
 */
export type JsonEntry = {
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
   * Pre-encoded opening tag bytes up to the closing quote of the packet name
   */
  readonly tagBytes: Uint8Array

  /**
   * Its schema as plain value steps
   */
  readonly shape: TreeShape<object>

  /**
   * Direct byte reader for canonical JSON, or null
   */
  readonly fastRead: ByteReader | null

  /**
   * Direct byte bound and writer for plain JSON, or null
   */
  readonly fastBytes: FastBytes | null

  /**
   * Direct JSON formatter, or null
   */
  readonly write: Formatter | null
}

/**
 * Packet registry and cached lookup table for a JSON protocol
 * @class
 */
export class JsonTable {
  /**
   * Registered packet metadata in registration order
   */
  public readonly registered: RegisteredPacket[]

  /**
   * Property naming each packet's type
   */
  private readonly key: string

  /**
   * Trailing frame delimiter byte
   */
  private readonly delimiter: number

  /**
   * Leaf and unknown-field decoding style
   */
  private readonly treeStyle: TreeStyle

  /**
   * Pre-encoded prefix up to the opening quote of the packet name
   */
  private readonly prefixBytes: Uint8Array

  /**
   * Runtime byte conversion helpers
   */
  private readonly runtimeBytes: RuntimeBytes

  /**
   * Packets by wire name
   */
  private readonly names: Map<string, JsonEntry>

  /**
   * Outbound packet classes by wire name
   */
  private readonly writeNames: Map<string, unknown>

  /**
   * Packets by class
   */
  private readonly types: Map<unknown, JsonEntry>

  /**
   * Every packet compiled so far, nested ones included
   */
  private readonly shapes: Map<unknown, TreeShape<unknown>>

  /**
   * Plain readers and writers for single fields
   */
  private readonly treeFields: TreeFields

  /**
   * Last packet name parsed, or null
   */
  private lastName: string | null

  /**
   * Entry for the last packet name parsed, or null
   */
  private lastNamed: JsonEntry | null

  /**
   * Tag bytes for the last packet read off raw bytes, or null
   */
  private lastTagBytes: Uint8Array | null

  /**
   * Entry for the last packet read off raw bytes, or null
   */
  private lastFastNamed: JsonEntry | null

  /**
   * Last packet class formatted, or null
   */
  private lastType: unknown

  /**
   * Entry for the last packet class formatted, or null
   */
  private lastTyped: JsonEntry | null

  /**
   * Readable entries by 32-bit FNV-1a ASCII name hash, null on collision
   */
  private readonly byHash: Map<number, JsonEntry | null>

  /**
   * @param key property naming each packet's type
   * @param delimiter trailing frame delimiter byte
   * @param treeStyle leaf and unknown-field decoding style
   * @param runtimeBytes runtime byte conversion helpers
   */
  public constructor(
    key: string,
    delimiter: number,
    treeStyle: TreeStyle,
    runtimeBytes: RuntimeBytes,
  ) {
    this.key = key
    this.delimiter = delimiter
    this.treeStyle = treeStyle
    this.prefixBytes = JsonWire.encodeUtf8(`{${JSON.stringify(key)}:"`)
    this.runtimeBytes = runtimeBytes
    this.names = new Map<string, JsonEntry>()
    this.writeNames = new Map<string, unknown>()
    this.types = new Map<unknown, JsonEntry>()
    this.registered = []
    this.shapes = new Map<unknown, TreeShape<unknown>>()
    this.treeFields = new TreeFields(treeStyle, this.shapes)
    this.lastName = null
    this.lastNamed = null
    this.lastTagBytes = null
    this.lastFastNamed = null
    this.lastType = null
    this.lastTyped = null
    this.byHash = new Map<number, JsonEntry | null>()
  }

  /**
   * Compiles and registers a packet entry under its wire name
   * @param name its tag on the wire
   * @param type the packet class
   * @param sender the end that sends it, or null for both
   * @param reads whether this end reads it
   * @param writes whether this end writes it
   */
  public add<P extends object>(
    name: string,
    type: SchemaType<P>,
    sender: Role | null,
    reads: boolean,
    writes: boolean,
  ): JsonEntry {
    const reason = this.clash(name, type, reads, writes)
    if (reason !== null) throw new Error(reason)

    const shape = TreeShape.of<P>(type, this.treeStyle, this.shapes)
    const entry: JsonEntry = {
      name,
      type,
      invalid: type.schema.invalid,
      tagBytes: JsonWire.encodeUtf8(
        `{${JSON.stringify(this.key)}:${JSON.stringify(name)}`,
      ),
      shape,
      fastRead: reads
        ? JsonByteReader.compile<P>(type, this.runtimeBytes, this.treeFields)
        : null,
      fastBytes: writes
        ? JsonByteWriter.compile<P>(
            this.key,
            name,
            this.delimiter,
            type,
            this.runtimeBytes,
            this.treeFields,
          )
        : null,
      write: writes
        ? JsonFormatter.compile<P>(this.key, name, type, this.runtimeBytes)
        : null,
    }
    if (reads) {
      this.names.set(name, entry)
      this.indexHash(entry)
    }

    if (writes) {
      this.types.set(type, entry)
      this.writeNames.set(name, type)
    }

    this.registered.push({ id: name, type, sender })
    return entry
  }

  /**
   * Entry a packet name is read under, or null
   * @param name its tag on the wire
   */
  public forRead(name: string): JsonEntry | null {
    if (name === this.lastName) return this.lastNamed

    const entry = this.names.get(name) ?? null
    this.lastName = name
    this.lastNamed = entry
    return entry
  }

  /**
   * Per-packet invalid handling override for a wire name, or null
   * @param name its tag on the wire
   */
  public forInvalid(name: string): InvalidOptions | null {
    return this.names.get(name)?.invalid ?? null
  }

  /**
   * Entry a packet is written under, or null
   * @param packet what's being sent
   */
  public forWrite(packet: unknown): JsonEntry | null {
    if (typeof packet !== 'object' || packet === null) return null

    const type: unknown = packet.constructor
    if (type === this.lastType) return this.lastTyped

    const entry = this.types.get(type) ?? null
    this.lastType = type
    this.lastTyped = entry
    return entry
  }

  /**
   * Packet class read from the JSON type property without parsing fields, or null
   * @param bytes encoded wire frame
   */
  public packetType(bytes: Uint8Array): unknown {
    const name = JsonWire.readPacketName(
      bytes,
      this.prefixBytes,
      this.runtimeBytes,
    )
    if (name === null) return null

    return this.writeNames.get(name) ?? this.names.get(name)?.type ?? null
  }

  /**
   * Reads a canonical JSON packet straight off raw bytes, or null
   * @param bytes backing array
   * @param start first byte of the packet
   * @param end index just past the packet
   */
  public parseBytes(
    bytes: Uint8Array,
    start: number,
    end: number,
  ): object | null {
    if (start >= end || bytes[start] !== 0x7b) return null

    const lastTag = this.lastTagBytes
    let at: number
    let entry: JsonEntry | null
    if (
      lastTag !== null &&
      start + lastTag.length < end &&
      JsonWire.matches(bytes, start, lastTag)
    ) {
      entry = this.lastFastNamed
      at = start + lastTag.length
    } else {
      const prefix = this.prefixBytes
      if (
        start + prefix.length >= end ||
        !JsonWire.matches(bytes, start, prefix)
      ) {
        return null
      }

      at = start + prefix.length
      let close = at
      let hash = 0x811c9dc5
      let ascii = true
      while (close < end) {
        const byte = bytes[close] ?? 0
        if (byte === 0x22) break
        if (byte === 0x5c || byte < 0x20) return null
        if (byte >= 0x80) ascii = false
        else hash = Math.imul(hash ^ byte, 0x01000193)

        close += 1
      }

      if (close >= end) return null

      entry = null
      if (ascii) {
        const candidate = this.byHash.get(hash >>> 0)
        if (
          candidate !== undefined &&
          candidate !== null &&
          start + candidate.tagBytes.length === close + 1 &&
          JsonWire.matches(bytes, start, candidate.tagBytes)
        ) {
          entry = candidate
        }
      }

      if (entry === null) {
        const name = this.runtimeBytes.utf8Slice(bytes, at, close)
        entry = this.names.get(name) ?? null
      }

      if (entry !== null) {
        this.lastTagBytes = entry.tagBytes
        this.lastFastNamed = entry
      }

      at = close + 1
    }

    const fast = entry?.fastRead ?? null
    if (fast === null) return null

    return fast(bytes, at, end)
  }

  /**
   * Why a packet can't go under a name, or null
   * @param name its tag on the wire
   * @param type the packet class
   * @param reads whether this end reads it
   * @param writes whether this end writes it
   */
  private clash(
    name: string,
    type: SchemaType<object>,
    reads: boolean,
    writes: boolean,
  ): string | null {
    if (name.length === 0) return 'Name is invalid'
    if (reads && this.names.has(name)) return 'Name is taken'
    if (writes && this.types.has(type)) return 'Packet is already added'

    const key = this.key
    const fields = type.schema.entries
    if (fields.some((entry: { name: string }): boolean => entry.name === key)) {
      return 'Field name is taken'
    }

    return null
  }

  /**
   * Indexes a readable packet entry by its raw ASCII tag name hash
   * @param entry registered packet entry
   */
  private indexHash(entry: JsonEntry): void {
    const tagBytes = entry.tagBytes
    const start = this.prefixBytes.length
    const finish = tagBytes.length - 1
    if (finish <= start) return

    let hash = 0x811c9dc5
    for (let index = start; index < finish; index++) {
      const byte = tagBytes[index] ?? 0
      if (byte >= 0x80 || byte === 0x5c || byte === 0x22 || byte < 0x20) return

      hash = Math.imul(hash ^ byte, 0x01000193)
    }

    const key = hash >>> 0
    if (this.byHash.has(key)) {
      this.byHash.set(key, null)
      return
    }

    this.byHash.set(key, entry)
  }
}
