import { DecoderError } from '@netifyjs/netify/errors'

import type { FieldType } from '../../../field/base/index.ts'
import type { BigIntField } from '../../../field/bigint/index.ts'
import type { BooleanField } from '../../../field/boolean/index.ts'
import type { BytesField } from '../../../field/bytes/index.ts'
import type { CustomField } from '../../../field/custom/index.ts'
import type { DateField } from '../../../field/date/index.ts'
import type {
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../../field/discriminated/index.ts'
import type { FallbackField } from '../../../field/fallback/index.ts'
import { type FamilyTable, FieldFamily } from '../../../field/family/index.ts'
import type { FlagsField } from '../../../field/flags/index.ts'
import type { JsonField } from '../../../field/json/index.ts'
import type { ListField } from '../../../field/list/index.ts'
import type {
  LiteralField,
  LiteralValue,
} from '../../../field/literal/index.ts'
import type { MapField } from '../../../field/map/index.ts'
import type { NestedField } from '../../../field/nested/index.ts'
import type { NumberField } from '../../../field/number/index.ts'
import type { OptionalField } from '../../../field/optional/index.ts'
import type { QuantizedField } from '../../../field/quantized/index.ts'
import type { SetField } from '../../../field/set/index.ts'
import type { TransformField } from '../../../field/transform/index.ts'
import type { TupleField } from '../../../field/tuple/index.ts'
import type { UnionField } from '../../../field/union/index.ts'
import { UuidField } from '../../../field/uuid/index.ts'
import { TreeBytes } from '../bytes/index.ts'
import { TreeContainers } from '../containers/index.ts'
import { TreeLeaves } from '../leaves/index.ts'
import { TreeMaps } from '../maps/index.ts'
import type { TreeNode } from '../node/index.ts'
import type { TreeRead } from '../read/index.ts'
import type { TreeResolver } from '../resolver/index.ts'
import type { TreeStyle } from '../style/index.ts'
import { TreeUnions } from '../unions/index.ts'

/**
 * Compiles field readers from plain tree values into packet values
 * @class
 */
export class TreeReader {
  /**
   * How every family is read
   */
  private static readonly table: FamilyTable<
    [TreeStyle, TreeResolver],
    TreeRead
  > = {
    number: (field: NumberField, style: TreeStyle): TreeRead =>
      style.text ? TreeLeaves.decimalText : TreeLeaves.number,
    quantized: (field: QuantizedField, style: TreeStyle): TreeRead => {
      const parse = style.text ? TreeLeaves.decimalText : TreeLeaves.number
      return (raw: unknown): unknown => {
        const parsed = parse(raw)
        if (typeof parsed !== 'number' || !Number.isFinite(parsed)) {
          return parsed
        }

        return field.quantize(parsed)
      }
    },
    bigint: (field: BigIntField, style: TreeStyle): TreeRead =>
      style.text ? TreeLeaves.wholeText : TreeLeaves.bigint,
    boolean: (field: BooleanField, style: TreeStyle): TreeRead =>
      style.text ? TreeLeaves.flagText : TreeLeaves.same,
    text: (): TreeRead => TreeLeaves.same,
    bytes: (field: BytesField, style: TreeStyle): TreeRead =>
      style.bytes ? TreeLeaves.same : TreeBytes.reader(field),
    uuid: (field: UuidField, style: TreeStyle): TreeRead => {
      if (style.bytes && !style.text) {
        return (raw: unknown): unknown => {
          if (
            !(raw instanceof Uint8Array) ||
            raw.length !== UuidField.byteLength
          ) {
            return null
          }

          return UuidField.readBytes(raw, 0)
        }
      }

      return (raw: unknown): unknown => {
        if (typeof raw !== 'string' || !UuidField.isValid(raw)) return raw

        return UuidField.normalise(raw)
      }
    },
    flags: (field: FlagsField<string>, style: TreeStyle): TreeRead =>
      TreeLeaves.flagsReader(field, style),
    date: (field: DateField, style: TreeStyle): TreeRead =>
      TreeLeaves.dateReader(field, style),
    choice: (): TreeRead => TreeLeaves.same,
    literal: (
      field: LiteralField<LiteralValue>,
      style: TreeStyle,
    ): TreeRead => {
      const value: unknown = field.value
      const text = String(value)
      return style.text
        ? (raw: unknown): unknown => (raw === text ? value : raw)
        : TreeLeaves.same
    },
    list: (
      field: ListField<unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeRead =>
      TreeContainers.listReader(field, style, TreeReader.within(resolve)),
    set: (
      field: SetField<unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeRead =>
      TreeContainers.setReader(field, style, TreeReader.within(resolve)),
    tuple: (
      field: TupleField<readonly unknown[]>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeRead =>
      TreeContainers.tupleReader(field, style, TreeReader.within(resolve)),
    map: (
      field: MapField<unknown, unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeRead => TreeMaps.reader(field, style, TreeReader.within(resolve)),
    union: (
      field: UnionField<unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeRead => {
      if (style.text) {
        return TreeUnions.tagReader(field, style, TreeReader.within(resolve))
      }

      const buildPlain = (
        each: FieldType<unknown>,
        next: TreeStyle,
      ): TreeRead => TreeReader.plain(each, next, resolve)
      return TreeUnions.unionReader(
        field,
        style,
        TreeReader.within(resolve),
        buildPlain,
      )
    },
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeRead => TreeReader.discriminated(field, style, resolve),
    optional: (
      field: OptionalField<unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeRead => {
      const inner = TreeReader.read(field.inner, style, resolve)
      return (raw: unknown): unknown =>
        raw === null || raw === undefined ? null : inner(raw)
    },
    nested: (
      field: NestedField<unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeRead => {
      const shape = resolve(field.type, style)
      return (raw: unknown): unknown => TreeLeaves.readNested(shape, raw)
    },
    json: (field: JsonField, style: TreeStyle): TreeRead =>
      style.text ? TreeLeaves.jsonReader(field.depth) : TreeLeaves.same,
    transform: (
      field: TransformField<unknown, unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeRead => TreeReader.transform(field, style, resolve),
    fallback: (
      field: FallbackField<unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeRead => {
      const inner = TreeReader.read(field.inner, style, resolve)
      return (raw: unknown): unknown =>
        raw === undefined ? field.fresh() : inner(raw)
    },
    custom: (field: CustomField<unknown>): TreeRead => {
      if (field.options.parse === undefined) {
        throw new Error('Field has no text form')
      }

      return field.options.parse
    },
  }

  /**
   * How a field is read, checked as it comes off the wire
   * @param field what it holds
   * @param style how leaves look
   * @param resolve builds or looks up nested packet shapes
   */
  public static read(
    field: FieldType<unknown>,
    style: TreeStyle,
    resolve: TreeResolver,
  ): TreeRead {
    const read = TreeReader.plain(field, style, resolve)
    if (TreeReader.holder(field)) {
      if (field.rules.length === 0) return read

      return (raw: unknown): unknown => {
        const value = read(raw)
        const reason = field.breach(value)
        if (reason !== null) throw new DecoderError(reason)

        return value
      }
    }

    return (raw: unknown): unknown => {
      const value = read(raw)
      const reason = field.refusal(value)
      if (reason !== null) throw new DecoderError(reason)

      return value
    }
  }

  /**
   * Same thing for whatever is inside
   * @param resolve builds or looks up nested packet shapes
   */
  private static within(
    resolve: TreeResolver,
  ): (field: FieldType<unknown>, style: TreeStyle) => TreeRead {
    return (field: FieldType<unknown>, style: TreeStyle): TreeRead =>
      TreeReader.read(field, style, resolve)
  }

  /**
   * How a field is read, before its rules are checked
   * @param field what it holds
   * @param style how leaves look
   * @param resolve builds or looks up nested packet shapes
   */
  public static plain(
    field: FieldType<unknown>,
    style: TreeStyle,
    resolve: TreeResolver,
  ): TreeRead {
    return FieldFamily.run<[TreeStyle, TreeResolver], TreeRead>(
      TreeReader.table,
      field,
      style,
      resolve,
    )
  }

  /**
   * Whether a field holds others, each checked on its own as it's read
   * @param field any field
   */
  private static holder(field: FieldType<unknown>): boolean {
    switch (field.kind) {
      case 'list':
      case 'set':
      case 'tuple':
      case 'map':
      case 'union':
      case 'discriminated':
      case 'flags':
      case 'date':
      case 'optional':
      case 'nested':
      case 'default':
      case 'transform':
        return true
      default:
        return false
    }
  }

  /**
   * Reads the wire value, then turns it into the packet's
   * @param field what it holds
   * @param style how leaves look
   * @param resolve builds or looks up nested packet shapes
   */
  private static transform(
    field: TransformField<unknown, unknown>,
    style: TreeStyle,
    resolve: TreeResolver,
  ): TreeRead {
    const inner = TreeReader.read(field.inner, style, resolve)
    const decode = field.decode

    return (raw: unknown): unknown => {
      const wire = inner(raw)

      let value: unknown
      try {
        value = decode(wire)
      } catch (cause) {
        throw new DecoderError('Field is invalid', { cause })
      }

      if (field.wireFault(value) !== null) {
        throw new DecoderError('Field is invalid')
      }

      return value
    }
  }

  /**
   * Reads a tagged discriminated packet in constant time
   * @param field the discriminated field
   * @param style how leaves look
   * @param resolve builds or looks up nested packet shapes
   */
  private static discriminated(
    field: DiscriminatedField<DiscriminatedVariants>,
    style: TreeStyle,
    resolve: TreeResolver,
  ): TreeRead {
    const shapes = new Map<string, TreeNode>()
    for (const entry of field.entries) {
      shapes.set(entry.name, resolve(entry.type, style))
    }

    const tag = field.tag
    return (raw: unknown): unknown => {
      if (!TreeLeaves.plain(raw)) throw new DecoderError('Packet is invalid')

      const tagValue = Object.hasOwn(raw, tag) ? raw[tag] : undefined
      if (typeof tagValue !== 'string') {
        throw new DecoderError('Variant is unknown')
      }

      const shape = shapes.get(tagValue)
      if (shape === undefined) throw new DecoderError('Variant is unknown')

      return TreeLeaves.readNestedPlain(shape, raw, tag)
    }
  }
}
