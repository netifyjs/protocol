import { EncoderError } from '@netifyjs/netify/errors'

import type { FieldType } from '../../field/base/index.ts'
import { BigIntField } from '../../field/bigint/index.ts'
import { BooleanField } from '../../field/boolean/index.ts'
import { BytesField } from '../../field/bytes/index.ts'
import { ChoiceField } from '../../field/choice/index.ts'
import { CustomField } from '../../field/custom/index.ts'
import { DateField } from '../../field/date/index.ts'
import {
  DiscriminatedField,
  type DiscriminatedVariants,
} from '../../field/discriminated/index.ts'
import { FallbackField } from '../../field/fallback/index.ts'
import { FlagsField } from '../../field/flags/index.ts'
import { JsonField } from '../../field/json/index.ts'
import { ListField } from '../../field/list/index.ts'
import { LiteralField } from '../../field/literal/index.ts'
import { MapField } from '../../field/map/index.ts'
import { NestedField } from '../../field/nested/index.ts'
import { NumberField } from '../../field/number/index.ts'
import { OptionalField } from '../../field/optional/index.ts'
import { QuantizedField } from '../../field/quantized/index.ts'
import { SetField } from '../../field/set/index.ts'
import { TextField } from '../../field/text/index.ts'
import { TransformField } from '../../field/transform/index.ts'
import { TupleField } from '../../field/tuple/index.ts'
import { UnionField } from '../../field/union/index.ts'
import { UuidField } from '../../field/uuid/index.ts'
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

        if (value === null) return style.text ? undefined : null
        return inner(value)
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
    if (field instanceof NumberField || field instanceof BooleanField) {
      return style.text ? TreeLeaves.print : TreeLeaves.same
    }

    if (field instanceof QuantizedField) {
      return style.text
        ? (value: unknown): string => String(field.quantize(value as number))
        : (value: unknown): number => field.quantize(value as number)
    }

    if (field instanceof BigIntField) {
      return style.text || !style.bigints ? TreeLeaves.print : TreeLeaves.same
    }

    if (field instanceof TextField || field instanceof ChoiceField) {
      return TreeLeaves.same
    }

    if (field instanceof BytesField) {
      return style.bytes ? TreeLeaves.same : TreeBytes.writer
    }

    if (field instanceof UuidField) {
      if (style.bytes && !style.text) {
        return (value: unknown): Uint8Array => {
          const bytes = new Uint8Array(UuidField.byteLength)
          UuidField.writeBytes(value as string, bytes, 0)
          return bytes
        }
      }

      return (value: unknown): string => UuidField.normalise(value as string)
    }

    if (FlagsField.is(field)) {
      return TreeLeaves.flagsWriter(field, style, false)
    }

    if (field instanceof DateField) {
      return style.bytes && !style.text
        ? (value: unknown): number => (value as Date).getTime()
        : (value: unknown): string => (value as Date).toISOString()
    }

    const buildPlain = (each: FieldType<unknown>, next: TreeStyle): TreeWrite =>
      TreeWriter.plain(each, next, resolve)

    if (field instanceof ListField) {
      return TreeContainers.plainListWriter(field, style, buildPlain)
    }

    if (field instanceof SetField) {
      return TreeContainers.plainSetWriter(field, style, buildPlain)
    }

    if (DiscriminatedField.is(field)) {
      return TreeWriter.discriminated(field, style, resolve, false)
    }

    if (field instanceof OptionalField) {
      const inner = TreeWriter.plain(field.inner, style, resolve)
      return (value: unknown): unknown =>
        value === null ? (style.text ? undefined : null) : inner(value)
    }

    if (field instanceof NestedField) {
      const shape = resolve(field.type, style)
      return (value: unknown): Record<string, unknown> =>
        TreeLeaves.writeNested(shape, value as object)
    }

    if (field instanceof CustomField && field.options.serialize !== undefined) {
      return field.options.serialize
    }

    if (field instanceof LiteralField) {
      return style.text ? TreeLeaves.print : TreeLeaves.same
    }

    if (TupleField.is(field)) {
      return TreeContainers.plainTupleWriter(field, style, buildPlain)
    }

    if (field instanceof MapField) {
      return TreeMaps.writer(field, style, buildPlain)
    }

    if (field instanceof UnionField) {
      return TreeUnions.unionWriter(field, style, buildPlain)
    }

    if (field instanceof JsonField) {
      return style.text
        ? (value: unknown): string => JSON.stringify(value)
        : TreeLeaves.same
    }

    if (FallbackField.is(field)) {
      return TreeWriter.plain(field.inner, style, resolve)
    }

    if (TransformField.is(field)) {
      const inner = TreeWriter.plain(field.inner, style, resolve)
      const encode = field.encode
      return (value: unknown): unknown => inner(encode(value))
    }

    throw new Error('Field has no text form')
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
