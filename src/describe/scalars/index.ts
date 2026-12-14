import type { FieldType } from '../../field/base/index.ts'
import { BigIntField } from '../../field/bigint/index.ts'
import { BooleanField } from '../../field/boolean/index.ts'
import { BytesField } from '../../field/bytes/index.ts'
import { ChoiceField } from '../../field/choice/index.ts'
import { DateField } from '../../field/date/index.ts'
import { FlagsField } from '../../field/flags/index.ts'
import { LiteralField, type LiteralValue } from '../../field/literal/index.ts'
import { NumberField } from '../../field/number/index.ts'
import { QuantizedField } from '../../field/quantized/index.ts'
import { TextField } from '../../field/text/index.ts'
import { UuidField } from '../../field/uuid/index.ts'
import type { JsonSchema } from '../json/index.ts'
import { TextFormatSchema } from '../text/index.ts'

/**
 * Builds JSON Schema nodes for non-recursive scalar and leaf fields
 * @class
 */
export class ScalarSchema {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * JSON Schema node for a scalar or leaf field, or null
   * @param field field definition to convert
   */
  public static of(field: FieldType<unknown>): JsonSchema | null {
    if (field instanceof NumberField) {
      return {
        /**
         * Integer or floating number type
         */
        type: field.whole ? 'integer' : 'number',
        /**
         * Smallest allowed number
         */
        minimum: field.min,
        /**
         * Largest allowed number
         */
        maximum: field.max,
      }
    }

    if (field instanceof QuantizedField) {
      return {
        /**
         * Quantised float type
         */
        type: 'number',
        /**
         * Bottom of range
         */
        minimum: field.min,
        /**
         * Top of range
         */
        maximum: field.max,
      }
    }

    if (field instanceof BigIntField) {
      return {
        /**
         * Decimal string representation
         */
        type: 'string',
        /**
         * Signed or unsigned integer text pattern
         */
        pattern: field.kind === 'int64' ? '^-?[0-9]+$' : '^[0-9]+$',
      }
    }

    if (field instanceof BooleanField) {
      return {
        /**
         * Boolean type
         */
        type: 'boolean',
      }
    }

    if (field instanceof TextField) {
      return {
        /**
         * String type
         */
        type: 'string',
        ...(field.min > 0 ? { minLength: field.min } : {}),
        ...(field.max !== null ? { maxLength: field.max } : {}),
        ...(field.format !== null ? TextFormatSchema.of(field.format) : {}),
        ...(field.pattern !== null ? { pattern: field.pattern.source } : {}),
      }
    }

    if (field instanceof UuidField) {
      return {
        /**
         * String type
         */
        type: 'string',
        /**
         * UUID format
         */
        format: 'uuid',
      }
    }

    if (FlagsField.is(field)) {
      const properties: Record<string, JsonSchema> = {}
      for (const name of field.names) {
        properties[name] = {
          /**
           * Boolean flag value
           */
          type: 'boolean',
        }
      }

      return {
        /**
         * Object type
         */
        type: 'object',
        /**
         * Flag properties
         */
        properties,
        /**
         * Required flag names
         */
        required: [...field.names],
        /**
         * Forbids undeclared flags
         */
        additionalProperties: false,
      }
    }

    if (field instanceof DateField) {
      return {
        /**
         * String type
         */
        type: 'string',
        /**
         * ISO 8601 timestamp format
         */
        format: 'date-time',
      }
    }

    if (field instanceof BytesField) {
      return {
        /**
         * Base64 string type
         */
        type: 'string',
        /**
         * Base64 encoding
         */
        contentEncoding: 'base64',
      }
    }

    if (ChoiceField.is(field)) {
      return {
        /**
         * String choice type
         */
        type: 'string',
        /**
         * Allowed values
         */
        enum: [...field.names],
      }
    }

    if (field instanceof LiteralField) {
      return {
        /**
         * Exact value constraint
         */
        const: field.value as LiteralValue,
      }
    }

    return null
  }
}
