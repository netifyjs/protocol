import { EncoderError } from '@netifyjs/netify'

import type { FieldType } from '../../../field/base/index.ts'
import { DiscriminatedField } from '../../../field/discriminated/index.ts'
import { TransformField } from '../../../field/transform/index.ts'
import type { PacketWriter } from '../../writer/index.ts'
import type { WireCache } from '../cache/index.ts'
import { BinaryFieldEncoders } from '../encoders/index.ts'
import type { ShapeResolver } from '../resolver/index.ts'
import type { Write } from '../write/index.ts'

/**
 * Compiles validated binary field writers
 * @class
 */
export class BinaryFieldWriters {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * How a field is written, after its rules are checked
   * @param field field descriptor
   * @param resolve nested shape compiler
   * @param cache wire value slot shared with the sizer, or null
   * @param plain prebuilt unchecked writer, or null
   */
  public static compile(
    field: FieldType<unknown>,
    resolve: ShapeResolver,
    cache: WireCache | null = null,
    plain: Write | null = null,
  ): Write {
    if (TransformField.is(field)) {
      return BinaryFieldWriters.transform(field, resolve, cache)
    }

    const write = plain ?? BinaryFieldEncoders.plain(field, resolve)
    if (field.kind === 'nested') {
      return (value: unknown, writer: PacketWriter): void => {
        if (typeof value !== 'object' || value === null) {
          throw new EncoderError('Packet is invalid')
        }

        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)

        write(value, writer)
      }
    }

    if (field.kind === 'union') {
      return (value: unknown, writer: PacketWriter): void => {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)

        write(value, writer)
      }
    }

    if (DiscriminatedField.is(field)) {
      return (value: unknown, writer: PacketWriter): void => {
        if (field.of(value) === null) {
          throw new EncoderError('Variant is unknown')
        }

        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)

        write(value, writer)
      }
    }

    return (value: unknown, writer: PacketWriter): void => {
      const reason = field.refusal(value)
      if (reason !== null) throw new EncoderError(reason)

      write(value, writer)
    }
  }

  /**
   * Encodes a value once, checks both forms, then writes the wire form
   * @param field transform field descriptor
   * @param resolve nested shape compiler
   * @param cache wire value slot shared with the sizer, or null
   */
  private static transform(
    field: TransformField<unknown, unknown>,
    resolve: ShapeResolver,
    cache: WireCache | null,
  ): Write {
    const inner = BinaryFieldEncoders.plain(field.inner, resolve)
    if (cache === null) {
      return (value: unknown, writer: PacketWriter): void => {
        inner(field.toWire(value), writer)
      }
    }

    return (value: unknown, writer: PacketWriter): void => {
      let wire: unknown
      if (cache.has && Object.is(cache.input, value)) {
        wire = cache.wire
        cache.has = false
        cache.input = undefined
        cache.wire = undefined
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)
      } else {
        cache.has = false
        cache.input = undefined
        cache.wire = undefined
        wire = field.toWire(value)
      }

      inner(wire, writer)
    }
  }
}
