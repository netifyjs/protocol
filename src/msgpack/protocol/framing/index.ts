import type { ByteBuf, DecoderOptions, Endian } from '@netifyjs/netify'

import type { UnknownFields } from '../../../tree/index.ts'

/**
 * Stream length prefixing, scratch sizing and framing checks for MessagePack
 * @class
 */
export class MessagePackFraming {
  /**
   * Largest packet anyone gets by default
   */
  public static readonly defaultMaxFrameLength: number = 64 * 1024

  /**
   * Largest reusable scratch buffer kept on the protocol
   */
  private static readonly maxScratch: number = 64 * 1024

  /**
   * Most bytes a packet takes
   */
  public readonly maxFrameLength: number

  /**
   * Bytes in each packet's length on a stream
   */
  public readonly lengthSize: 1 | 2 | 4

  /**
   * Whether the length is little endian
   */
  private readonly little: boolean

  /**
   * Reusable buffer for standalone direct encodes
   */
  private scratch: Uint8Array

  /**
   * Tiny buffer for reading a length prefix split across two chunks
   */
  private readonly splitScratch: Uint8Array

  /**
   * @param lengthSize bytes in each packet's length prefix
   * @param endian byte order of the length prefix
   * @param maxFrameLength most bytes a packet takes
   */
  public constructor(
    lengthSize: 1 | 2 | 4,
    endian: Endian,
    maxFrameLength: number,
  ) {
    this.lengthSize = lengthSize
    this.little = endian === 'little'
    this.maxFrameLength = maxFrameLength
    this.scratch = new Uint8Array(Math.min(maxFrameLength + lengthSize, 2048))
    this.splitScratch = new Uint8Array(4)
  }

  /**
   * Why a layout can't be used, or null
   * @param length bytes in each packet's length
   * @param maxFrameLength the packet limit it would get
   * @param largest the biggest length its length field holds
   * @param key key naming each packet's type
   * @param unknownFields policy for undeclared fields
   */
  public static refusal(
    length: number,
    maxFrameLength: number,
    largest: number,
    key: string,
    unknownFields: UnknownFields,
  ): string | null {
    if (![1, 2, 4].includes(length)) return 'Length size is invalid'
    if (
      !Number.isInteger(maxFrameLength) ||
      maxFrameLength < 1 ||
      maxFrameLength > largest
    ) {
      return 'Frame length is invalid'
    }

    if (
      key.length === 0 ||
      key === '__proto__' ||
      key === 'constructor' ||
      key === 'prototype'
    ) {
      return 'Key is invalid'
    }

    if (!['reject', 'strip'].includes(unknownFields)) {
      return 'Unknown fields policy is invalid'
    }

    return null
  }

  /**
   * Total byte size of the next frame across prefix and incoming, or -1
   * @param prefix leftover bytes from earlier reads
   * @param incoming newly arrived bytes
   */
  public frameLength(prefix: ByteBuf, incoming: ByteBuf): number {
    const prefixLength = prefix.readableBytes
    const total = prefixLength + incoming.readableBytes
    const lengthSize = this.lengthSize
    if (total < lengthSize) return -1

    let size: number
    if (prefixLength >= lengthSize) {
      size = this.readLength(
        prefix.array,
        prefix.arrayOffset + prefix.readerIndex,
      )
    } else {
      const scratch = this.splitScratch
      const prefixBytes = prefix.array
      const prefixStart = prefix.arrayOffset + prefix.readerIndex
      const incomingBytes = incoming.array
      const incomingStart = incoming.arrayOffset + incoming.readerIndex
      for (let index = 0; index < lengthSize; index++) {
        scratch[index] =
          index < prefixLength
            ? (prefixBytes[prefixStart + index] ?? 0)
            : (incomingBytes[incomingStart + (index - prefixLength)] ?? 0)
      }

      size = this.readLength(scratch, 0)
    }

    if (size === 0 || size > this.maxFrameLength) return -1

    const frameLength = lengthSize + size
    return total < frameLength ? -1 : frameLength
  }

  /**
   * Reads the frame length prefix at an offset
   * @param bytes source array
   * @param offset first byte of the length
   */
  public readLength(bytes: Uint8Array, offset: number): number {
    const lengthSize = this.lengthSize
    if (lengthSize === 1) return bytes[offset] ?? 0
    if (lengthSize === 2) {
      const first = bytes[offset] ?? 0
      const second = bytes[offset + 1] ?? 0
      return this.little ? first | (second << 8) : (first << 8) | second
    }

    const first = bytes[offset] ?? 0
    const second = bytes[offset + 1] ?? 0
    const third = bytes[offset + 2] ?? 0
    const fourth = bytes[offset + 3] ?? 0
    return this.little
      ? (first | (second << 8) | (third << 16) | (fourth << 24)) >>> 0
      : ((first << 24) | (second << 16) | (third << 8) | fourth) >>> 0
  }

  /**
   * Writes the frame length prefix at an offset
   * @param target destination array
   * @param offset first byte of the length
   * @param size body length in bytes
   */
  public putLength(target: Uint8Array, offset: number, size: number): void {
    const lengthSize = this.lengthSize
    if (lengthSize === 1) {
      target[offset] = size
      return
    }

    if (lengthSize === 2) {
      if (this.little) {
        target[offset] = size
        target[offset + 1] = size >>> 8
      } else {
        target[offset] = size >>> 8
        target[offset + 1] = size
      }

      return
    }

    if (this.little) {
      target[offset] = size
      target[offset + 1] = size >>> 8
      target[offset + 2] = size >>> 16
      target[offset + 3] = size >>> 24
      return
    }

    target[offset] = size >>> 24
    target[offset + 1] = size >>> 16
    target[offset + 2] = size >>> 8
    target[offset + 3] = size
  }

  /**
   * Reusable scratch buffer large enough for a direct encode, capped for retention
   * @param size bytes needed
   */
  public ensureScratch(size: number): Uint8Array {
    if (size <= this.scratch.length) return this.scratch
    if (size > MessagePackFraming.maxScratch) return new Uint8Array(size)

    this.scratch = new Uint8Array(
      Math.min(
        MessagePackFraming.maxScratch,
        Math.max(size, this.scratch.length * 2),
      ),
    )
    return this.scratch
  }

  /**
   * Buffering limits for each codec
   */
  public decoderOptions(): DecoderOptions {
    return {
      maxCumulation: Math.max(
        1024 * 1024,
        2 * (this.lengthSize + this.maxFrameLength),
      ),
    }
  }
}
