import { DecoderError } from '@netifyjs/netify'

import type { ChoiceField } from '../../../field/choice/index.ts'
import type { DateField } from '../../../field/date/index.ts'
import type { FlagsField } from '../../../field/flags/index.ts'
import { JsonField } from '../../../field/json/index.ts'
import type { NumberField } from '../../../field/number/index.ts'
import type { QuantizedField } from '../../../field/quantized/index.ts'
import type { PacketReader } from '../../reader/index.ts'
import type { Read } from '../read/index.ts'

/**
 * Scalar and leaf field readers for binary shapes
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
   * Reads a flag byte, refusing anything but 0 and 1
   * @param reader positioned at the flag
   */
  public static flag(reader: PacketReader): boolean {
    const byte = reader.uint8()
    if (byte > 1) throw new DecoderError('Flag is invalid')

    return byte === 1
  }

  /**
   * How a number is read for its width
   * @param field number field descriptor
   */
  public static number(field: NumberField): Read {
    switch (field.kind) {
      case 'int8':
        return (reader: PacketReader): number => reader.int8()
      case 'uint8':
        return (reader: PacketReader): number => reader.uint8()
      case 'int16':
        return (reader: PacketReader): number => reader.int16()
      case 'uint16':
        return (reader: PacketReader): number => reader.uint16()
      case 'int32':
        return (reader: PacketReader): number => reader.int32()
      case 'uint32':
        return (reader: PacketReader): number => reader.uint32()
      case 'float32':
        return (reader: PacketReader): number => reader.float32()
      case 'float64':
        return (reader: PacketReader): number => reader.float64()
      case 'varint':
        return (reader: PacketReader): number => reader.varInt()
      case 'varuint':
        return (reader: PacketReader): number => reader.varUint()
    }
  }

  /**
   * Reads a packed quantised index and expands it to a float
   * @param field quantised field descriptor
   */
  public static quantized(field: QuantizedField): Read {
    const width = field.width
    const steps = field.steps

    return (reader: PacketReader): number => {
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
   * Reads a packed bitmask and unpacks it to a flag map
   * @param field flags field descriptor
   */
  public static flags(field: FlagsField<string>): Read {
    const width = field.width
    const validMask = field.validMask

    return (reader: PacketReader): unknown => {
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
   * Reads an epoch millisecond timestamp and checks its bounds
   * @param field date field descriptor
   */
  public static date(field: DateField): Read {
    const minBig = BigInt(field.minMs)
    const maxBig = BigInt(field.maxMs)

    return (reader: PacketReader): Date => {
      const raw = reader.int64()
      if (raw < minBig || raw > maxBig) {
        throw new DecoderError('Date is out of range')
      }

      return new Date(Number(raw))
    }
  }

  /**
   * Reads a choice's index and hands back its name
   * @param field choice field descriptor
   */
  public static choice(field: ChoiceField<string>): Read {
    const names = field.names
    const wide = field.width === 2

    return (reader: PacketReader): string => {
      const name = names[wide ? reader.uint16() : reader.uint8()]
      if (name === undefined) throw new DecoderError('Choice is unknown')

      return name
    }
  }

  /**
   * Reads JSON text after its length
   * @param field JSON field descriptor
   */
  public static json(field: JsonField): Read {
    const prefix = field.prefix
    const depth = field.depth

    return (reader: PacketReader): unknown => {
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
