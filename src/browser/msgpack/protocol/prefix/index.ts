import { DecoderError } from '@netifyjs/netify/errors'

import type { BrowserEndian } from '../../../terms/endian/index.ts'

/**
 * Length-prefixed inner RPC framing for MessagePack envelopes
 * @class
 */
export class LengthPrefix {
  /**
   * Width of the length prefix in bytes
   */
  private readonly width: 1 | 2 | 4

  /**
   * Whether the length prefix is little endian
   */
  private readonly little: boolean

  /**
   * Largest body length allowed
   */
  private readonly maxFrameLength: number

  /**
   * @param width length prefix width in bytes
   * @param endian length prefix byte order
   * @param maxFrameLength maximum payload length
   */
  public constructor(
    width: 1 | 2 | 4,
    endian: BrowserEndian,
    maxFrameLength: number,
  ) {
    this.width = width
    this.little = endian === 'little'
    this.maxFrameLength = maxFrameLength
  }

  /**
   * Wraps an encoded payload with its stream length prefix
   * @param body encoded MessagePack payload
   */
  public frame(body: Uint8Array): Uint8Array {
    const framed = new Uint8Array(this.width + body.length)
    this.put(framed, body.length)
    framed.set(body, this.width)
    return framed
  }

  /**
   * Validates and slices the payload from a length-prefixed envelope
   * @param bytes raw inner envelope bytes
   */
  public unframe(bytes: Uint8Array): Uint8Array {
    if (bytes.length < this.width) throw new DecoderError('Packet is too short')

    const size = this.read(bytes)
    if (size === 0) throw new DecoderError('Frame is too short')
    if (size > this.maxFrameLength) throw new DecoderError('Frame is too large')
    if (bytes.length !== this.width + size) {
      throw new DecoderError('Packet is invalid')
    }

    return bytes.subarray(this.width)
  }

  /**
   * Writes the stream length prefix into an inner RPC buffer
   * @param target destination byte array
   * @param value payload byte length
   */
  private put(target: Uint8Array, value: number): void {
    const size = this.width
    if (size === 1) {
      target[0] = value
      return
    }

    if (size === 2) {
      if (this.little) {
        target[0] = value
        target[1] = value >>> 8
      } else {
        target[0] = value >>> 8
        target[1] = value
      }

      return
    }

    if (this.little) {
      target[0] = value
      target[1] = value >>> 8
      target[2] = value >>> 16
      target[3] = value >>> 24
    } else {
      target[0] = value >>> 24
      target[1] = value >>> 16
      target[2] = value >>> 8
      target[3] = value
    }
  }

  /**
   * Reads the stream length prefix from an inner RPC buffer
   * @param bytes source byte array
   */
  private read(bytes: Uint8Array): number {
    const size = this.width
    if (size === 1) return bytes[0] ?? 0
    if (size === 2) {
      const first = bytes[0] ?? 0
      const second = bytes[1] ?? 0
      return this.little ? first | (second << 8) : (first << 8) | second
    }

    const first = bytes[0] ?? 0
    const second = bytes[1] ?? 0
    const third = bytes[2] ?? 0
    const fourth = bytes[3] ?? 0
    return this.little
      ? (first | (second << 8) | (third << 16) | (fourth << 24)) >>> 0
      : ((first << 24) | (second << 16) | (third << 8) | fourth) >>> 0
  }
}
