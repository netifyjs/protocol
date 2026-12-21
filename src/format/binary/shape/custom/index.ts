import {
  ByteBuf,
  DecoderError,
  EncoderError,
  type Endian,
} from '@netifyjs/netify'

import type { CustomField } from '../../../../field/custom/index.ts'
import { PacketReader } from '../../reader/index.ts'
import { PacketWriter } from '../../writer/index.ts'

/**
 * Runs a custom field's own reader and writer inside compiled code
 * @class
 */
export class BinaryCustom {
  /**
   * Most bytes written ahead of time
   */
  private static readonly largest: number = 1024 * 1024

  /**
   * Index just past the last value read
   */
  public at: number

  /**
   * The custom field
   */
  private readonly field: CustomField<unknown>

  /**
   * Handed to the field's reader
   */
  private readonly reader: PacketReader

  /**
   * Handed to the field's writer
   */
  private readonly writer: PacketWriter

  /**
   * Buffer around the packet being read
   */
  private readonly buffer: ByteBuf

  /**
   * @param field the custom field
   * @param endian byte order of the numbers
   */
  public constructor(field: CustomField<unknown>, endian: Endian) {
    this.at = 0
    this.field = field
    this.reader = new PacketReader(endian)
    this.writer = new PacketWriter(BinaryCustom.largest, endian)
    this.buffer = ByteBuf.wrap(new Uint8Array(0))
  }

  /**
   * Reads one value and notes where it ended
   * @param bytes backing array
   * @param start first byte of the value
   * @param end index just past the packet
   */
  public read(bytes: Uint8Array, start: number, end: number): unknown {
    const read = this.field.options.read
    if (read === undefined) throw new DecoderError('Field has no binary form')

    const buffer = ByteBuf.wrapInto(bytes, this.buffer)
    buffer.readerIndex = start
    this.reader.begin(buffer, end)

    try {
      const value = read(this.reader)
      this.at = this.reader.position

      const reason = this.field.refusal(value)
      if (reason !== null) throw new DecoderError(reason)

      return value
    } finally {
      this.reader.reset()
      buffer.clearBacking()
    }
  }

  /**
   * Writes one value ahead of time
   * @param value what the field holds
   */
  public write(value: unknown): Uint8Array {
    const write = this.field.options.write
    if (write === undefined) throw new EncoderError('Field has no binary form')

    const reason = this.field.refusal(value)
    if (reason !== null) throw new EncoderError(reason)

    this.writer.start(0)
    write(value, this.writer)
    return this.writer.copy()
  }
}
