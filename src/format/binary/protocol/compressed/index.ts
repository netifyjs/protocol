import { type ByteBuf, DecoderError, EncoderError } from '@netifyjs/netify'

import { Kept } from '../../../../control/kept/index.ts'
import type { InvalidOptions } from '../../../../protocol/invalid/index.ts'
import { BinaryShape } from '../../shape/index.ts'
import type { PacketWriter } from '../../writer/index.ts'
import type { CompressionConfig } from '../config/index.ts'
import type { BinaryEntry } from '../wire/index.ts'
import { WireIntegers } from '../integers/index.ts'
import { BinaryZstd } from '../zstd/index.ts'

/**
 * Framed binary encoding and decoding with a leading compression flag
 * @class
 */
export class BinaryCompressedCodec {
  /**
   * Resolved compression settings
   */
  public readonly config: CompressionConfig

  /**
   * Bytes in each frame's length
   */
  private readonly lengthSize: 1 | 2 | 4

  /**
   * Bytes in each frame's opcode
   */
  private readonly opcodeSize: 1 | 2

  /**
   * Most bytes a frame holds after its length
   */
  private readonly maxFrameLength: number

  /**
   * Whether the length and opcode are little endian
   */
  private readonly little: boolean

  /**
   * Packets by opcode
   */
  private readonly opcodes: readonly (BinaryEntry | null)[]

  /**
   * Shared packet writer
   */
  private readonly writer: PacketWriter

  /**
   * Hears which packet a failure happened in
   */
  private readonly onInvalid: (error: unknown, invalid: InvalidOptions) => void

  /**
   * @param config resolved compression settings
   * @param lengthSize bytes in each frame's length
   * @param opcodeSize bytes in each frame's opcode
   * @param maxFrameLength most bytes a frame holds after its length
   * @param little whether wire integers are little endian
   * @param opcodes inbound packet table by opcode
   * @param writer shared packet writer
   * @param onInvalid hears which packet a failure happened in
   */
  public constructor(
    config: CompressionConfig,
    lengthSize: 1 | 2 | 4,
    opcodeSize: 1 | 2,
    maxFrameLength: number,
    little: boolean,
    opcodes: readonly (BinaryEntry | null)[],
    writer: PacketWriter,
    onInvalid: (error: unknown, invalid: InvalidOptions) => void,
  ) {
    this.config = config
    this.lengthSize = lengthSize
    this.opcodeSize = opcodeSize
    this.maxFrameLength = maxFrameLength
    this.little = little
    this.opcodes = opcodes
    this.writer = writer
    this.onInvalid = onInvalid
  }

  /**
   * Encodes a packet with a leading compression flag and optional Zstd compression
   * @param entry packet registration
   * @param packet instance being sent
   */
  public encode(entry: BinaryEntry, packet: object): Uint8Array {
    const writer = this.writer
    const lengthSize = this.lengthSize
    const prefixSize = lengthSize + 1
    const config = this.config

    writer.start(prefixSize + this.opcodeSize)
    entry.shape.write(packet, writer)
    writer.put(prefixSize, this.opcodeSize, entry.opcode)

    const rawLength = writer.length - prefixSize
    if (rawLength > config.maxDecompressedBytes) {
      throw new EncoderError('Packet is too large')
    }

    if (rawLength >= config.threshold) {
      const compressed = BinaryZstd.compress(
        writer.slice(prefixSize),
        config,
        this.maxFrameLength,
        lengthSize,
        this.little,
      )
      if (compressed !== null) return compressed
    }

    const frameSize = 1 + rawLength
    if (frameSize > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    writer.put(0, lengthSize, frameSize)
    writer.put(lengthSize, 1, 0)
    return writer.copy()
  }

  /**
   * Encodes a packet as an uncompressed frame in compressed mode
   * @param entry packet registration
   * @param packet instance being sent
   */
  public encodePlain(entry: BinaryEntry, packet: object): Uint8Array {
    const writer = this.writer
    const lengthSize = this.lengthSize
    const prefixSize = lengthSize + 1

    writer.start(prefixSize + this.opcodeSize)
    entry.shape.write(packet, writer)
    writer.put(prefixSize, this.opcodeSize, entry.opcode)

    const rawLength = writer.length - prefixSize
    if (rawLength > this.config.maxDecompressedBytes) {
      throw new EncoderError('Packet is too large')
    }

    const frameSize = 1 + rawLength
    if (frameSize > this.maxFrameLength) {
      throw new EncoderError('Packet is too large')
    }

    writer.put(0, lengthSize, frameSize)
    writer.put(lengthSize, 1, 0)
    return writer.copy()
  }

  /**
   * Whether a body is big enough to compress
   * @param body bytes behind the length, flag included
   */
  public squeezes(body: number): boolean {
    return body - 1 >= this.config.threshold
  }

  /**
   * Compresses a frame if that makes it smaller
   * @param frame starts with a whole plain frame
   * @param size bytes the frame takes
   */
  public pack(frame: Uint8Array, size: number): Uint8Array {
    const start = this.lengthSize + 1
    const compressed =
      size - start < this.config.threshold
        ? null
        : BinaryZstd.compress(
            frame.subarray(start, size),
            this.config,
            this.maxFrameLength,
            this.lengthSize,
            this.little,
          )

    return compressed ?? BinaryShape.copySlice(frame, 0, size)
  }

  /**
   * Decodes one framed packet carrying a leading compression flag
   * @param input bytes so far
   * @param allowCompressed whether compressed payloads are accepted
   */
  public decode(input: ByteBuf, allowCompressed: boolean): object | null {
    const available = input.readableBytes
    const lengthSize = this.lengthSize
    if (available < lengthSize) return null

    const bytes = input.array
    const base = input.arrayOffset
    const readerIndex = input.readerIndex
    const start = base + readerIndex
    const size = WireIntegers.read(bytes, start, lengthSize, this.little)

    if (size > this.maxFrameLength) throw new DecoderError('Frame is too large')
    if (size < 1) throw new DecoderError('Frame is too short')
    if (available < lengthSize + size) return null

    const end = readerIndex + lengthSize + size
    const flagOffset = start + lengthSize
    const flag = bytes[flagOffset] ?? 0
    if (flag === 0) {
      if (size < 1 + this.opcodeSize) {
        input.readerIndex = end
        throw new DecoderError('Frame is too short')
      }

      const opcodeOffset = flagOffset + 1
      const opcode = WireIntegers.read(
        bytes,
        opcodeOffset,
        this.opcodeSize,
        this.little,
      )
      const fast = this.opcodes[opcode]?.fastRead ?? null
      input.readerIndex = end
      if (fast === null) throw new DecoderError('Packet is unknown')

      return fast(bytes, opcodeOffset + this.opcodeSize, base + end)
    }

    if (flag !== 1) {
      input.readerIndex = end
      throw new DecoderError('Compression flag is invalid')
    }

    if (!allowCompressed) {
      input.readerIndex = end
      throw new DecoderError('Nested compression is not allowed')
    }

    const compressedLength = size - 1
    input.readerIndex = end
    const compressed = bytes.subarray(
      flagOffset + 1,
      flagOffset + 1 + compressedLength,
    )
    const decompressed = BinaryZstd.decompress(
      compressed,
      this.config,
      this.opcodeSize,
    )
    const opcode = WireIntegers.read(
      decompressed,
      0,
      this.opcodeSize,
      this.little,
    )
    const entry = this.opcodes[opcode] ?? null
    const fast = entry?.fastRead ?? null
    if (entry === null || fast === null) {
      throw new DecoderError('Packet is unknown')
    }

    if (entry.type === Kept) {
      throw new DecoderError('Nested compression is not allowed')
    }

    try {
      return fast(decompressed, this.opcodeSize, decompressed.length)
    } catch (error) {
      if (entry.invalid !== null) this.onInvalid(error, entry.invalid)
      throw error
    }
  }
}
