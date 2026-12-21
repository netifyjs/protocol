import { EncoderError } from '@netifyjs/netify/errors'

import type { FieldType } from '../../../field/base/index.ts'
import type { BigIntField } from '../../../field/bigint/index.ts'
import type { BooleanField } from '../../../field/boolean/index.ts'
import type { BytesField } from '../../../field/bytes/index.ts'
import type { CustomField } from '../../../field/custom/index.ts'
import type { DateField } from '../../../field/date/index.ts'
import {
  DiscriminatedField,
  type DiscriminatedVariants,
} from '../../../field/discriminated/index.ts'
import type { FallbackField } from '../../../field/fallback/index.ts'
import { type FamilyTable, FieldFamily } from '../../../field/family/index.ts'
import { FlagsField } from '../../../field/flags/index.ts'
import type { JsonField } from '../../../field/json/index.ts'
import { ListField } from '../../../field/list/index.ts'
import type {
  LiteralField,
  LiteralValue,
} from '../../../field/literal/index.ts'
import { MapField } from '../../../field/map/index.ts'
import type { NestedField } from '../../../field/nested/index.ts'
import type { NumberField } from '../../../field/number/index.ts'
import { OptionalField } from '../../../field/optional/index.ts'
import type { QuantizedField } from '../../../field/quantized/index.ts'
import { SetField } from '../../../field/set/index.ts'
import { TransformField } from '../../../field/transform/index.ts'
import { TupleField } from '../../../field/tuple/index.ts'
import type { UnionField } from '../../../field/union/index.ts'
import { UuidField } from '../../../field/uuid/index.ts'
import { TreeBytes } from '../bytes/index.ts'
import { TreeContainers } from '../containers/index.ts'
import { TreeLeaves } from '../leaves/index.ts'
import { TreeMaps } from '../maps/index.ts'
import type { TreeNode } from '../node/index.ts'
import type { TreeResolver } from '../resolver/index.ts'
import type { TreeStyle } from '../style/index.ts'
import { TreeUnions } from '../unions/index.ts'
import type { TreeWrite } from '../write/index.ts'

/**
 * Compiled variant shape paired with its wire tag
 */
type VariantTarget = {
  /**
   * Wire tag for this variant
   */
  readonly name: string

  /**
   * Compiled shape for this variant
   */
  readonly shape: TreeNode
}

/**
 * Compiles field writers from packet values into plain tree values
 * @class
 */
export class TreeWriter {
  /**
   * How every family is written
   */
  private static readonly table: FamilyTable<
    [TreeStyle, TreeResolver],
    TreeWrite
  > = {
    number: (field: NumberField, style: TreeStyle): TreeWrite =>
      style.text ? TreeLeaves.print : TreeLeaves.same,
    quantized: (field: QuantizedField, style: TreeStyle): TreeWrite =>
      style.text
        ? (value: unknown): string => String(field.quantize(value as number))
        : (value: unknown): number => field.quantize(value as number),
    bigint: (field: BigIntField, style: TreeStyle): TreeWrite =>
      style.text || !style.bigints ? TreeLeaves.print : TreeLeaves.same,
    boolean: (field: BooleanField, style: TreeStyle): TreeWrite =>
      style.text ? TreeLeaves.print : TreeLeaves.same,
    text: (): TreeWrite => TreeLeaves.same,
    bytes: (field: BytesField, style: TreeStyle): TreeWrite =>
      style.bytes ? TreeLeaves.same : TreeBytes.writer,
    uuid: (field: UuidField, style: TreeStyle): TreeWrite => {
      if (style.bytes && !style.text) {
        return (value: unknown): Uint8Array => {
          const bytes = new Uint8Array(UuidField.byteLength)
          UuidField.writeBytes(value as string, bytes, 0)
          return bytes
        }
      }

      return (value: unknown): string => UuidField.normalise(value as string)
    },
    flags: (field: FlagsField<string>, style: TreeStyle): TreeWrite =>
      TreeLeaves.flagsWriter(field, style, false),
    date: (field: DateField, style: TreeStyle): TreeWrite =>
      style.bytes && !style.text
        ? (value: unknown): number => (value as Date).getTime()
        : (value: unknown): string => (value as Date).toISOString(),
    choice: (): TreeWrite => TreeLeaves.same,
    literal: (
      field: LiteralField<LiteralValue>,
      style: TreeStyle,
    ): TreeWrite => (style.text ? TreeLeaves.print : TreeLeaves.same),
    list: (
      field: ListField<unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeWrite =>
      TreeContainers.plainListWriter(field, style, TreeWriter.within(resolve)),
    set: (
      field: SetField<unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeWrite =>
      TreeContainers.plainSetWriter(field, style, TreeWriter.within(resolve)),
    tuple: (
      field: TupleField<readonly unknown[]>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeWrite =>
      TreeContainers.plainTupleWriter(field, style, TreeWriter.within(resolve)),
    map: (
      field: MapField<unknown, unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeWrite => TreeMaps.writer(field, style, TreeWriter.within(resolve)),
    union: (
      field: UnionField<unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeWrite =>
      TreeUnions.unionWriter(field, style, TreeWriter.within(resolve)),
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeWrite => TreeWriter.discriminated(field, style, resolve, false),
    optional: (
      field: OptionalField<unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeWrite => {
      const inner = TreeWriter.plain(field.inner, style, resolve)
      return (value: unknown): unknown => (value === null ? null : inner(value))
    },
    nested: (
      field: NestedField<unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeWrite => {
      const shape = resolve(field.type, style)
      return (value: unknown): Record<string, unknown> =>
        TreeLeaves.writeNested(shape, value as object)
    },
    json: (field: JsonField, style: TreeStyle): TreeWrite =>
      style.text
        ? (value: unknown): string => JSON.stringify(value)
        : TreeLeaves.same,
    transform: (
      field: TransformField<unknown, unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeWrite => {
      const inner = TreeWriter.plain(field.inner, style, resolve)
      const encode = field.encode
      return (value: unknown): unknown => inner(encode(value))
    },
    fallback: (
      field: FallbackField<unknown>,
      style: TreeStyle,
      resolve: TreeResolver,
    ): TreeWrite => TreeWriter.plain(field.inner, style, resolve),
    custom: (field: CustomField<unknown>): TreeWrite => {
      if (field.options.serialize === undefined) {
        throw new Error('Field has no text form')
      }

      return field.options.serialize
    },
  }

  /**
   * How a field is written, after its rules are checked
   * @param field what it holds
   * @param style how leaves look
   * @param resolve builds or looks up nested packet shapes
   */
  public static write(
    field: FieldType<unknown>,
    style: TreeStyle,
    resolve: TreeResolver,
  ): TreeWrite {
    if (TransformField.is(field)) {
      return TreeWriter.transform(field, style, resolve)
    }

    if (field instanceof OptionalField) {
      const inner = TreeWriter.write(field.inner, style, resolve)
      const hasRules = field.rules.length > 0
      return (value: unknown): unknown => {
        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        return value === null ? null : inner(value)
      }
    }

    const buildWrite = (each: FieldType<unknown>, next: TreeStyle): TreeWrite =>
      TreeWriter.write(each, next, resolve)

    if (field instanceof ListField) {
      return TreeContainers.listWriter(field, style, buildWrite)
    }

    if (field instanceof SetField) {
      return TreeContainers.setWriter(field, style, buildWrite)
    }

    if (FlagsField.is(field)) {
      return TreeLeaves.flagsWriter(field, style, true)
    }

    if (DiscriminatedField.is(field)) {
      return TreeWriter.discriminated(field, style, resolve, true)
    }

    if (TupleField.is(field)) {
      return TreeContainers.tupleWriter(field, style, buildWrite)
    }

    if (field instanceof MapField) {
      return TreeMaps.checkedWriter(field, style, buildWrite)
    }

    const write = TreeWriter.plain(field, style, resolve)
    if (field.kind === 'nested') {
      return (value: unknown): unknown => {
        if (typeof value !== 'object' || value === null) {
          throw new EncoderError('Packet is invalid')
        }

        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)

        return write(value)
      }
    }

    if (field.kind === 'union') {
      return (value: unknown): unknown => {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)

        return write(value)
      }
    }

    return (value: unknown): unknown => {
      const reason = field.refusal(value)
      if (reason !== null) throw new EncoderError(reason)

      return write(value)
    }
  }

  /**
   * Same thing for whatever is inside
   * @param resolve builds or looks up nested packet shapes
   */
  private static within(
    resolve: TreeResolver,
  ): (field: FieldType<unknown>, style: TreeStyle) => TreeWrite {
    return (field: FieldType<unknown>, style: TreeStyle): TreeWrite =>
      TreeWriter.plain(field, style, resolve)
  }

  /**
   * How a field is written, once its value is known to fit
   * @param field what it holds
   * @param style how leaves look
   * @param resolve builds or looks up nested packet shapes
   */
  public static plain(
    field: FieldType<unknown>,
    style: TreeStyle,
    resolve: TreeResolver,
  ): TreeWrite {
    return FieldFamily.run<[TreeStyle, TreeResolver], TreeWrite>(
      TreeWriter.table,
      field,
      style,
      resolve,
    )
  }

  /**
   * Encodes a value once, checks both forms, then writes the wire form
   * @param field what it holds
   * @param style how leaves look
   * @param resolve builds or looks up nested packet shapes
   */
  private static transform(
    field: TransformField<unknown, unknown>,
    style: TreeStyle,
    resolve: TreeResolver,
  ): TreeWrite {
    const inner = TreeWriter.plain(field.inner, style, resolve)

    return (value: unknown): unknown => inner(field.toWire(value))
  }

  /**
   * Writes a tagged discriminated packet in constant time
   * @param field the discriminated field
   * @param style how leaves look
   * @param resolve builds or looks up nested packet shapes
   * @param validate whether extra rules run
   */
  private static discriminated(
    field: DiscriminatedField<DiscriminatedVariants>,
    style: TreeStyle,
    resolve: TreeResolver,
    validate: boolean,
  ): TreeWrite {
    const shapes = new Map<unknown, VariantTarget>()
    for (const entry of field.entries) {
      shapes.set(entry.type, {
        name: entry.name,
        shape: resolve(entry.type, style),
      })
    }

    const tag = field.tag
    const hasRules = validate && field.rules.length > 0
    return (value: unknown): Record<string, unknown> => {
      if (typeof value !== 'object' || value === null) {
        throw new EncoderError('Variant is unknown')
      }

      const found = shapes.get(value.constructor)
      if (found === undefined) throw new EncoderError('Variant is unknown')

      if (hasRules) {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)
      }

      return TreeLeaves.writeTagged(found.shape, value, tag, found.name)
    }
  }
}
