import type { BigIntField } from '../../bigint/index.ts'
import type { BooleanField } from '../../boolean/index.ts'
import type { BytesField } from '../../bytes/index.ts'
import type { ChoiceField } from '../../choice/index.ts'
import type { CustomField } from '../../custom/index.ts'
import type { DateField } from '../../date/index.ts'
import type {
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../discriminated/index.ts'
import type { FallbackField } from '../../fallback/index.ts'
import type { FlagsField } from '../../flags/index.ts'
import type { JsonField } from '../../json/index.ts'
import type { ListField } from '../../list/index.ts'
import type { LiteralField, LiteralValue } from '../../literal/index.ts'
import type { MapField } from '../../map/index.ts'
import type { NestedField } from '../../nested/index.ts'
import type { NumberField } from '../../number/index.ts'
import type { OptionalField } from '../../optional/index.ts'
import type { QuantizedField } from '../../quantized/index.ts'
import type { SetField } from '../../set/index.ts'
import type { TextField } from '../../text/index.ts'
import type { TransformField } from '../../transform/index.ts'
import type { TupleField } from '../../tuple/index.ts'
import type { UnionField } from '../../union/index.ts'
import type { UuidField } from '../../uuid/index.ts'

/**
 * Every field class, by the name of its family
 */
export type FamilyMembers = {
  /**
   * Plain numbers of every width
   */
  readonly number: NumberField

  /**
   * Floats packed into steps
   */
  readonly quantized: QuantizedField

  /**
   * 64 bit whole numbers
   */
  readonly bigint: BigIntField

  /**
   * True or false
   */
  readonly boolean: BooleanField

  /**
   * Text
   */
  readonly text: TextField

  /**
   * Raw bytes
   */
  readonly bytes: BytesField

  /**
   * UUIDs
   */
  readonly uuid: UuidField

  /**
   * Named bits
   */
  readonly flags: FlagsField<string>

  /**
   * Dates
   */
  readonly date: DateField

  /**
   * One name out of several
   */
  readonly choice: ChoiceField<string>

  /**
   * One fixed value
   */
  readonly literal: LiteralField<LiteralValue>

  /**
   * Ordered items
   */
  readonly list: ListField<unknown>

  /**
   * Distinct items
   */
  readonly set: SetField<unknown>

  /**
   * A fixed run of items
   */
  readonly tuple: TupleField<readonly unknown[]>

  /**
   * Values by key
   */
  readonly map: MapField<unknown, unknown>

  /**
   * One of several fields
   */
  readonly union: UnionField<unknown>

  /**
   * One of several named packets
   */
  readonly discriminated: DiscriminatedField<DiscriminatedVariants>

  /**
   * A value or null
   */
  readonly optional: OptionalField<unknown>

  /**
   * Another packet
   */
  readonly nested: NestedField<unknown>

  /**
   * Free-form JSON
   */
  readonly json: JsonField

  /**
   * A value sent as another
   */
  readonly transform: TransformField<unknown, unknown>

  /**
   * A value with a fallback
   */
  readonly fallback: FallbackField<unknown>

  /**
   * A field somebody else reads and writes
   */
  readonly custom: CustomField<unknown>
}
