import { EncoderError } from '@netifyjs/netify/errors'

import type { FieldType } from '../../../../field/base/index.ts'
import { DiscriminatedField } from '../../../../field/discriminated/index.ts'
import { FallbackField } from '../../../../field/fallback/index.ts'
import { FlagsField } from '../../../../field/flags/index.ts'
import { ListField } from '../../../../field/list/index.ts'
import { MapField } from '../../../../field/map/index.ts'
import { OptionalField } from '../../../../field/optional/index.ts'
import { SetField } from '../../../../field/set/index.ts'
import { TransformField } from '../../../../field/transform/index.ts'
import { TupleField } from '../../../../field/tuple/index.ts'
import { BinaryFieldEncoders } from '../encoders/index.ts'
import type { ShapeResolver } from '../resolver/index.ts'
import type { Write } from '../write/index.ts'
import type { BrowserBinaryWriter } from '../writer/index.ts'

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
   * Builds a validated field writer
   * @param field field descriptor
   * @param resolve nested shape compiler
   */
  public static compile(
    field: FieldType<unknown>,
    resolve: ShapeResolver,
  ): Write {
    if (TransformField.is(field)) {
      const inner = BinaryFieldEncoders.plain(field.inner, resolve)
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        inner(field.toWire(value), writer)
      }
    }

    if (field instanceof OptionalField) {
      const inner = BinaryFieldWriters.compile(field.inner, resolve)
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
      const inner = BinaryFieldWriters.compile(field.inner, resolve)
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
      const item = BinaryFieldWriters.compile(field.item, resolve)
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
      const item = BinaryFieldWriters.compile(field.item, resolve)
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
        BinaryFieldWriters.compile(each, resolve),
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
      const key = BinaryFieldWriters.compile(field.key, resolve)
      const item = BinaryFieldWriters.compile(field.value, resolve)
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

    if (FlagsField.is(field)) {
      const width = field.width
      const hasRules = field.rules.length > 0
      return (value: unknown, writer: BrowserBinaryWriter): void => {
        const mask = field.pack(value)
        if (mask < 0) throw new EncoderError('Flags are invalid')

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        if (width === 1) writer.uint8(mask)
        else if (width === 2) writer.uint16(mask)
        else writer.uint32(mask)
      }
    }

    const write = BinaryFieldEncoders.plain(field, resolve)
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
}
