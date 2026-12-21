import { EncoderError } from '@netifyjs/netify'

import { ShapeBytes } from '../../shape/bytes/index.ts'
import { MessagePackWriter } from '../../writer/index.ts'
import type { MessagePackEntry } from '../header/index.ts'
import type { MessagePackFraming } from '../framing/index.ts'

/**
 * Outbound MessagePack packet encoder and direct-write stager
 * @class
 */
export class MessagePackEncoder {
  /**
   * Key naming each packet's type
   */
  private readonly key: string

  /**
   * Stream framing and scratch buffer manager
   */
  private readonly framing: MessagePackFraming

  /**
   * Writes every fallback packet
   */
  private readonly writer: MessagePackWriter

  /**
   * What the last measure encoded on the fallback path, a view into the writer
   */
  private staged: Uint8Array

  /**
   * Entry found by the last direct measure, or null
   */
  private measuredEntry: MessagePackEntry | null

  /**
   * Whether the last measure used the direct path
   */
  private measuredFast: boolean

  /**
   * @param key key naming each packet's type
   * @param framing stream framing and scratch manager
   */
  public constructor(key: string, framing: MessagePackFraming) {
    this.key = key
    this.framing = framing
    this.writer = new MessagePackWriter(framing.maxFrameLength)
    this.staged = new Uint8Array(0)
    this.measuredEntry = null
    this.measuredFast = false
  }

  /**
   * Encodes a packet with its stream length prefix
   * @param entry the packet's registration
   * @param packet what's being sent
   */
  public encode(entry: MessagePackEntry, packet: object): Uint8Array {
    const fast = entry.fast
    if (fast !== null) {
      const bound = fast.fixedBound >= 0 ? fast.fixedBound : fast.bound(packet)
      if (bound >= 0 && bound <= 3 * this.framing.maxFrameLength + 64) {
        const lengthSize = this.framing.lengthSize
        const scratch = this.framing.ensureScratch(lengthSize + bound)
        const size = fast.write(packet, scratch, lengthSize)
        if (size > this.framing.maxFrameLength) {
          throw new EncoderError('Packet is too large')
        }

        this.framing.putLength(scratch, 0, size)
        return ShapeBytes.copySlice(scratch, 0, lengthSize + size)
      }
    }

    this.fillEntry(entry, packet)
    const body = this.staged
    const bytes = new Uint8Array(this.framing.lengthSize + body.length)
    this.framing.putLength(bytes, 0, body.length)
    bytes.set(body, this.framing.lengthSize)
    return bytes
  }

  /**
   * Encodes a packet's MessagePack body without its stream length prefix
   * @param entry the packet's registration
   * @param packet what's being sent
   */
  public message(entry: MessagePackEntry, packet: object): Uint8Array {
    const fast = entry.fast
    if (fast !== null) {
      const bound = fast.fixedBound >= 0 ? fast.fixedBound : fast.bound(packet)
      if (bound >= 0 && bound <= 3 * this.framing.maxFrameLength + 64) {
        const scratch = this.framing.ensureScratch(bound)
        const size = fast.write(packet, scratch, 0)
        if (size > this.framing.maxFrameLength) {
          throw new EncoderError('Packet is too large')
        }

        return ShapeBytes.copySlice(scratch, 0, size)
      }
    }

    this.fillEntry(entry, packet)
    return this.staged.slice()
  }

  /**
   * Stages a packet and returns its byte bound with length prefix
   * @param entry the packet's registration
   * @param packet what's being sent
   */
  public measure(entry: MessagePackEntry, packet: object): number {
    if (entry.fast !== null) {
      const bound =
        entry.fast.fixedBound >= 0
          ? entry.fast.fixedBound
          : entry.fast.bound(packet)
      if (bound >= 0 && bound <= 3 * this.framing.maxFrameLength + 64) {
        this.measuredEntry = entry
        this.measuredFast = true
        return this.framing.lengthSize + bound
      }
    }

    this.measuredEntry = null
    this.measuredFast = false
    this.fillEntry(entry, packet)
    return this.framing.lengthSize + this.staged.length
  }

  /**
   * Copies the packet measure just prepared into room made for it
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public write(packet: unknown, target: Uint8Array, offset: number): number {
    const lengthSize = this.framing.lengthSize
    if (this.measuredFast && this.measuredEntry !== null) {
      const fast = this.measuredEntry.fast
      this.measuredEntry = null
      this.measuredFast = false
      if (fast === null) return -1

      const size = fast.write(packet as object, target, offset + lengthSize)
      if (size > this.framing.maxFrameLength) {
        throw new EncoderError('Packet is too large')
      }

      this.framing.putLength(target, offset, size)
      return lengthSize + size
    }

    const body = this.staged
    const size = body.length
    this.framing.putLength(target, offset, size)
    target.set(body, offset + lengthSize)
    return lengthSize + size
  }

  /**
   * Encodes a packet into the encoder's own bytes
   * @param entry the packet's registration
   * @param packet what's being sent
   */
  private fillEntry(entry: MessagePackEntry, packet: object): void {
    const target: Record<string, unknown> = { [this.key]: entry.name }
    entry.shape.write(packet, target)

    const body = this.writer.write(target)
    if (body.length > this.framing.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    this.staged = body
  }
}
