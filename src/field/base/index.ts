import { Rules, type Rule } from '../rule/index.ts'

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
  | 'choice'
  | 'literal'
  | 'list'
  | 'tuple'
  | 'map'
  | 'union'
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
