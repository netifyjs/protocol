import { DecoderError } from '@netifyjs/netify/errors'

import type { ChoiceField } from '../../../../field/choice/index.ts'
import type { DateField } from '../../../../field/date/index.ts'
import type { FlagsField } from '../../../../field/flags/index.ts'
import { JsonField } from '../../../../field/json/index.ts'
import type { NumberField } from '../../../../field/number/index.ts'
import type { QuantizedField } from '../../../../field/quantized/index.ts'
import type { Read } from '../read/index.ts'
import type { BrowserBinaryReader } from '../reader/index.ts'

/**
 * Scalar and leaf field readers for browser binary shapes
 * @class
 */
export class BinaryFieldDecoders {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Reads a boolean flag byte and rejects values above 1
   * @param reader active binary reader
   */
  public static flag(reader: BrowserBinaryReader): boolean {
    const byte = reader.uint8()
    if (byte > 1) throw new DecoderError('Flag is invalid')

    return byte === 1
  }

  /**
   * Builds a numeric field reader
   * @param field number field descriptor
   */
  public static number(field: NumberField): Read {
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
  public static quantized(field: QuantizedField): Read {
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
  public static flags(field: FlagsField<string>): Read {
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
  public static date(field: DateField): Read {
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
  public static choice(field: ChoiceField<string>): Read {
    const names = field.names
    const wide = field.width === 2

    return (reader: BrowserBinaryReader): string => {
      const name = names[wide ? reader.uint16() : reader.uint8()]
      if (name === undefined) throw new DecoderError('Choice is unknown')

      return name
    }
  }

  /**
   * Builds a JSON string field reader
   * @param field JSON field descriptor
   */
  public static json(field: JsonField): Read {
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
}
