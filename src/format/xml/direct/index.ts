import {
  ByteBuf,
  EncoderError,
  Runtime,
  type RuntimeBytes,
} from '@netifyjs/netify'

import type { InvalidOptions } from '../../../protocol/invalid/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import type { TreeShape } from '../../tree/index.ts'
import type { XmlShape } from '../shape/index.ts'
import type { XmlByteReader } from '../reader/decoder/index.ts'
import type { XmlFastBytes } from '../writer/fast/index.ts'
import type { XmlFormatter } from '../element/formatter/index.ts'
import type { XmlParser } from '../element/parser/index.ts'

/**
 * One packet the XML protocol knows
 */
export type XmlEntry = {
  /**
   * Its element name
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
   * Opening root tag bytes
   */
  readonly openBytes: Uint8Array

  /**
   * Its elements as plain values
   */
  readonly xml: XmlShape

  /**
   * Its schema as plain value steps
   */
  readonly shape: TreeShape<object>

  /**
   * Direct byte reader for canonical XML, or null
   */
  readonly fastRead: XmlByteReader | null

  /**
   * Direct byte bound and writer for plain XML, or null
   */
  readonly fastBytes: XmlFastBytes | null

  /**
   * Direct XML parser, or null
   */
  readonly read: XmlParser | null

  /**
   * Direct XML formatter, or null
   */
  readonly write: XmlFormatter | null
}

/**
 * Direct byte-buffer encoding and reusable scratch storage for XML frames
 * @class
 */
export class XmlDirect {
  /**
   * Cached runtime byte helpers
   */
  private static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Largest reusable scratch buffer kept on the protocol
   */
  private static readonly maxScratch: number = 64 * 1024

  /**
   * Largest small copy made with new Uint8Array and copyBytes
   */
  private static readonly smallCopy: number = 192

  /**
   * Most bytes a packet takes before its delimiter
   */
  private readonly maxFrameLength: number

  /**
   * Entry found by the last direct measure, or null
   */
  private measuredEntry: XmlEntry | null

  /**
   * Reusable scratch buffer for direct encode calls
   */
  private scratch: Uint8Array

  /**
   * Packet whose last direct write declined, or null
   */
  private bypassFor: unknown

  /**
   * @param maxFrameLength maximum bytes allowed before the frame delimiter
   */
  public constructor(maxFrameLength: number) {
    this.maxFrameLength = maxFrameLength
    this.measuredEntry = null
    this.scratch = new Uint8Array(512)
    this.bypassFor = null
  }

  /**
   * Encodes a packet with its delimiter straight into bytes, or null
   * @param packet what's being sent
   * @param entry registered packet metadata, or null
   */
  public encode(packet: unknown, entry: XmlEntry | null): Uint8Array | null {
    const bypassed = this.bypassFor === packet
    this.bypassFor = null
    if (bypassed) return null

    const fast = entry?.fastBytes ?? null
    if (fast === null) return null

    const room =
      fast.fixedBound >= 0 ? fast.fixedBound : fast.bound(packet as object)
    if (room < 0 || room > 3 * this.maxFrameLength + 64) return null

    const scratch = this.ensureScratch(room)
    const written = fast.write(packet as object, scratch, 0)
    if (written < 0) return null

    if (written - 1 > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    if (written > XmlDirect.smallCopy) return scratch.slice(0, written)

    const copy = new Uint8Array(written)
    ByteBuf.copyBytes(scratch, 0, copy, 0, written)
    return copy
  }

  /**
   * Encodes a packet without its delimiter straight into bytes, or null
   * @param packet what's being sent
   * @param entry registered packet metadata, or null
   */
  public encodeBody(
    packet: unknown,
    entry: XmlEntry | null,
  ): Uint8Array | null {
    const fast = entry?.fastBytes ?? null
    if (fast === null) return null

    const room =
      fast.fixedBound >= 0 ? fast.fixedBound : fast.bound(packet as object)
    if (room < 0 || room > 3 * this.maxFrameLength + 64) return null

    const scratch = this.ensureScratch(room)
    const written = fast.write(packet as object, scratch, 0)
    if (written <= 0) return null

    const size = written - 1
    if (size > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    if (size > XmlDirect.smallCopy) return scratch.slice(0, size)

    const copy = new Uint8Array(size)
    ByteBuf.copyBytes(scratch, 0, copy, 0, size)
    return copy
  }

  /**
   * Formats a packet straight through its compiled byte writer, or null
   * @param packet what's being sent
   * @param entry registered packet metadata
   */
  public format(packet: unknown, entry: XmlEntry): string | null {
    const fast = entry.fastBytes
    if (fast === null) return null

    const room =
      fast.fixedBound >= 0 ? fast.fixedBound : fast.bound(packet as object)
    if (room < 0 || room > 3 * this.maxFrameLength + 64) return null

    const scratch = this.ensureScratch(room)
    const written = fast.write(packet as object, scratch, 0)
    if (written <= 0) return null

    return XmlDirect.runtimeBytes.utf8Slice(scratch, 0, written - 1)
  }

  /**
   * Upper bound on bytes a direct write needs, or -1
   * @param packet what's being sent
   * @param entry registered packet metadata, or null
   */
  public measure(packet: unknown, entry: XmlEntry | null): number {
    const bypassed = this.bypassFor === packet
    this.bypassFor = null
    if (!bypassed) {
      const fast = entry?.fastBytes ?? null
      if (fast !== null) {
        const room =
          fast.fixedBound >= 0 ? fast.fixedBound : fast.bound(packet as object)
        if (room >= 0 && room <= 3 * this.maxFrameLength + 64) {
          this.measuredEntry = entry
          return room
        }
      }
    }

    this.measuredEntry = null
    return -1
  }

  /**
   * Writes a measured packet straight into a target array, -1 on decline, or null
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public write(
    packet: unknown,
    target: Uint8Array,
    offset: number,
  ): number | null {
    const entry = this.measuredEntry
    this.measuredEntry = null
    const fast = entry?.fastBytes ?? null
    if (fast === null) return null

    const written = fast.write(packet as object, target, offset)
    if (written < 0) {
      this.bypassFor = packet
      return -1
    }

    if (written - 1 > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    return written
  }

  /**
   * Scratch buffer large enough for a direct encode, capped for retention
   * @param size bytes needed
   */
  private ensureScratch(size: number): Uint8Array {
    if (size <= this.scratch.length) return this.scratch
    if (size > XmlDirect.maxScratch) return new Uint8Array(size)

    this.scratch = new Uint8Array(
      Math.min(XmlDirect.maxScratch, Math.max(size, this.scratch.length * 2)),
    )
    return this.scratch
  }
}
