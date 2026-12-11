import type { SchemaType } from '../../schema/index.ts'
import type { FieldType, FieldValue } from '../base/index.ts'
import { BigIntField, type BigIntOptions } from '../bigint/index.ts'
import { BooleanField } from '../boolean/index.ts'
import { BytesField, type BytesOptions } from '../bytes/index.ts'
import { ChoiceField } from '../choice/index.ts'
import { CustomField, type CustomOptions } from '../custom/index.ts'
import { DateField, type DateOptions } from '../date/index.ts'
import {
  DiscriminatedField,
  type DiscriminatedVariants,
} from '../discriminated/index.ts'
import { FallbackField } from '../fallback/index.ts'
import { FlagsField } from '../flags/index.ts'
import { JsonField, type JsonLimits } from '../json/index.ts'
import { ListField, type ListOptions } from '../list/index.ts'
import { LiteralField, type LiteralValue } from '../literal/index.ts'
import { MapField, type MapOptions } from '../map/index.ts'
import { NestedField } from '../nested/index.ts'
import { NumberField, type NumberOptions } from '../number/index.ts'
import { OptionalField } from '../optional/index.ts'
import { QuantizedField, type QuantizedOptions } from '../quantized/index.ts'
import { SetField, type SetOptions } from '../set/index.ts'
import { TextField, type TextOptions } from '../text/index.ts'
import { TransformField, type TransformOptions } from '../transform/index.ts'
import { TupleField } from '../tuple/index.ts'
import { UnionField } from '../union/index.ts'
import { UuidField } from '../uuid/index.ts'

/**
 * Builds the fields a packet schema is made of
 * @class
 */
export class Field {
  /**
   * Only static builders
   */
  private constructor() {
    return
  }

  /**
   * A signed byte
   * @param options limits on the value
   */
  public static int8(options: NumberOptions = {}): NumberField {
    return new NumberField('int8', options)
  }

  /**
   * An unsigned byte
   * @param options limits on the value
   */
  public static uint8(options: NumberOptions = {}): NumberField {
    return new NumberField('uint8', options)
  }

  /**
   * A signed 16 bit number
   * @param options limits on the value
   */
  public static int16(options: NumberOptions = {}): NumberField {
    return new NumberField('int16', options)
  }

  /**
   * An unsigned 16 bit number
   * @param options limits on the value
   */
  public static uint16(options: NumberOptions = {}): NumberField {
    return new NumberField('uint16', options)
  }

  /**
   * A signed 32 bit number
   * @param options limits on the value
   */
  public static int32(options: NumberOptions = {}): NumberField {
    return new NumberField('int32', options)
  }

  /**
   * An unsigned 32 bit number
   * @param options limits on the value
   */
  public static uint32(options: NumberOptions = {}): NumberField {
    return new NumberField('uint32', options)
  }

  /**
   * A 32 bit float
   * @param options limits on the value
   */
  public static float32(options: NumberOptions = {}): NumberField {
    return new NumberField('float32', options)
  }

  /**
   * A 64 bit float
   * @param options limits on the value
   */
  public static float64(options: NumberOptions = {}): NumberField {
    return new NumberField('float64', options)
  }

  /**
   * A float packed into an unsigned integer over a fixed range
   * @param options range and bit precision
   */
  public static quantized(options: QuantizedOptions): QuantizedField {
    return new QuantizedField(options)
  }

  /**
   * A zigzag varint that can go below zero
   * @param options limits on the value
   */
  public static varint(options: NumberOptions = {}): NumberField {
    return new NumberField('varint', options)
  }

  /**
   * A varint from zero up
   * @param options limits on the value
   */
  public static varuint(options: NumberOptions = {}): NumberField {
    return new NumberField('varuint', options)
  }

  /**
   * A signed 64 bit number
   * @param options limits on the value
   */
  public static int64(options: BigIntOptions = {}): BigIntField {
    return new BigIntField(true, options)
  }

  /**
   * An unsigned 64 bit number
   * @param options limits on the value
   */
  public static uint64(options: BigIntOptions = {}): BigIntField {
    return new BigIntField(false, options)
  }

  /**
   * A yes or no
   */
  public static boolean(): BooleanField {
    return new BooleanField()
  }

  /**
   * UTF-8 text
   * @param options length, shape and prefix
   */
  public static string(options: TextOptions = {}): TextField {
    return new TextField(options)
  }

  /**
   * Raw bytes
   * @param options length and prefix
   */
  public static bytes(options: BytesOptions = {}): BytesField {
    return new BytesField(options)
  }

  /**
   * A 128 bit UUID stored as 16 raw bytes on binary wires
   */
  public static uuid(): UuidField {
    return new UuidField()
  }

  /**
   * Up to 32 named boolean flags packed into a 1, 2 or 4 byte bitmask
   * @param names flag names in bit order
   */
  public static flags<const T extends string>(
    names: readonly T[],
  ): FlagsField<T> {
    return new FlagsField<T>(names)
  }

  /**
   * A UTC timestamp stored as 8 byte epoch ms on binary wires
   * @param options earliest and latest bounds
   */
  public static date(options: DateOptions = {}): DateField {
    return new DateField(options)
  }

  /**
   * One of a fixed set of names
   * @param names every name allowed, in wire order
   */
  public static choice<const T extends string>(
    names: readonly T[],
  ): ChoiceField<T> {
    return new ChoiceField<T>(names)
  }

  /**
   * One exact value, like a tag that tells packets apart
   * @param value the only value allowed
   */
  public static literal<const T extends LiteralValue>(
    value: T,
  ): LiteralField<T> {
    return new LiteralField<T>(value)
  }

  /**
   * A run of values of one field
   * @param item what every item is
   * @param options count limits and prefix
   */
  public static list<T>(
    item: FieldType<T>,
    options: ListOptions = {},
  ): ListField<T> {
    return new ListField<T>(item, options)
  }

  /**
   * A deduplicated collection of values held in a Set
   * @param item what every item is
   * @param options count limits and prefix
   */
  public static set<T>(
    item: FieldType<T>,
    options: SetOptions = {},
  ): SetField<T> {
    return new SetField<T>(item, options)
  }

  /**
   * A fixed run of values with a field for each position
   * @param items each position's field, in order
   */
  public static tuple<const M extends readonly FieldType<unknown>[]>(
    items: M,
  ): TupleField<{ readonly [I in keyof M]: FieldValue<M[I]> }> {
    return new TupleField<{ readonly [I in keyof M]: FieldValue<M[I]> }>(items)
  }

  /**
   * Keys and values held in a Map
   * @param key what every key is
   * @param value what every value is
   * @param options count limits and prefix
   */
  public static map<K, V>(
    key: FieldType<K>,
    value: FieldType<V>,
    options: MapOptions = {},
  ): MapField<K, V> {
    return new MapField<K, V>(key, value, options)
  }

  /**
   * Any one of several fields
   * @param members every field it can be, in wire order
   */
  public static union<const M extends readonly FieldType<unknown>[]>(
    members: M,
  ): UnionField<FieldValue<M[number]>> {
    return new UnionField<FieldValue<M[number]>>(members)
  }

  /**
   * A tagged union of packet classes with O(1) dispatch
   * @param tag property name carrying the variant name on named wires
   * @param variants map of tag names to packet classes
   */
  public static discriminated<const V extends DiscriminatedVariants>(
    tag: string,
    variants: V,
  ): DiscriminatedField<V> {
    return new DiscriminatedField<V>(tag, variants)
  }

  /**
   * Any JSON value, for data with no fixed shape
   * @param limits nesting and prefix
   */
  public static json(limits: JsonLimits = {}): JsonField {
    return new JsonField(limits)
  }

  /**
   * A field that can be null
   * @param inner what it holds otherwise
   */
  public static optional<T>(inner: FieldType<T>): OptionalField<T> {
    return new OptionalField<T>(inner)
  }

  /**
   * A field with a fallback for packets that skip it
   * @param inner what it holds
   * @param value what it falls back on
   */
  public static default<T>(inner: FieldType<T>, value: T): FallbackField<T> {
    return new FallbackField<T>(inner, value)
  }

  /**
   * A field sent as one value and held as another
   * @param inner what goes on the wire
   * @param options how values turn into each other
   */
  public static transform<W, T>(
    inner: FieldType<W>,
    options: TransformOptions<W, T>,
  ): TransformField<W, T> {
    return new TransformField<W, T>(inner, options)
  }

  /**
   * Another packet inside this one
   * @param type its packet class
   */
  public static packet<P>(type: SchemaType<P>): NestedField<P> {
    return new NestedField<P>(type)
  }

  /**
   * A field you read and write yourself
   * @param options how it's read, written and checked
   */
  public static custom<T>(options: CustomOptions<T>): CustomField<T> {
    return new CustomField<T>(options)
  }
}
