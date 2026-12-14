import type { FieldType } from '../../field/base/index.ts'
import { BigIntField } from '../../field/bigint/index.ts'
import { BooleanField } from '../../field/boolean/index.ts'
import { BytesField } from '../../field/bytes/index.ts'
import { ChoiceField } from '../../field/choice/index.ts'
import { CustomField } from '../../field/custom/index.ts'
import { DateField } from '../../field/date/index.ts'
import { FlagsField } from '../../field/flags/index.ts'
import { JsonField } from '../../field/json/index.ts'
import { LiteralField, type LiteralValue } from '../../field/literal/index.ts'
import { NumberField } from '../../field/number/index.ts'
import { QuantizedField } from '../../field/quantized/index.ts'
import { TextField } from '../../field/text/index.ts'
import { UuidField } from '../../field/uuid/index.ts'
import type { FieldDescription } from '../field/index.ts'

/**
 * Describes non-recursive leaf fields
 * @class
 */
export class LeafDescriber {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Describes a scalar or leaf field, or null
   * @param field field definition to inspect
   */
  public static of(field: FieldType<unknown>): FieldDescription | null {
    if (field instanceof NumberField) {
      return {
        /**
         * Numeric field kind
         */
        kind: field.kind,
        /**
         * Smallest allowed number
         */
        min: field.min,
        /**
         * Largest allowed number
         */
        max: field.max,
      }
    }

    if (field instanceof QuantizedField) {
      return {
        /**
         * Quantised field kind
         */
        kind: field.kind,
        /**
         * Bottom of the range
         */
        min: field.min,
        /**
         * Top of the range
         */
        max: field.max,
        /**
         * Bit precision
         */
        bits: field.bits,
      }
    }

    if (field instanceof BigIntField) {
      return {
        /**
         * 64 bit integer kind
         */
        kind: field.kind,
        /**
         * Smallest allowed bigint as decimal text
         */
        min: field.min.toString(),
        /**
         * Largest allowed bigint as decimal text
         */
        max: field.max.toString(),
      }
    }

    if (
      field instanceof BooleanField ||
      field instanceof CustomField ||
      field instanceof UuidField
    ) {
      return {
        /**
         * Field kind
         */
        kind: field.kind,
      }
    }

    if (field instanceof TextField) {
      return {
        /**
         * String kind
         */
        kind: field.kind,
        ...(field.min > 0 ? { min: field.min } : {}),
        ...(field.max !== null ? { max: field.max } : {}),
        ...(field.pattern !== null ? { pattern: field.pattern.source } : {}),
        ...(field.format !== null ? { format: field.format } : {}),
        ...(field.ascii ? { ascii: true } : {}),
        ...(field.noControl ? { noControl: true } : {}),
      }
    }

    if (field instanceof BytesField) {
      return {
        /**
         * Bytes kind
         */
        kind: field.kind,
        ...(field.min > 0 ? { min: field.min } : {}),
        ...(field.max !== null ? { max: field.max } : {}),
      }
    }

    if (FlagsField.is(field)) {
      return {
        /**
         * Flags kind
         */
        kind: field.kind,
        /**
         * Declared flag names
         */
        flags: [...field.names],
      }
    }

    if (field instanceof DateField) {
      return {
        /**
         * Date kind
         */
        kind: field.kind,
        ...(field.min !== null ? { min: field.min.toISOString() } : {}),
        ...(field.max !== null ? { max: field.max.toISOString() } : {}),
      }
    }

    if (ChoiceField.is(field)) {
      return {
        /**
         * Choice kind
         */
        kind: field.kind,
        /**
         * Allowed names
         */
        choices: [...field.names],
      }
    }

    if (field instanceof LiteralField) {
      return {
        /**
         * Literal kind
         */
        kind: field.kind,
        /**
         * Required exact value
         */
        literal: field.value as LiteralValue,
      }
    }

    if (field instanceof JsonField) {
      return {
        /**
         * Free-form JSON kind
         */
        kind: field.kind,
        /**
         * Maximum nesting depth
         */
        depth: field.depth,
      }
    }

    return null
  }
}
