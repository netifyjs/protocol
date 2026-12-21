import { EncoderError } from '@netifyjs/netify/errors'

import type { ChoiceField } from '../../../field/choice/index.ts'
import type { FlagsField } from '../../../field/flags/index.ts'
import type { NumberField } from '../../../field/number/index.ts'
import type { QuantizedField } from '../../../field/quantized/index.ts'
import type { Write } from '../write/index.ts'
import type { ByteWriter } from '../writer/index.ts'

/**
 * Scalar and leaf field encoders for binary shapes
 * @class
 */
export class BinaryFieldScalars {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * How a number is written for its width
   * @param field number field descriptor
   */
  public static number(field: NumberField): Write {
    switch (field.kind) {
      case 'int8':
        return (value: unknown, writer: ByteWriter): void => {
          writer.int8(value as number)
        }
      case 'uint8':
        return (value: unknown, writer: ByteWriter): void => {
          writer.uint8(value as number)
        }
      case 'int16':
        return (value: unknown, writer: ByteWriter): void => {
          writer.int16(value as number)
        }
      case 'uint16':
        return (value: unknown, writer: ByteWriter): void => {
          writer.uint16(value as number)
        }
      case 'int32':
        return (value: unknown, writer: ByteWriter): void => {
          writer.int32(value as number)
        }
      case 'uint32':
        return (value: unknown, writer: ByteWriter): void => {
          writer.uint32(value as number)
        }
      case 'float32':
        return (value: unknown, writer: ByteWriter): void => {
          writer.float32(value as number)
        }
      case 'float64':
        return (value: unknown, writer: ByteWriter): void => {
          writer.float64(value as number)
        }
      case 'varint':
        return (value: unknown, writer: ByteWriter): void => {
          writer.varInt(value as number)
        }
      case 'varuint':
        return (value: unknown, writer: ByteWriter): void => {
          writer.varUint(value as number)
        }
    }
  }

  /**
   * Packs a float into an unsigned step index and writes it
   * @param field quantised field descriptor
   */
  public static quantized(field: QuantizedField): Write {
    const width = field.width

    return (value: unknown, writer: ByteWriter): void => {
      const raw = field.pack(value as number)
      if (width === 1) writer.uint8(raw)
      else if (width === 2) writer.uint16(raw)
      else writer.uint32(raw)
    }
  }

  /**
   * Packs a flag map into an unsigned bitmask and writes it
   * @param field flags field descriptor
   */
  public static flags(field: FlagsField<string>): Write {
    const width = field.width

    return (value: unknown, writer: ByteWriter): void => {
      const mask = field.pack(value)
      if (mask < 0) throw new EncoderError('Flags are invalid')

      if (width === 1) writer.uint8(mask)
      else if (width === 2) writer.uint16(mask)
      else writer.uint32(mask)
    }
  }

  /**
   * Writes a choice's index
   * @param field choice field descriptor
   */
  public static choice(field: ChoiceField<string>): Write {
    const wide = field.width === 2

    return (value: unknown, writer: ByteWriter): void => {
      const index = field.indexOf(value as string)
      if (wide) writer.uint16(index)
      else writer.uint8(index)
    }
  }
}
