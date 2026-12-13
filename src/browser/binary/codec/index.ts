import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import type { FieldType } from '../../../field/base/index.ts'
import { BigIntField } from '../../../field/bigint/index.ts'
import { BooleanField } from '../../../field/boolean/index.ts'
import { BytesField } from '../../../field/bytes/index.ts'
import { ChoiceField } from '../../../field/choice/index.ts'
import { CustomField } from '../../../field/custom/index.ts'
import { DateField } from '../../../field/date/index.ts'
import {
  DiscriminatedField,
  type DiscriminatedEntry,
  type DiscriminatedVariants,
} from '../../../field/discriminated/index.ts'
import { FallbackField } from '../../../field/fallback/index.ts'
import { FlagsField } from '../../../field/flags/index.ts'
import { JsonField } from '../../../field/json/index.ts'
import { ListField } from '../../../field/list/index.ts'
import { LiteralField } from '../../../field/literal/index.ts'
import { MapField } from '../../../field/map/index.ts'
import { NestedField } from '../../../field/nested/index.ts'
import { NumberField, type NumberKind } from '../../../field/number/index.ts'
import { OptionalField } from '../../../field/optional/index.ts'
import { QuantizedField } from '../../../field/quantized/index.ts'
import { SetField } from '../../../field/set/index.ts'
import { TextField, type PrefixSize } from '../../../field/text/index.ts'
import { TransformField } from '../../../field/transform/index.ts'
import { TupleField } from '../../../field/tuple/index.ts'
import { UnionField } from '../../../field/union/index.ts'
import { UuidField } from '../../../field/uuid/index.ts'
import { Packet } from '../../../packet/index.ts'
import type { SchemaEntry, SchemaType } from '../../../schema/index.ts'
import type { BrowserEndian } from '../../terms/index.ts'

export type { BrowserEndian } from '../../terms/index.ts'

/**
 * Positional constructor for a plain Packet.of subclass
 */
type PacketMaker<P> = new (...values: unknown[]) => P

/**
 * Reads one field value from a browser binary reader
 */
type Read = (reader: BrowserBinaryReader) => unknown

/**
 * Writes one field value into a browser binary writer
 */
type Write = (value: unknown, writer: BrowserBinaryWriter) => void

/**
 * Reads binary packet fields off a byte array using standard Web APIs
 * @class
 */
export class BrowserBinaryReader {
  /**
   * Empty byte array used before begin
   */
  private static readonly empty: Uint8Array = /* @__PURE__ */ new Uint8Array(0)

  /**
   * Shared fatal UTF-8 decoder
   */
  private static readonly textDecoder: TextDecoder =
    /* @__PURE__ */ new TextDecoder('utf-8', {
      /**
       * Rejects malformed byte sequences
       */
      fatal: true,
    })

  /**
   * Shared 8-byte scratch array for float and 64-bit reads
   */
  private static readonly scratchBytes: Uint8Array =
    /* @__PURE__ */ new Uint8Array(8)

  /**
   * DataView over the shared scratch array
   */
  private static readonly scratchView: DataView = /* @__PURE__ */ new DataView(
    BrowserBinaryReader.scratchBytes.buffer,
  )

  /**
   * Deepest nested packet allowed
   */
  private static readonly deepest: number = 256

  /**
   * Whether multi-byte numbers are little endian
   */
  private readonly little: boolean

  /**
   * Active byte array being read
   */
  private source: Uint8Array

  /**
   * Start offset of the current frame in source
   */
  private base: number

  /**
   * Next byte offset to read in source
   */
  private at: number

  /**
   * Exclusive end offset of the current frame in source
   */
  private limit: number

  /**
   * Current nested packet depth
   */
  private nesting: number

  /**
   * @param endian byte order of every number
   */
  public constructor(endian: BrowserEndian) {
    this.little = endian === 'little'
    this.source = BrowserBinaryReader.empty
    this.base = 0
    this.at = 0
    this.limit = 0
    this.nesting = 0
  }

  /**
   * Bytes left in the current frame
   */
  public get remaining(): number {
    return this.limit - this.at
  }

  /**
   * Current read position relative to the start offset
   */
  public get position(): number {
    return this.at - this.base
  }

  /**
   * Points at a byte slice for one packet decode
   * @param source backing byte array
   * @param start first byte offset
   * @param end exclusive end offset
   */
  public begin(source: Uint8Array, start: number, end: number): void {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      end > source.length
    ) {
      throw new DecoderError('Packet is invalid')
    }

    this.source = source
    this.base = start
    this.at = start
    this.limit = end
    this.nesting = 0
  }

  /**
   * Releases reference to the active byte array
   */
  public reset(): void {
    this.source = BrowserBinaryReader.empty
    this.base = 0
    this.at = 0
    this.limit = 0
    this.nesting = 0
  }

  /**
   * Enters one nested packet level
   */
  public enter(): void {
    if (this.nesting >= BrowserBinaryReader.deepest) {
      throw new DecoderError('Packet is too deep')
    }

    this.nesting += 1
  }

  /**
   * Leaves one nested packet level
   */
  public leave(): void {
    this.nesting -= 1
  }

  /**
   * Stops reading at an earlier offset
   * @param end relative end offset
   */
  public narrow(end: number): void {
    const limit = this.base + end
    if (limit > this.limit || limit < this.at) {
      throw new DecoderError('Packet is too short')
    }

    this.limit = limit
  }

  /**
   * A signed 8-bit integer
   */
  public int8(): number {
    return (this.uint8() << 24) >> 24
  }

  /**
   * An unsigned 8-bit integer
   */
  public uint8(): number {
    const at = this.take(1)
    return this.source[at] ?? 0
  }

  /**
   * A boolean byte
   */
  public boolean(): boolean {
    return this.uint8() !== 0
  }

  /**
   * A signed 16-bit integer
   */
  public int16(): number {
    return (this.uint16() << 16) >> 16
  }

  /**
   * An unsigned 16-bit integer
   */
  public uint16(): number {
    const at = this.take(2)
    const bytes = this.source
    const first = bytes[at] ?? 0
    const second = bytes[at + 1] ?? 0

    return this.little ? first | (second << 8) : (first << 8) | second
  }

  /**
   * A signed 32-bit integer
   */
  public int32(): number {
    return this.uint32() | 0
  }

  /**
   * An unsigned 32-bit integer
   */
  public uint32(): number {
    const at = this.take(4)
    const bytes = this.source
    const first = bytes[at] ?? 0
    const second = bytes[at + 1] ?? 0
    const third = bytes[at + 2] ?? 0
    const fourth = bytes[at + 3] ?? 0

    return this.little
      ? (first | (second << 8) | (third << 16) | (fourth << 24)) >>> 0
      : ((first << 24) | (second << 16) | (third << 8) | fourth) >>> 0
  }

  /**
   * A signed 64-bit integer
   */
  public int64(): bigint {
    return this.load(8).getBigInt64(0, this.little)
  }

  /**
   * An unsigned 64-bit integer
   */
  public uint64(): bigint {
    return this.load(8).getBigUint64(0, this.little)
  }

  /**
   * A 32-bit float
   */
  public float32(): number {
    return this.load(4).getFloat32(0, this.little)
  }

  /**
   * A 64-bit float
   */
  public float64(): number {
    return this.load(8).getFloat64(0, this.little)
  }

  /**
   * An unsigned varint of up to 8 bytes
   */
  public varUint(): number {
    const bytes = this.source
    const limit = this.limit
    let at = this.at
    let value = 0
    let scale = 1

    for (let count = 0; count < 8; count++) {
      if (at >= limit) throw new DecoderError('Packet is too short')

      const byte = bytes[at++] ?? 0
      if (count > 0 && byte === 0) {
        throw new DecoderError('Varint is overlong')
      }

      if (count === 7 && byte > 0x0f && byte < 0x80) {
        throw new DecoderError('Varint is too large')
      }

      value += (byte & 0x7f) * scale
      if (byte < 0x80) {
        this.at = at
        return value
      }

      scale *= 0x80
    }

    throw new DecoderError('Varint is too long')
  }

  /**
   * A zigzag signed varint
   */
  public varInt(): number {
    const bytes = this.source
    const limit = this.limit
    let at = this.at
    let value = 0
    let scale = 1

    for (let count = 0; count < 8; count++) {
      if (at >= limit) throw new DecoderError('Packet is too short')

      const byte = bytes[at++] ?? 0
      if (count > 0 && byte === 0) {
        throw new DecoderError('Varint is overlong')
      }

      if (count === 7) {
        if (byte >= 0x80) throw new DecoderError('Varint is too long')
        if (byte > 0x1f) throw new DecoderError('Varint is too large')

        if (byte > 0x0f) {
          const zigzag = BigInt(value) + (BigInt(byte) << 49n)
          const decoded = Number(
            (zigzag & 1n) === 0n ? zigzag >> 1n : -((zigzag + 1n) >> 1n),
          )
          if (
            decoded < Number.MIN_SAFE_INTEGER ||
            decoded > Number.MAX_SAFE_INTEGER
          ) {
            throw new DecoderError('Varint is too large')
          }

          this.at = at
          return decoded
        }
      }

      value += (byte & 0x7f) * scale
      if (byte < 0x80) {
        this.at = at
        return value % 2 === 0 ? value / 2 : -(value + 1) / 2
      }

      scale *= 0x80
    }

    throw new DecoderError('Varint is too long')
  }

  /**
   * A length prefix of 1, 2 or 4 bytes
   * @param prefix bytes in the prefix
   */
  public size(prefix: PrefixSize): number {
    if (prefix === 1) return this.uint8()
    if (prefix === 2) return this.uint16()
    return this.uint32()
  }

  /**
   * Length-prefixed UTF-8 text
   * @param prefix bytes in the length prefix
   */
  public string(prefix: PrefixSize = 2): string {
    const size = this.size(prefix)
    const at = this.take(size)
    if (size === 0) return ''

    try {
      return BrowserBinaryReader.textDecoder.decode(
        this.source.subarray(at, at + size),
      )
    } catch (cause) {
      throw new DecoderError('Text is invalid', { cause })
    }
  }

  /**
   * Canonical lowercase hyphenated UUID string
   */
  public uuid(): string {
    return UuidField.readBytes(this.source, this.take(UuidField.byteLength))
  }

  /**
   * Length-prefixed raw bytes
   * @param prefix bytes in the length prefix
   */
  public blob(prefix: PrefixSize = 2): Uint8Array {
    return this.bytes(this.size(prefix))
  }

  /**
   * A copy of the next byte range
   * @param size number of bytes to read
   */
  public bytes(size: number): Uint8Array {
    const at = this.take(size)
    return this.source.slice(at, at + size)
  }

  /**
   * A copy of every remaining byte in the frame
   */
  public rest(): Uint8Array {
    return this.bytes(this.remaining)
  }

  /**
   * Copies 4 or 8 bytes into scratch memory and returns its DataView
   * @param width width in bytes
   */
  private load(width: 4 | 8): DataView {
    const at = this.take(width)
    const bytes = this.source
    const scratch = BrowserBinaryReader.scratchBytes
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

    return BrowserBinaryReader.scratchView
  }

  /**
   * Advances the cursor by a byte count and returns the start offset
   * @param size number of bytes to consume
   */
  private take(size: number): number {
    const at = this.at
    if (!Number.isInteger(size) || !(size >= 0) || at + size > this.limit) {
      throw new DecoderError('Packet is too short')
    }

    this.at = at + size
    return at
  }
}

/**
 * Writes binary packet fields into a growing byte array using standard Web APIs
 * @class
 */
export class BrowserBinaryWriter {
  /**
   * Shared UTF-8 encoder
   */
  private static readonly textEncoder: TextEncoder =
    /* @__PURE__ */ new TextEncoder()

  /**
   * Largest scratch buffer capacity retained across frames
   */
  private static readonly maxRetainedBytes: number = 65536

  /**
   * Largest count each prefix width holds
   */
  private static readonly largest: Readonly<Record<PrefixSize, number>> = {
    1: 0xff,
    2: 0xffff,
    4: 0xffffffff,
  }

  /**
   * Maximum bytes one packet may take
   */
  private readonly limit: number

  /**
   * Whether multi-byte numbers are little endian
   */
  private readonly little: boolean

  /**
   * Backing buffer that grows as needed
   */
  private buffer: Uint8Array

  /**
   * Lazy DataView over the backing buffer
   */
  private view: DataView | null

  /**
   * Next byte offset to write
   */
  private position: number

  /**
   * @param limit maximum bytes one packet may take
   * @param endian byte order of every number
   */
  public constructor(limit: number, endian: BrowserEndian) {
    this.limit = limit
    this.little = endian === 'little'
    this.buffer = new Uint8Array(Math.min(limit, 256))
    this.view = null
    this.position = 0
  }

  /**
   * Total bytes written so far
   */
  public get length(): number {
    return this.position
  }

  /**
   * Starts a fresh frame with room reserved for its header
   * @param header header byte count
   */
  public start(header: number): void {
    this.shrink()
    this.position = 0
    this.room(header)
  }

  /**
   * Returns a standalone copy of the written frame
   */
  public copy(): Uint8Array {
    const result = this.buffer.slice(0, this.position)
    this.shrink()
    return result
  }

  /**
   * Backfills a 1, 2 or 4 byte unsigned integer at a header offset
   * @param at target byte offset
   * @param size width in bytes
   * @param value unsigned integer to store
   */
  public put(at: number, size: 1 | 2 | 4, value: number): void {
    if (size === 1) this.buffer[at] = value
    else if (size === 2) this.two(at, value)
    else this.four(at, value)
  }

  /**
   * A signed 8-bit integer
   * @param value integer to write
   */
  public int8(value: number): this {
    const at = this.room(1)
    this.buffer[at] = value
    return this
  }

  /**
   * An unsigned 8-bit integer
   * @param value byte to write
   */
  public uint8(value: number): this {
    const at = this.room(1)
    this.buffer[at] = value
    return this
  }

  /**
   * A boolean byte
   * @param value flag to write
   */
  public boolean(value: boolean): this {
    return this.uint8(value ? 1 : 0)
  }

  /**
   * A signed 16-bit integer
   * @param value integer to write
   */
  public int16(value: number): this {
    this.two(this.room(2), value)
    return this
  }

  /**
   * An unsigned 16-bit integer
   * @param value integer to write
   */
  public uint16(value: number): this {
    this.two(this.room(2), value)
    return this
  }

  /**
   * A signed 32-bit integer
   * @param value integer to write
   */
  public int32(value: number): this {
    this.four(this.room(4), value)
    return this
  }

  /**
   * An unsigned 32-bit integer
   * @param value integer to write
   */
  public uint32(value: number): this {
    this.four(this.room(4), value)
    return this
  }

  /**
   * A signed 64-bit integer
   * @param value bigint to write
   */
  public int64(value: bigint): this {
    const at = this.room(8)
    this.data.setBigInt64(at, value, this.little)
    return this
  }

  /**
   * An unsigned 64-bit integer
   * @param value bigint to write
   */
  public uint64(value: bigint): this {
    const at = this.room(8)
    this.data.setBigUint64(at, value, this.little)
    return this
  }

  /**
   * A 32-bit float
   * @param value float to write
   */
  public float32(value: number): this {
    const at = this.room(4)
    this.data.setFloat32(at, value, this.little)
    return this
  }

  /**
   * A 64-bit float
   * @param value float to write
   */
  public float64(value: number): this {
    const at = this.room(8)
    this.data.setFloat64(at, value, this.little)
    return this
  }

  /**
   * An unsigned varint
   * @param value non-negative safe integer
   */
  public varUint(value: number): this {
    if (value >= 0 && value < 0x80 && (value | 0) === value) {
      const at = this.room(1)
      this.buffer[at] = value
      return this
    }

    if (!Number.isSafeInteger(value) || value < 0) {
      throw new EncoderError('Varint is out of range')
    }

    let rest = value
    while (rest > 0x7f) {
      const at = this.room(1)
      this.buffer[at] = (rest % 0x80) | 0x80
      rest = Math.floor(rest / 0x80)
    }

    const at = this.room(1)
    this.buffer[at] = rest
    return this
  }

  /**
   * A zigzag signed varint
   * @param value safe integer
   */
  public varInt(value: number): this {
    if (!Number.isSafeInteger(value)) {
      throw new EncoderError('Varint is out of range')
    }

    if (value >= -4_503_599_627_370_496 && value <= 4_503_599_627_370_495) {
      return this.varUint(value < 0 ? -value * 2 - 1 : value * 2)
    }

    let rest = value < 0 ? -BigInt(value) * 2n - 1n : BigInt(value) * 2n
    while (rest > 0x7fn) {
      const at = this.room(1)
      this.buffer[at] = Number(rest & 0x7fn) | 0x80
      rest >>= 7n
    }

    const at = this.room(1)
    this.buffer[at] = Number(rest)
    return this
  }

  /**
   * A length prefix of 1, 2 or 4 bytes
   * @param prefix width in bytes
   * @param value count to write
   */
  public size(prefix: PrefixSize, value: number): this {
    if (value > BrowserBinaryWriter.largest[prefix]) {
      throw new EncoderError('Length is too large')
    }

    this.put(this.room(prefix), prefix, value)
    return this
  }

  /**
   * Length-prefixed UTF-8 text
   * @param value text to write
   * @param prefix width of the byte length prefix
   */
  public string(value: string, prefix: PrefixSize = 2): this {
    const length = value.length
    const start = this.position
    const at = this.room(prefix + length)
    const buffer = this.buffer
    const body = at + prefix
    let index = 0

    for (; index < length; index++) {
      const code = value.charCodeAt(index)
      if (code > 0x7f) break
      buffer[body + index] = code
    }

    if (index === length) {
      this.position = start
      this.size(prefix, length)
      this.position = body + length
      return this
    }

    this.position = start
    const encoded = BrowserBinaryWriter.textEncoder.encode(value)
    return this.size(prefix, encoded.length).bytes(encoded)
  }

  /**
   * Length-prefixed raw bytes
   * @param value bytes to copy
   * @param prefix width of the byte length prefix
   */
  public blob(value: Uint8Array, prefix: PrefixSize = 2): this {
    return this.size(prefix, value.length).bytes(value)
  }

  /**
   * Raw bytes with no length prefix
   * @param value bytes to copy
   */
  public bytes(value: Uint8Array): this {
    const at = this.room(value.length)
    this.buffer.set(value, at)
    return this
  }

  /**
   * Lazy DataView over the backing buffer
   */
  private get data(): DataView {
    if (this.view !== null) return this.view

    const view = new DataView(
      this.buffer.buffer,
      this.buffer.byteOffset,
      this.buffer.byteLength,
    )
    this.view = view
    return view
  }

  /**
   * Stores a 16-bit integer in the configured byte order
   * @param at target offset
   * @param value integer to write
   */
  private two(at: number, value: number): void {
    const buffer = this.buffer
    if (this.little) {
      buffer[at] = value
      buffer[at + 1] = value >>> 8
      return
    }

    buffer[at] = value >>> 8
    buffer[at + 1] = value
  }

  /**
   * Stores a 32-bit integer in the configured byte order
   * @param at target offset
   * @param value integer to write
   */
  private four(at: number, value: number): void {
    const buffer = this.buffer
    if (this.little) {
      buffer[at] = value
      buffer[at + 1] = value >>> 8
      buffer[at + 2] = value >>> 16
      buffer[at + 3] = value >>> 24
      return
    }

    buffer[at] = value >>> 24
    buffer[at + 1] = value >>> 16
    buffer[at + 2] = value >>> 8
    buffer[at + 3] = value
  }

  /**
   * Reserves bytes and returns their start offset
   * @param size number of bytes needed
   */
  private room(size: number): number {
    const at = this.position
    const end = at + size
    if (end > this.buffer.length) this.grow(end)

    this.position = end
    return at
  }

  /**
   * Expands the backing buffer up to the packet limit
   * @param needed minimum required length
   */
  private grow(needed: number): void {
    if (needed > this.limit) {
      throw new EncoderError('Packet is too large')
    }

    const next = new Uint8Array(
      Math.min(this.limit, Math.max(needed, this.buffer.length * 2)),
    )
    next.set(this.buffer.subarray(0, this.position))
    this.buffer = next
    this.view = null
  }

  /**
   * Releases oversized scratch buffers back down to the retained cap
   */
  private shrink(): void {
    if (this.buffer.length <= BrowserBinaryWriter.maxRetainedBytes) return

    this.buffer = new Uint8Array(
      Math.min(this.limit, BrowserBinaryWriter.maxRetainedBytes),
    )
    this.view = null
  }
}

/**
 * Compiles packet schemas into pure-Web binary readers and writers
 * @class
 */
export class BrowserBinaryShape<P> {
  /**
   * Shared 16-byte scratch array for UUID writes
   */
  private static readonly uuidBytes: Uint8Array =
    /* @__PURE__ */ new Uint8Array(UuidField.byteLength)

  /**
   * Deepest nested packet allowed
   */
  private static readonly deepest: number = 256

  /**
   * Active nesting depth during packet encoding
   */
  private static encodeDepth = 0

  /**
   * Fixed byte widths for numeric field kinds
   */
  private static readonly widths: Readonly<Record<NumberKind, number>> = {
    int8: 1,
    uint8: 1,
    int16: 2,
    uint16: 2,
    int32: 4,
    uint32: 4,
    float32: 4,
    float64: 8,
    varint: 8,
    varuint: 8,
  }

  /**
   * Reads a boolean flag byte and rejects values above 1
   * @param reader active binary reader
   */
  private static readonly flag = (reader: BrowserBinaryReader): boolean => {
    const byte = reader.uint8()
    if (byte > 1) throw new DecoderError('Flag is invalid')

    return byte === 1
  }

  /**
   * Packet class built by this shape
   */
  private readonly type: SchemaType<P>

  /**
   * Direct positional constructor for plain packet subclasses, or null
   */
  private readonly make: PacketMaker<P> | null

  /**
   * Field names in schema order
   */
  private readonly names: string[]

  /**
   * Field readers in schema order
   */
  private readonly reads: Read[]

  /**
   * Field writers in schema order
   */
  private readonly writes: Write[]

  /**
   * @param type packet class to compile
   */
  private constructor(type: SchemaType<P>) {
    this.type = type
    this.make = Packet.maker<P>(type) as PacketMaker<P> | null
    this.names = []
    this.reads = []
    this.writes = []
  }

  /**
   * Compiles a packet class and every nested schema it holds
   * @param type packet class
   * @param known shapes compiled so far
   */
  public static of<P>(
    type: SchemaType<P>,
    known: Map<unknown, BrowserBinaryShape<unknown>> = new Map<
      unknown,
      BrowserBinaryShape<unknown>
    >(),
  ): BrowserBinaryShape<P> {
    const found = known.get(type)
    if (found !== undefined) return found as BrowserBinaryShape<P>

    const shape = new BrowserBinaryShape<P>(type)
    known.set(type, shape)

    for (const entry of type.schema.entries) {
      shape.names.push(entry.name)
      shape.reads.push(BrowserBinaryShape.reader(entry.field, known))
      shape.writes.push(BrowserBinaryShape.writer(entry.field, known))
    }

    return shape
  }

  /**
   * Why a packet cannot be encoded on a binary wire, or null
   * @param type packet class
   */
  public static refusal(type: SchemaType<unknown>): string | null {
    const entries = type.schema.entries
    const seen = new Set<unknown>()

    for (let index = 0; index < entries.length; index++) {
      const field = entries[index]?.field
      if (field === undefined) continue

      const last = index === entries.length - 1
      if (BrowserBinaryShape.rest(field) && last) continue
      if (BrowserBinaryShape.holdsRest(field, seen)) {
        return 'Rest of the packet must come last'
      }
    }

    return null
  }

  /**
   * Reads a full packet and checks every field and packet rule
   * @param reader active binary reader
   */
  public read(reader: BrowserBinaryReader): P {
    const reads = this.reads
    const length = reads.length
    let packet: P

    if (this.make !== null) {
      const values = new Array<unknown>(length)
      for (let index = 0; index < length; index++) {
        const step = reads[index]
        if (step !== undefined) values[index] = step(reader)
      }

      packet = new this.make(...values)
    } else {
      const names = this.names
      const record: Record<string, unknown> = {}
      for (let index = 0; index < length; index++) {
        const name = names[index]
        const step = reads[index]
        if (name !== undefined && step !== undefined) {
          record[name] = step(reader)
        }
      }

      packet = this.type.from(record)
    }

    if (this.type.schema.rules.length > 0) {
      const reason = this.type.schema.breach(packet as object)
      if (reason !== null) throw new DecoderError(reason)
    }

    return packet
  }

  /**
   * Writes a full packet after checking every packet and field rule
   * @param packet instance to encode
   * @param writer active binary writer
   */
  public write(packet: object, writer: BrowserBinaryWriter): void {
    if (this.type.schema.rules.length > 0) {
      const reason = this.type.schema.breach(packet)
      if (reason !== null) throw new EncoderError(reason)
    }

    const record = packet as Readonly<Record<string, unknown>>
    const names = this.names
    const writes = this.writes

    for (let index = 0; index < names.length; index++) {
      const name = names[index]
      const step = writes[index]
      if (name !== undefined && step !== undefined) {
        step(record[name], writer)
      }
    }
  }

  /**
   * Whether a field consumes all remaining bytes
   * @param field field descriptor
   */
  private static rest(field: FieldType<unknown>): boolean {
    return (
      field instanceof BytesField && field.fixed === null && field.prefix === 0
    )
  }

  /**
   * Child fields inside composite wrappers, or null
   * @param field field descriptor
   */
  private static inside(
    field: FieldType<unknown>,
  ): readonly FieldType<unknown>[] | null {
    if (FallbackField.is(field)) return [field.inner]
    if (TransformField.is(field)) return [field.inner]
    if (TupleField.is(field)) return field.items
    if (field instanceof MapField) return [field.key, field.value]
    if (field instanceof UnionField) return field.members

    return null
  }

  /**
   * Whether a field validates its own children while reading
   * @param field field descriptor
   */
  private static holder(field: FieldType<unknown>): boolean {
    switch (field.kind) {
      case 'list':
      case 'set':
      case 'tuple':
      case 'map':
      case 'union':
      case 'discriminated':
      case 'optional':
      case 'nested':
      case 'default':
      case 'transform':
        return true
      default:
        return false
    }
  }

  /**
   * Whether a field contains a trailing bytes field anywhere inside
   * @param field field descriptor
   * @param seen visited nested classes
   */
  private static holdsRest(
    field: FieldType<unknown>,
    seen: Set<unknown>,
  ): boolean {
    if (BrowserBinaryShape.rest(field)) return true
    if (field instanceof ListField || field instanceof SetField) {
      return BrowserBinaryShape.holdsRest(field.item, seen)
    }

    if (field instanceof OptionalField) {
      return BrowserBinaryShape.holdsRest(field.inner, seen)
    }

    const inside = BrowserBinaryShape.inside(field)
    if (inside !== null) {
      return inside.some((each: FieldType<unknown>): boolean =>
        BrowserBinaryShape.holdsRest(each, seen),
      )
    }

    if (DiscriminatedField.is(field)) {
      return field.entries.some((entry: DiscriminatedEntry): boolean => {
        if (seen.has(entry.type)) return false

        seen.add(entry.type)
        return entry.type.schema.entries.some((child: SchemaEntry): boolean =>
          BrowserBinaryShape.holdsRest(child.field, seen),
        )
      })
    }

    if (!(field instanceof NestedField) || seen.has(field.type)) return false

    seen.add(field.type)
    return field.type.schema.entries.some((entry: SchemaEntry): boolean =>
      BrowserBinaryShape.holdsRest(entry.field, seen),
    )
  }

  /**
   * Minimum bytes a field occupies on the wire
   * @param field field descriptor
   * @param seen visited nested classes
   * @param custom byte estimate for custom fields
   */
  private static least(
    field: FieldType<unknown>,
    seen: Set<unknown>,
    custom: number,
  ): number {
    if (field instanceof NumberField) {
      return field.kind === 'varint' || field.kind === 'varuint'
        ? 1
        : BrowserBinaryShape.widths[field.kind]
    }

    if (field instanceof BigIntField) return 8
    if (field instanceof QuantizedField) return field.width
    if (field instanceof UuidField) return UuidField.byteLength
    if (FlagsField.is(field)) return field.width
    if (field instanceof DateField) return 8
    if (ChoiceField.is(field)) return field.width
    if (field instanceof BytesField) return field.fixed ?? field.prefix
    if (
      field instanceof TextField ||
      field instanceof JsonField ||
      field instanceof ListField ||
      field instanceof SetField ||
      field instanceof MapField
    ) {
      return field.prefix
    }

    if (field instanceof LiteralField) return 0
    if (TupleField.is(field)) {
      return field.items.reduce(
        (total: number, item: FieldType<unknown>): number =>
          total + BrowserBinaryShape.least(item, seen, custom),
        0,
      )
    }

    if (FallbackField.is(field) || TransformField.is(field)) {
      return BrowserBinaryShape.least(field.inner, seen, custom)
    }

    if (DiscriminatedField.is(field)) {
      let smallest = Number.POSITIVE_INFINITY
      for (const entry of field.entries) {
        if (seen.has(entry.type)) return 1

        seen.add(entry.type)
        const total = entry.type.schema.entries.reduce(
          (sum: number, child: SchemaEntry): number =>
            sum + BrowserBinaryShape.least(child.field, seen, custom),
          0,
        )
        seen.delete(entry.type)
        if (total < smallest) smallest = total
      }

      return 1 + (smallest === Number.POSITIVE_INFINITY ? 0 : smallest)
    }

    if (field instanceof NestedField) {
      if (seen.has(field.type)) return 0

      seen.add(field.type)
      const total = field.type.schema.entries.reduce(
        (sum: number, entry: SchemaEntry): number =>
          sum + BrowserBinaryShape.least(entry.field, seen, custom),
        0,
      )
      seen.delete(field.type)
      return total
    }

    return field instanceof CustomField ? custom : 1
  }

  /**
   * Minimum bytes one map entry occupies
   * @param field map field descriptor
   * @param custom byte estimate for custom fields
   */
  private static pair(
    field: MapField<unknown, unknown>,
    custom: number,
  ): number {
    return (
      BrowserBinaryShape.least(field.key, new Set<unknown>(), custom) +
      BrowserBinaryShape.least(field.value, new Set<unknown>(), custom)
    )
  }

  /**
   * Builds a validated field reader
   * @param field field descriptor
   * @param known shapes compiled so far
   */
  private static reader(
    field: FieldType<unknown>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Read {
    const read = BrowserBinaryShape.plainReader(field, known)
    if (BrowserBinaryShape.holder(field)) {
      if (field.rules.length === 0) return read

      return (reader: BrowserBinaryReader): unknown => {
        const value = read(reader)
        const reason = field.breach(value)
        if (reason !== null) throw new DecoderError(reason)

        return value
      }
    }

    if (!field.ruled) return read

    return (reader: BrowserBinaryReader): unknown => {
      const value = read(reader)
      const reason = field.refusal(value)
      if (reason !== null) throw new DecoderError(reason)

      return value
    }
  }

  /**
   * Builds an unchecked field reader
   * @param field field descriptor
   * @param known shapes compiled so far
   */
  private static plainReader(
    field: FieldType<unknown>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Read {
    if (field instanceof NumberField) {
      return BrowserBinaryShape.numberReader(field)
    }

    if (field instanceof QuantizedField) {
      return BrowserBinaryShape.quantizedReader(field)
    }

    if (field instanceof BigIntField) {
      return field.kind === 'int64'
        ? (reader: BrowserBinaryReader): bigint => reader.int64()
        : (reader: BrowserBinaryReader): bigint => reader.uint64()
    }

    if (field instanceof BooleanField) return BrowserBinaryShape.flag
    if (field instanceof TextField) {
      const prefix = field.prefix
      return (reader: BrowserBinaryReader): string => reader.string(prefix)
    }

    if (field instanceof BytesField) {
      if (field.fixed !== null) {
        const size = field.fixed
        return (reader: BrowserBinaryReader): Uint8Array => reader.bytes(size)
      }

      const prefix = field.prefix
      if (prefix === 0) {
        return (reader: BrowserBinaryReader): Uint8Array => reader.rest()
      }

      return (reader: BrowserBinaryReader): Uint8Array => reader.blob(prefix)
    }

    if (field instanceof UuidField) {
      return (reader: BrowserBinaryReader): string => reader.uuid()
    }

    if (FlagsField.is(field)) return BrowserBinaryShape.flagsReader(field)
    if (field instanceof DateField) return BrowserBinaryShape.dateReader(field)
    if (ChoiceField.is(field)) return BrowserBinaryShape.choiceReader(field)
    if (field instanceof ListField) {
      return BrowserBinaryShape.listReader(field, known)
    }

    if (field instanceof SetField) {
      return BrowserBinaryShape.setReader(field, known)
    }

    if (field instanceof OptionalField) {
      const inner = BrowserBinaryShape.reader(field.inner, known)
      return (reader: BrowserBinaryReader): unknown =>
        BrowserBinaryShape.flag(reader) ? inner(reader) : null
    }

    if (field instanceof NestedField) {
      const shape = BrowserBinaryShape.of<unknown>(field.type, known)
      return (reader: BrowserBinaryReader): unknown => {
        reader.enter()
        try {
          return shape.read(reader)
        } finally {
          reader.leave()
        }
      }
    }

    if (field instanceof LiteralField) {
      const value: unknown = field.value
      return (): unknown => value
    }

    if (TupleField.is(field)) {
      const items = field.items.map((item: FieldType<unknown>): Read =>
        BrowserBinaryShape.reader(item, known),
      )
      return (reader: BrowserBinaryReader): unknown[] =>
        items.map((item: Read): unknown => item(reader))
    }

    if (field instanceof MapField) {
      return BrowserBinaryShape.mapReader(field, known)
    }

    if (field instanceof UnionField) {
      return BrowserBinaryShape.unionReader(field, known)
    }

    if (DiscriminatedField.is(field)) {
      return BrowserBinaryShape.discriminatedReader(field, known)
    }

    if (field instanceof JsonField) return BrowserBinaryShape.jsonReader(field)
    if (FallbackField.is(field)) {
      return BrowserBinaryShape.reader(field.inner, known)
    }

    if (TransformField.is(field)) {
      return BrowserBinaryShape.transformReader(field, known)
    }

    if (field instanceof CustomField && field.options.read !== undefined) {
      return field.options.read as unknown as Read
    }

    throw new Error('Field has no binary form')
  }

  /**
   * Builds a numeric field reader
   * @param field number field descriptor
   */
  private static numberReader(field: NumberField): Read {
    switch (field.kind) {
      case 'int8':
        return (reader: BrowserBinaryReader): number => reader.int8()
      case 'uint8':
        return (reader: BrowserBinaryReader): number => reader.uint8()
      case 'int16':
        return (reader: BrowserBinaryReader): number => reader.int16()
      case 'uint16':
        return (reader: BrowserBinaryReader): number => reader.uint16()
      case 'int32':
        return (reader: BrowserBinaryReader): number => reader.int32()
      case 'uint32':
        return (reader: BrowserBinaryReader): number => reader.uint32()
      case 'float32':
        return (reader: BrowserBinaryReader): number => reader.float32()
      case 'float64':
        return (reader: BrowserBinaryReader): number => reader.float64()
      case 'varint':
        return (reader: BrowserBinaryReader): number => reader.varInt()
      case 'varuint':
        return (reader: BrowserBinaryReader): number => reader.varUint()
    }
  }

  /**
   * Builds a quantised float reader
   * @param field quantised field descriptor
   */
  private static quantizedReader(field: QuantizedField): Read {
    const width = field.width
    const steps = field.steps

    return (reader: BrowserBinaryReader): number => {
      const raw =
        width === 1
          ? reader.uint8()
          : width === 2
            ? reader.uint16()
            : reader.uint32()
      if (raw > steps) throw new DecoderError('Number is out of range')

      return field.unpack(raw)
    }
  }

  /**
   * Builds a packed flags reader
   * @param field flags field descriptor
   */
  private static flagsReader(field: FlagsField<string>): Read {
    const width = field.width
    const validMask = field.validMask

    return (reader: BrowserBinaryReader): unknown => {
      const mask =
        width === 1
          ? reader.uint8()
          : width === 2
            ? reader.uint16()
            : reader.uint32()
      if (((mask >>> 0) & ~validMask) !== 0) {
        throw new DecoderError('Flags are invalid')
      }

      return field.unpack(mask)
    }
  }

  /**
   * Builds a date field reader
   * @param field date field descriptor
   */
  private static dateReader(field: DateField): Read {
    const minBig = BigInt(field.minMs)
    const maxBig = BigInt(field.maxMs)

    return (reader: BrowserBinaryReader): Date => {
      const raw = reader.int64()
      if (raw < minBig || raw > maxBig) {
        throw new DecoderError('Date is out of range')
      }

      return new Date(Number(raw))
    }
  }

  /**
   * Builds a choice index reader
   * @param field choice field descriptor
   */
  private static choiceReader(field: ChoiceField<string>): Read {
    const names = field.names
    const wide = field.width === 2

    return (reader: BrowserBinaryReader): string => {
      const name = names[wide ? reader.uint16() : reader.uint8()]
      if (name === undefined) throw new DecoderError('Choice is unknown')

      return name
    }
  }

  /**
   * Builds a length-prefixed list reader
   * @param field list field descriptor
   * @param known shapes compiled so far
   */
  private static listReader(
    field: ListField<unknown>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Read {
    const item = BrowserBinaryShape.reader(field.item, known)
    const prefix = field.prefix
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER
    const least = BrowserBinaryShape.least(field.item, new Set<unknown>(), 1)
    if (least === 0) throw new Error('List items take no bytes')

    const trusting =
      BrowserBinaryShape.least(field.item, new Set<unknown>(), 0) === 0

    return (reader: BrowserBinaryReader): unknown[] => {
      const count = reader.size(prefix)
      if (count < min) throw new DecoderError('List is too short')
      if (count > max || count * least > reader.remaining) {
        throw new DecoderError('List is too long')
      }

      const items = new Array<unknown>(count)
      if (!trusting) {
        for (let index = 0; index < count; index++) items[index] = item(reader)
        return items
      }

      for (let index = 0; index < count; index++) {
        const before = reader.remaining
        items[index] = item(reader)
        if (reader.remaining === before) {
          throw new DecoderError('List item is empty')
        }
      }

      return items
    }
  }

  /**
   * Builds a length-prefixed unique set reader
   * @param field set field descriptor
   * @param known shapes compiled so far
   */
  private static setReader(
    field: SetField<unknown>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Read {
    const item = BrowserBinaryShape.reader(field.item, known)
    const prefix = field.prefix
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER
    const least = BrowserBinaryShape.least(field.item, new Set<unknown>(), 1)
    if (least === 0) throw new Error('Set items take no bytes')

    const trusting =
      BrowserBinaryShape.least(field.item, new Set<unknown>(), 0) === 0

    return (reader: BrowserBinaryReader): Set<unknown> => {
      const count = reader.size(prefix)
      if (count < min) throw new DecoderError('Set is too short')
      if (count > max || count * least > reader.remaining) {
        throw new DecoderError('Set is too long')
      }

      const items = new Set<unknown>()
      for (let index = 0; index < count; index++) {
        const before = reader.remaining
        const each = item(reader)
        if (items.has(each)) throw new DecoderError('Item is repeated')

        items.add(each)
        if (trusting && reader.remaining === before) {
          throw new DecoderError('Set item is empty')
        }
      }

      return items
    }
  }

  /**
   * Builds a length-prefixed map reader
   * @param field map field descriptor
   * @param known shapes compiled so far
   */
  private static mapReader(
    field: MapField<unknown, unknown>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Read {
    const key = BrowserBinaryShape.reader(field.key, known)
    const item = BrowserBinaryShape.reader(field.value, known)
    const prefix = field.prefix
    const min = field.min
    const max = field.max ?? Number.MAX_SAFE_INTEGER
    const least = BrowserBinaryShape.pair(field, 1)
    if (least === 0) throw new Error('Map entries take no bytes')

    const trusting = BrowserBinaryShape.pair(field, 0) === 0

    return (reader: BrowserBinaryReader): Map<unknown, unknown> => {
      const count = reader.size(prefix)
      if (count < min) throw new DecoderError('Map is too short')
      if (count > max || count * least > reader.remaining) {
        throw new DecoderError('Map is too long')
      }

      const entries = new Map<unknown, unknown>()
      for (let index = 0; index < count; index++) {
        const before = reader.remaining
        const each = key(reader)
        if (each === '__proto__') throw new DecoderError('Key is invalid')
        if (entries.has(each)) throw new DecoderError('Key is repeated')

        entries.set(each, item(reader))
        if (trusting && reader.remaining === before) {
          throw new DecoderError('Map entry is empty')
        }
      }

      return entries
    }
  }

  /**
   * Builds a union index and member reader
   * @param field union field descriptor
   * @param known shapes compiled so far
   */
  private static unionReader(
    field: UnionField<unknown>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Read {
    const members = field.members.map((member: FieldType<unknown>): Read =>
      BrowserBinaryShape.reader(member, known),
    )

    return (reader: BrowserBinaryReader): unknown => {
      const member = members[reader.uint8()]
      if (member === undefined) throw new DecoderError('Union is invalid')

      return member(reader)
    }
  }

  /**
   * Builds a discriminated variant reader
   * @param field discriminated field descriptor
   * @param known shapes compiled so far
   */
  private static discriminatedReader(
    field: DiscriminatedField<DiscriminatedVariants>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Read {
    const shapes = field.entries.map(
      (entry: DiscriminatedEntry): BrowserBinaryShape<unknown> =>
        BrowserBinaryShape.of<unknown>(entry.type, known),
    )

    return (reader: BrowserBinaryReader): unknown => {
      const shape = shapes[reader.uint8()]
      if (shape === undefined) throw new DecoderError('Variant is unknown')

      reader.enter()
      try {
        return shape.read(reader)
      } finally {
        reader.leave()
      }
    }
  }

  /**
   * Builds a JSON string field reader
   * @param field JSON field descriptor
   */
  private static jsonReader(field: JsonField): Read {
    const prefix = field.prefix
    const depth = field.depth

    return (reader: BrowserBinaryReader): unknown => {
      const text = reader.string(prefix)
      JsonField.scan(text, depth, 'Value is too deep')

      try {
        return JSON.parse(text)
      } catch (cause) {
        throw new DecoderError('Field is invalid', { cause })
      }
    }
  }

  /**
   * Builds a transform field reader
   * @param field transform field descriptor
   * @param known shapes compiled so far
   */
  private static transformReader(
    field: TransformField<unknown, unknown>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Read {
    const inner = BrowserBinaryShape.reader(field.inner, known)
    const decode = field.decode

    return (reader: BrowserBinaryReader): unknown => {
      const wire = inner(reader)

      let value: unknown
      try {
        value = decode(wire)
      } catch (cause) {
        throw new DecoderError('Field is invalid', { cause })
      }

      if (field.wireFault(value) !== null) {
        throw new DecoderError('Field is invalid')
      }

      return value
    }
  }

  /**
   * Builds a validated field writer
   * @param field field descriptor
   * @param known shapes compiled so far
   */
  private static writer(
    field: FieldType<unknown>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Write {
    if (TransformField.is(field)) {
      const inner = BrowserBinaryShape.plainWriter(field.inner, known)
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        inner(field.toWire(value), writer)
      }
    }

    if (field instanceof OptionalField) {
      const inner = BrowserBinaryShape.writer(field.inner, known)
      const hasRules = field.rules.length > 0
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        writer.boolean(value !== null)
        if (value !== null) inner(value, writer)
      }
    }

    if (FallbackField.is(field)) {
      const inner = BrowserBinaryShape.writer(field.inner, known)
      const hasRules = field.rules.length > 0
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        inner(value, writer)
      }
    }

    if (field instanceof ListField) {
      const item = BrowserBinaryShape.writer(field.item, known)
      const min = field.min
      const max = field.max
      const prefix = field.prefix
      const hasRules = field.rules.length > 0
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        if (!Array.isArray(value)) throw new EncoderError('List is invalid')

        const length = value.length
        if (length < min) throw new EncoderError('List is too short')
        if (max !== null && length > max) {
          throw new EncoderError('List is too long')
        }

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        writer.size(prefix, length)
        for (let index = 0; index < length; index++) {
          item(value[index], writer)
        }
      }
    }

    if (field instanceof SetField) {
      const item = BrowserBinaryShape.writer(field.item, known)
      const min = field.min
      const max = field.max
      const prefix = field.prefix
      const hasRules = field.rules.length > 0
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        if (!(value instanceof Set)) throw new EncoderError('Set is invalid')

        const size = value.size
        if (size < min) throw new EncoderError('Set is too short')
        if (max !== null && size > max) {
          throw new EncoderError('Set is too long')
        }

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        writer.size(prefix, size)
        for (const each of value as ReadonlySet<unknown>) item(each, writer)
      }
    }

    if (TupleField.is(field)) {
      const items = field.items.map((each: FieldType<unknown>): Write =>
        BrowserBinaryShape.writer(each, known),
      )
      const expected = items.length
      const hasRules = field.rules.length > 0
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        if (!Array.isArray(value) || value.length !== expected) {
          throw new EncoderError('Tuple is invalid')
        }

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        for (let index = 0; index < expected; index++) {
          items[index]?.(value[index], writer)
        }
      }
    }

    if (field instanceof MapField) {
      const key = BrowserBinaryShape.writer(field.key, known)
      const item = BrowserBinaryShape.writer(field.value, known)
      const min = field.min
      const max = field.max
      const prefix = field.prefix
      const hasRules = field.rules.length > 0
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        if (!(value instanceof Map)) throw new EncoderError('Map is invalid')

        const size = value.size
        if (size < min) throw new EncoderError('Map is too short')
        if (max !== null && size > max) {
          throw new EncoderError('Map is too long')
        }

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        writer.size(prefix, size)
        for (const [each, entry] of value as ReadonlyMap<unknown, unknown>) {
          if (each === '__proto__') throw new EncoderError('Key is invalid')

          key(each, writer)
          item(entry, writer)
        }
      }
    }

    const write = BrowserBinaryShape.plainWriter(field, known)
    if (field.kind === 'nested') {
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        if (typeof value !== 'object' || value === null) {
          throw new EncoderError('Packet is invalid')
        }

        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)

        write(value, writer)
      }
    }

    if (field.kind === 'union') {
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)

        write(value, writer)
      }
    }

    if (DiscriminatedField.is(field)) {
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        if (field.of(value) === null) {
          throw new EncoderError('Variant is unknown')
        }

        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)

        write(value, writer)
      }
    }

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const reason = field.refusal(value)
      if (reason !== null) throw new EncoderError(reason)

      write(value, writer)
    }
  }

  /**
   * Builds an unchecked field writer
   * @param field field descriptor
   * @param known shapes compiled so far
   */
  private static plainWriter(
    field: FieldType<unknown>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Write {
    if (field instanceof NumberField) {
      return BrowserBinaryShape.numberWriter(field)
    }

    if (field instanceof QuantizedField) {
      return BrowserBinaryShape.quantizedWriter(field)
    }

    if (field instanceof BigIntField) {
      return field.kind === 'int64'
        ? (value: unknown, writer: BrowserBinaryWriter): void => {
            writer.int64(value as bigint)
          }
        : (value: unknown, writer: BrowserBinaryWriter): void => {
            writer.uint64(value as bigint)
          }
    }

    if (field instanceof BooleanField) {
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        writer.boolean(value as boolean)
      }
    }

    if (field instanceof TextField) {
      const prefix = field.prefix
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        writer.string(value as string, prefix)
      }
    }

    if (field instanceof BytesField) {
      if (field.fixed !== null || field.prefix === 0) {
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.bytes(value as Uint8Array)
        }
      }

      const prefix = field.prefix
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        writer.blob(value as Uint8Array, prefix)
      }
    }

    if (field instanceof UuidField) {
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        if (
          typeof value !== 'string' ||
          !UuidField.writeBytes(value, BrowserBinaryShape.uuidBytes, 0)
        ) {
          throw new EncoderError('UUID is invalid')
        }

        writer.bytes(BrowserBinaryShape.uuidBytes)
      }
    }

    if (FlagsField.is(field)) return BrowserBinaryShape.flagsWriter(field)
    if (field instanceof DateField) {
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        writer.int64(BigInt((value as Date).getTime()))
      }
    }

    if (ChoiceField.is(field)) return BrowserBinaryShape.choiceWriter(field)
    if (field instanceof ListField) {
      return BrowserBinaryShape.listWriter(field, known)
    }

    if (field instanceof SetField) {
      return BrowserBinaryShape.setWriter(field, known)
    }

    if (field instanceof OptionalField) {
      const inner = BrowserBinaryShape.plainWriter(field.inner, known)
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        writer.boolean(value !== null)
        if (value !== null) inner(value, writer)
      }
    }

    if (field instanceof NestedField) {
      const shape = BrowserBinaryShape.of<unknown>(field.type, known)
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        if (BrowserBinaryShape.encodeDepth >= BrowserBinaryShape.deepest) {
          throw new EncoderError('Value is too deep')
        }

        BrowserBinaryShape.encodeDepth += 1
        try {
          shape.write(value as object, writer)
        } finally {
          BrowserBinaryShape.encodeDepth -= 1
        }
      }
    }

    if (field instanceof LiteralField) {
      return (): void => {
        return
      }
    }

    if (TupleField.is(field)) {
      const items = field.items.map((item: FieldType<unknown>): Write =>
        BrowserBinaryShape.plainWriter(item, known),
      )
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        const values = value as readonly unknown[]
        for (let index = 0; index < items.length; index++) {
          items[index]?.(values[index], writer)
        }
      }
    }

    if (field instanceof MapField) {
      return BrowserBinaryShape.mapWriter(field, known)
    }

    if (field instanceof UnionField) {
      return BrowserBinaryShape.unionWriter(field, known)
    }

    if (DiscriminatedField.is(field)) {
      return BrowserBinaryShape.discriminatedWriter(field, known)
    }

    if (field instanceof JsonField) {
      const prefix = field.prefix
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        writer.string(JSON.stringify(value), prefix)
      }
    }

    if (FallbackField.is(field)) {
      return BrowserBinaryShape.plainWriter(field.inner, known)
    }

    if (TransformField.is(field)) {
      const inner = BrowserBinaryShape.plainWriter(field.inner, known)
      const encode = field.encode
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        inner(encode(value), writer)
      }
    }

    if (field instanceof CustomField && field.options.write !== undefined) {
      return field.options.write as unknown as Write
    }

    throw new Error('Field has no binary form')
  }

  /**
   * Builds a numeric field writer
   * @param field number field descriptor
   */
  private static numberWriter(field: NumberField): Write {
    switch (field.kind) {
      case 'int8':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.int8(value as number)
        }
      case 'uint8':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.uint8(value as number)
        }
      case 'int16':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.int16(value as number)
        }
      case 'uint16':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.uint16(value as number)
        }
      case 'int32':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.int32(value as number)
        }
      case 'uint32':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.uint32(value as number)
        }
      case 'float32':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.float32(value as number)
        }
      case 'float64':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.float64(value as number)
        }
      case 'varint':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.varInt(value as number)
        }
      case 'varuint':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.varUint(value as number)
        }
    }
  }

  /**
   * Builds a quantised float writer
   * @param field quantised field descriptor
   */
  private static quantizedWriter(field: QuantizedField): Write {
    const width = field.width

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const raw = field.pack(value as number)
      if (width === 1) writer.uint8(raw)
      else if (width === 2) writer.uint16(raw)
      else writer.uint32(raw)
    }
  }

  /**
   * Builds a packed flags writer
   * @param field flags field descriptor
   */
  private static flagsWriter(field: FlagsField<string>): Write {
    const width = field.width

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const mask = field.pack(value)
      if (mask < 0) throw new EncoderError('Flags are invalid')

      if (width === 1) writer.uint8(mask)
      else if (width === 2) writer.uint16(mask)
      else writer.uint32(mask)
    }
  }

  /**
   * Builds a choice index writer
   * @param field choice field descriptor
   */
  private static choiceWriter(field: ChoiceField<string>): Write {
    const wide = field.width === 2

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const index = field.indexOf(value as string)
      if (wide) writer.uint16(index)
      else writer.uint8(index)
    }
  }

  /**
   * Builds a list writer
   * @param field list field descriptor
   * @param known shapes compiled so far
   */
  private static listWriter(
    field: ListField<unknown>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Write {
    const item = BrowserBinaryShape.plainWriter(field.item, known)
    const prefix = field.prefix

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const items = value as readonly unknown[]

      writer.size(prefix, items.length)
      for (const each of items) item(each, writer)
    }
  }

  /**
   * Builds a set writer
   * @param field set field descriptor
   * @param known shapes compiled so far
   */
  private static setWriter(
    field: SetField<unknown>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Write {
    const item = BrowserBinaryShape.plainWriter(field.item, known)
    const prefix = field.prefix

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const items = value as ReadonlySet<unknown>

      writer.size(prefix, items.size)
      for (const each of items) item(each, writer)
    }
  }

  /**
   * Builds a map writer
   * @param field map field descriptor
   * @param known shapes compiled so far
   */
  private static mapWriter(
    field: MapField<unknown, unknown>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Write {
    const key = BrowserBinaryShape.plainWriter(field.key, known)
    const item = BrowserBinaryShape.plainWriter(field.value, known)
    const prefix = field.prefix

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const entries = value as ReadonlyMap<unknown, unknown>

      writer.size(prefix, entries.size)
      for (const [each, entry] of entries) {
        key(each, writer)
        item(entry, writer)
      }
    }
  }

  /**
   * Builds a union index and member writer
   * @param field union field descriptor
   * @param known shapes compiled so far
   */
  private static unionWriter(
    field: UnionField<unknown>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Write {
    const members = field.members.map((member: FieldType<unknown>): Write =>
      BrowserBinaryShape.plainWriter(member, known),
    )

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const index = field.pick(value)
      const member = members[index]
      if (member === undefined) {
        throw new EncoderError('Value matches no member')
      }

      writer.uint8(index)
      member(value, writer)
    }
  }

  /**
   * Builds a discriminated variant writer
   * @param field discriminated field descriptor
   * @param known shapes compiled so far
   */
  private static discriminatedWriter(
    field: DiscriminatedField<DiscriminatedVariants>,
    known: Map<unknown, BrowserBinaryShape<unknown>>,
  ): Write {
    const shapes = field.entries.map(
      (entry: DiscriminatedEntry): BrowserBinaryShape<unknown> =>
        BrowserBinaryShape.of<unknown>(entry.type, known),
    )

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const entry = field.of(value)
      if (entry === null) throw new EncoderError('Variant is unknown')

      const shape = shapes[entry.index]
      if (shape === undefined) throw new EncoderError('Variant is unknown')
      if (BrowserBinaryShape.encodeDepth >= BrowserBinaryShape.deepest) {
        throw new EncoderError('Value is too deep')
      }

      writer.uint8(entry.index)
      BrowserBinaryShape.encodeDepth += 1
      try {
        shape.write(value as object, writer)
      } finally {
        BrowserBinaryShape.encodeDepth -= 1
      }
    }
  }
}
