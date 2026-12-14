import { EncoderError } from '@netifyjs/netify/errors'

import type { ChoiceField } from '../../../../field/choice/index.ts'
import type { FlagsField } from '../../../../field/flags/index.ts'
import type { NumberField } from '../../../../field/number/index.ts'
import type { QuantizedField } from '../../../../field/quantized/index.ts'
import type { Write } from '../write/index.ts'
import type { BrowserBinaryWriter } from '../writer/index.ts'

/**
 * Scalar and leaf field encoders for browser binary shapes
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
   * Builds a numeric field writer
   * @param field number field descriptor
   */
  public static number(field: NumberField): Write {
    switch (field.kind) {
      case 'int8':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.int8(value as number)
        }
      case 'uint8':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.uint8(value as number)
        }
      case 'int16':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.int16(value as number)
        }
      case 'uint16':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.uint16(value as number)
        }
      case 'int32':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.int32(value as number)
        }
      case 'uint32':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.uint32(value as number)
        }
      case 'float32':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.float32(value as number)
        }
      case 'float64':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.float64(value as number)
        }
      case 'varint':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.varInt(value as number)
        }
      case 'varuint':
        return (value: unknown, writer: BrowserBinaryWriter): void => {
          writer.varUint(value as number)
        }
    }
  }

  /**
   * Builds a quantised float writer
   * @param field quantised field descriptor
   */
  public static quantized(field: QuantizedField): Write {
    const width = field.width

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const raw = field.pack(value as number)
      if (width === 1) writer.uint8(raw)
      else if (width === 2) writer.uint16(raw)
      else writer.uint32(raw)
    }
  }

  /**
   * Builds a packed flags writer
   * @param field flags field descriptor
   */
  public static flags(field: FlagsField<string>): Write {
    const width = field.width

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const mask = field.pack(value)
      if (mask < 0) throw new EncoderError('Flags are invalid')

      if (width === 1) writer.uint8(mask)
      else if (width === 2) writer.uint16(mask)
      else writer.uint32(mask)
    }
  }

  /**
   * Builds a choice index writer
   * @param field choice field descriptor
   */
  public static choice(field: ChoiceField<string>): Write {
    const wide = field.width === 2

    return (value: unknown, writer: BrowserBinaryWriter): void => {
      const index = field.indexOf(value as string)
      if (wide) writer.uint16(index)
      else writer.uint8(index)
    }
  }
}
