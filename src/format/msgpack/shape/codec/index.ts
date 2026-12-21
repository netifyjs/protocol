import type { SchemaEntry, SchemaType } from '../../../../schema/index.ts'
import { Stash } from '../../../stash/index.ts'
import type { TreeFields } from '../../../tree/index.ts'
import { BoundCompiler } from '../bound/index.ts'
import { ShapeBytes } from '../bytes/index.ts'
import { DecodeCompiler } from '../decoder/index.ts'
import { EncodeCompiler } from '../encoder/index.ts'

/**
 * Most bytes a packet's MessagePack body takes, or -1
 */
type Bound = (packet: object) => number

/**
 * Writes a packet's MessagePack body into a target array and says how many bytes it took
 */
type Encode = (packet: object, target: Uint8Array, offset: number) => number

/**
 * Reads a packet straight off MessagePack map entries, or null
 */
type Decode<P> = (
  bytes: Uint8Array,
  start: number,
  end: number,
  count: number,
) => P | null

/**
 * Compiled direct MessagePack codec for supported schemas
 * @class
 */
export class MessagePackShape<P = object> {
  /**
   * Total entries in the wire map, packet tag included
   */
  public readonly entries: number

  /**
   * Fewest map entries it reads
   */
  public readonly fewest: number

  /**
   * Constant upper bound in bytes for fixed-size schemas, or -1
   */
  public readonly fixedBound: number

  /**
   * Computes an upper bound on the encoded body size, or null
   */
  private readonly measurer: Bound | null

  /**
   * Writes the packet body straight into a target array
   */
  private readonly encoder: Encode

  /**
   * Reads the remaining map fields straight into a packet, or null
   */
  private readonly decoder: Decode<P>

  /**
   * @param entries total entries in the wire map
   * @param fewest entries left once every optional is gone
   * @param fixedBound constant upper bound in bytes, or -1
   * @param measurer computes an upper bound on the body size, or null
   * @param encoder writes the body straight into a target array
   * @param decoder direct byte decoder
   */
  private constructor(
    entries: number,
    fewest: number,
    fixedBound: number,
    measurer: Bound | null,
    encoder: Encode,
    decoder: Decode<P>,
  ) {
    this.entries = entries
    this.fewest = fewest
    this.fixedBound = fixedBound
    this.measurer = measurer
    this.encoder = encoder
    this.decoder = decoder
  }

  /**
   * Compiles a direct MessagePack shape for supported schemas, or null
   * @param tag property naming the packet's type
   * @param name the packet's wire name
   * @param type the packet class
   */
  public static of<P>(
    tag: string,
    name: string,
    type: SchemaType<P>,
    treeFields: TreeFields,
  ): MessagePackShape<P> | null {
    const schema = type.schema
    const fields = schema.entries
    const total = 1 + fields.length
    if (total > 0xffff) return null

    const tagBytes = ShapeBytes.encodeKey(tag)
    const nameBytes = ShapeBytes.encodeKey(name)
    if (tagBytes === null || nameBytes === null) return null

    const keyBytes = fields.map((entry: SchemaEntry): Uint8Array =>
      ShapeBytes.encodeName(entry.name),
    )

    const mapHeader =
      total <= 15
        ? Uint8Array.of(0x80 | total)
        : Uint8Array.of(0xde, total >>> 8, total & 0xff)
    const headParts: Uint8Array[] = [mapHeader, tagBytes, nameBytes]
    const firstKey = keyBytes[0]
    if (firstKey !== undefined) headParts.push(firstKey)

    const head = ShapeBytes.join(headParts)
    const stash = new Stash()
    const measured = BoundCompiler.compile<P>(
      head,
      keyBytes,
      type,
      treeFields,
      stash,
    )

    const fixedBound = typeof measured === 'number' ? measured : -1
    const measurer = typeof measured === 'number' ? null : measured
    const encoder = EncodeCompiler.compile<P>(
      head,
      keyBytes,
      type,
      treeFields,
      stash,
    )

    const decoder = DecodeCompiler.compile<P>(keyBytes, type, treeFields)
    return new MessagePackShape<P>(
      total,
      total - DecodeCompiler.gaps(schema),
      fixedBound,
      measurer,
      encoder,
      decoder,
    )
  }

  /**
   * Encodes a short string as a MessagePack fixstr, or null
   * @param text any key or packet name
   */
  public static encodeKey(text: string): Uint8Array | null {
    return ShapeBytes.encodeKey(text)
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
    return ShapeBytes.writeString(target, at, value)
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
    return ShapeBytes.writeBytes(target, at, value)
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
    return ShapeBytes.copySlice(bytes, start, size)
  }

  /**
   * Most bytes a packet's MessagePack body can take, or -1
   * @param packet what's being sent
   */
  public bound(packet: object): number {
    return this.measurer === null ? this.fixedBound : this.measurer(packet)
  }

  /**
   * Writes the packet's MessagePack body straight into a target array
   * @param packet what's being sent
   * @param target where it goes
   * @param offset first byte
   */
  public write(packet: object, target: Uint8Array, offset: number): number {
    return this.encoder(packet, target, offset)
  }

  /**
   * Reads a packet straight off remaining map entries, or null
   * @param bytes backing buffer
   * @param start first byte after the packet name
   * @param end index just past the packet
   * @param count entries its map header gives
   */
  public read(
    bytes: Uint8Array,
    start: number,
    end: number,
    count: number = this.entries,
  ): P | null {
    return this.decoder(bytes, start, end, count)
  }
}
