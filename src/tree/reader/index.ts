import { DecoderError } from '@netifyjs/netify/errors'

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
    if (field instanceof NumberField) {
      return style.text ? TreeLeaves.decimalText : TreeLeaves.number
    }

    if (field instanceof QuantizedField) {
      const parse = style.text ? TreeLeaves.decimalText : TreeLeaves.number
      return (raw: unknown): unknown => {
        const parsed = parse(raw)
        if (typeof parsed !== 'number' || !Number.isFinite(parsed)) {
          return parsed
        }

        return field.quantize(parsed)
      }
    }

    if (field instanceof BigIntField) {
      return style.text ? TreeLeaves.wholeText : TreeLeaves.bigint
    }

    if (field instanceof BooleanField) {
      return style.text ? TreeLeaves.flagText : TreeLeaves.same
    }

    if (field instanceof TextField || field instanceof ChoiceField) {
      return TreeLeaves.same
    }

    if (field instanceof BytesField) {
      return style.bytes ? TreeLeaves.same : TreeBytes.reader(field)
    }

    if (field instanceof UuidField) {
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
    }

    if (FlagsField.is(field)) {
      return TreeLeaves.flagsReader(field, style)
    }

    if (field instanceof DateField) {
      return TreeLeaves.dateReader(field, style)
    }

    const buildRead = (each: FieldType<unknown>, next: TreeStyle): TreeRead =>
      TreeReader.read(each, next, resolve)

    if (field instanceof ListField) {
      return TreeContainers.listReader(field, style, buildRead)
    }

    if (field instanceof SetField) {
      return TreeContainers.setReader(field, style, buildRead)
    }

    if (DiscriminatedField.is(field)) {
      return TreeReader.discriminated(field, style, resolve)
    }

    if (field instanceof OptionalField) {
      const inner = TreeReader.read(field.inner, style, resolve)
      return (raw: unknown): unknown =>
        raw === null || raw === undefined ? null : inner(raw)
    }

    if (field instanceof NestedField) {
      const shape = resolve(field.type, style)
      return (raw: unknown): unknown => TreeLeaves.readNested(shape, raw)
    }

    if (field instanceof CustomField && field.options.parse !== undefined) {
      return field.options.parse
    }

    if (field instanceof LiteralField) {
      const value: unknown = field.value
      const text = String(value)
      return style.text
        ? (raw: unknown): unknown => (raw === text ? value : raw)
        : TreeLeaves.same
    }

    if (TupleField.is(field)) {
      return TreeContainers.tupleReader(field, style, buildRead)
    }

    if (field instanceof MapField) {
      return TreeMaps.reader(field, style, buildRead)
    }

    if (field instanceof UnionField) {
      if (style.text) {
        return TreeUnions.tagReader(field, style, buildRead)
      }

      const buildPlain = (
        each: FieldType<unknown>,
        next: TreeStyle,
      ): TreeRead => TreeReader.plain(each, next, resolve)
      return TreeUnions.unionReader(field, style, buildRead, buildPlain)
    }

    if (field instanceof JsonField) {
      return style.text ? TreeLeaves.jsonReader(field.depth) : TreeLeaves.same
    }

    if (FallbackField.is(field)) {
      const inner = TreeReader.read(field.inner, style, resolve)
      return (raw: unknown): unknown =>
        raw === undefined ? field.fresh() : inner(raw)
    }

    if (TransformField.is(field)) {
      return TreeReader.transform(field, style, resolve)
    }

    throw new Error('Field has no text form')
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
