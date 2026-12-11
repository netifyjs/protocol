import type { FallbackField } from '../fallback/index.ts'
import type { OptionalField } from '../optional/index.ts'
import { Rules, type Rule } from '../rule/index.ts'
import type { TransformField, TransformOptions } from '../transform/index.ts'

/**
 * Factory hooks registered by wrapper field modules for fluent modifiers
 */
type WrapperFactories = {
  /**
   * Wraps a field in OptionalField
   * @param inner underlying field
   */
  optional: (<T>(inner: FieldType<T>) => OptionalField<T>) | null

  /**
   * Wraps a field in FallbackField
   * @param inner underlying field
   * @param value fallback value
   */
  fallback: (<T>(inner: FieldType<T>, value: T) => FallbackField<T>) | null

  /**
   * Wraps a field in TransformField
   * @param inner underlying wire field
   * @param options encode and decode callbacks
   */
  transform:
    | (<W, T>(
        inner: FieldType<W>,
        options: TransformOptions<W, T>,
      ) => TransformField<W, T>)
    | null
}

/**
 * Every kind of field a schema can hold
 */
export type FieldKind =
  | 'int8'
  | 'uint8'
  | 'int16'
  | 'uint16'
  | 'int32'
  | 'uint32'
  | 'float32'
  | 'float64'
  | 'quantized'
  | 'varint'
  | 'varuint'
  | 'int64'
  | 'uint64'
  | 'boolean'
  | 'string'
  | 'bytes'
  | 'uuid'
  | 'flags'
  | 'date'
  | 'choice'
  | 'literal'
  | 'list'
  | 'set'
  | 'tuple'
  | 'map'
  | 'union'
  | 'discriminated'
  | 'optional'
  | 'nested'
  | 'json'
  | 'transform'
  | 'default'
  | 'custom'

/**
 * The value type a field holds
 */
export type FieldValue<F> = F extends FieldType<infer T> ? T : never

/**
 * One field of a packet, with what it holds and the rules it follows
 * @class
 */
export abstract class FieldType<T> {
  /**
   * Registered wrapper factories for fluent modifiers
   */
  private static readonly wrappers: WrapperFactories = {
    optional: null,
    fallback: null,
    transform: null,
  }

  /**
   * Registers wrapper constructors for fluent modifiers
   * @param factories optional, fallback and transform builders
   */
  public static registerWrappers(factories: Partial<WrapperFactories>): void {
    if (factories.optional !== undefined) {
      FieldType.wrappers.optional = factories.optional
    }

    if (factories.fallback !== undefined) {
      FieldType.wrappers.fallback = factories.fallback
    }

    if (factories.transform !== undefined) {
      FieldType.wrappers.transform = factories.transform
    }
  }

  /**
   * What sort of value it holds
   */
  public readonly kind: FieldKind

  /**
   * Extra rules added with check
   */
  public readonly rules: readonly Rule<never>[]

  /**
   * @param kind what sort of value it holds
   * @param rules extra rules on top of its own
   */
  protected constructor(kind: FieldKind, rules: readonly Rule<never>[]) {
    this.kind = kind
    this.rules = rules
  }

  /**
   * Whether values need checking past what their encoding already ensures
   */
  public get ruled(): boolean {
    return this.rules.length > 0 || this.limited()
  }

  /**
   * Why a value isn't fit for this field, or null
   * @param value what a packet holds or a peer sent
   */
  public refusal(value: unknown): string | null {
    return this.fault(value) ?? this.breach(value)
  }

  /**
   * The first extra rule a value that fits the field breaks, or null
   * @param value a value of the field's type
   */
  public breach(value: unknown): string | null {
    return this.rules.length === 0 ? null : Rules.breach(this.rules, value)
  }

  /**
   * Whether a value is fit for this field
   * @param value what a packet holds or a peer sent
   */
  public accepts(value: unknown): value is T {
    return this.refusal(value) === null
  }

  /**
   * The same field with one more rule
   * @param rule a test giving the reason, or a Standard Schema like zod
   */
  public check(rule: Rule<T>): this {
    return this.rebuild([...this.rules, rule]) as this
  }

  /**
   * Wraps this field so it accepts null and may be omitted on text wires
   */
  public optional(): OptionalField<T> {
    const build = FieldType.wrappers.optional
    if (build === null) throw new Error('Optional field is unavailable')

    return build<T>(this)
  }

  /**
   * Wraps this field with a fallback value for omitted inputs
   * @param value fallback value
   */
  public default(value: T): FallbackField<T> {
    const build = FieldType.wrappers.fallback
    if (build === null) throw new Error('Default field is unavailable')

    return build<T>(this, value)
  }

  /**
   * Wraps this field so wire values convert to another representation
   * @param options decode and encode functions
   */
  public transform<R>(options: TransformOptions<T, R>): FieldType<R> {
    const build = FieldType.wrappers.transform
    if (build === null) throw new Error('Transform field is unavailable')

    return build<T, R>(this, options)
  }

  /**
   * Why a value doesn't fit the field's type and limits, or null
   * @param value what a packet holds or a peer sent
   */
  protected abstract fault(value: unknown): string | null

  /**
   * Whether its own limits need checking on the wire
   */
  protected abstract limited(): boolean

  /**
   * A copy of the field with these rules
   * @param rules every extra rule
   */
  protected abstract rebuild(rules: readonly Rule<never>[]): FieldType<T>
}
