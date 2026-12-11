import type { SchemaEntry, SchemaType } from '../../schema/index.ts'
import { FieldType } from '../base/index.ts'
import type { Rule } from '../rule/index.ts'

/**
 * Mapping of wire tag names to packet classes
 */
export type DiscriminatedVariants = Readonly<Record<string, SchemaType<object>>>

/**
 * Packet instance union for a discriminated field's variants
 */
export type DiscriminatedValue<V extends DiscriminatedVariants> =
  V[keyof V] extends SchemaType<infer P> ? P : never

/**
 * One resolved variant of a discriminated field
 */
export type DiscriminatedEntry = {
  /**
   * Wire tag name on text and MessagePack wires
   */
  readonly name: string

  /**
   * Wire index on binary wires
   */
  readonly index: number

  /**
   * Packet class for this variant
   */
  readonly type: SchemaType<object>
}

/**
 * Tagged union of packet classes with O(1) dispatch on every wire format
 * @class
 */
export class DiscriminatedField<
  V extends DiscriminatedVariants,
> extends FieldType<DiscriminatedValue<V>> {
  /**
   * Reserved property names rejected as tags or variant names
   */
  private static readonly forbidden: ReadonlySet<string> = new Set<string>([
    '__proto__',
    'constructor',
    'prototype',
  ])

  /**
   * Property name carrying the variant name on text and MessagePack wires
   */
  public readonly tag: string

  /**
   * Variants in wire order
   */
  public readonly entries: readonly DiscriminatedEntry[]

  /**
   * Original variant map
   */
  public readonly variants: V

  /**
   * O(1) variant lookup by tag name
   */
  private readonly byName: ReadonlyMap<string, DiscriminatedEntry>

  /**
   * O(1) variant lookup by packet class constructor
   */
  private readonly byType: ReadonlyMap<unknown, DiscriminatedEntry>

  /**
   * @param tag property name carrying the variant tag on named wires
   * @param variants map of tag names to packet classes
   * @param rules extra rules on top of its own
   */
  public constructor(
    tag: string,
    variants: V,
    rules: readonly Rule<never>[] = [],
  ) {
    super('discriminated', rules)

    const built = DiscriminatedField.buildEntries(tag, variants)
    this.tag = tag
    this.variants = variants
    this.entries = built.entries
    this.byName = built.byName
    this.byType = built.byType
  }

  /**
   * Whether a field is a DiscriminatedField of any variants
   * @param field any field
   */
  public static is(
    field: FieldType<unknown>,
  ): field is DiscriminatedField<DiscriminatedVariants> {
    return field instanceof DiscriminatedField
  }

  /**
   * Variant entry for a wire tag name, or null
   * @param name variant tag name
   */
  public named(name: string): DiscriminatedEntry | null {
    return this.byName.get(name) ?? null
  }

  /**
   * Variant entry for a packet instance, or null
   * @param value candidate packet instance
   */
  public of(value: unknown): DiscriminatedEntry | null {
    if (typeof value !== 'object' || value === null) return null

    return this.byType.get(value.constructor) ?? null
  }

  /**
   * Variant schemas check their own fields
   */
  protected limited(): boolean {
    return true
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    const entry = this.of(value)
    if (entry === null) return 'Variant is unknown'

    return entry.type.schema.refusal(value)
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): DiscriminatedField<V> {
    return new DiscriminatedField<V>(this.tag, this.variants, rules)
  }

  /**
   * Validates the tag and variants and builds the O(1) lookup tables
   * @param tag property name carrying the variant tag
   * @param variants map of tag names to packet classes
   */
  private static buildEntries(
    tag: string,
    variants: DiscriminatedVariants,
  ): {
    readonly entries: readonly DiscriminatedEntry[]
    readonly byName: ReadonlyMap<string, DiscriminatedEntry>
    readonly byType: ReadonlyMap<unknown, DiscriminatedEntry>
  } {
    if (tag.length === 0 || DiscriminatedField.forbidden.has(tag)) {
      throw new Error('Tag is invalid')
    }

    const keys = Object.keys(variants)
    if (keys.length < 2 || keys.length > 256) {
      throw new Error('Variants are invalid')
    }

    const entries: DiscriminatedEntry[] = []
    const byName = new Map<string, DiscriminatedEntry>()
    const byType = new Map<unknown, DiscriminatedEntry>()
    for (let index = 0; index < keys.length; index++) {
      const name = keys[index]
      if (
        name === undefined ||
        name.length === 0 ||
        DiscriminatedField.forbidden.has(name)
      ) {
        throw new Error('Variant name is invalid')
      }

      const type = variants[name]
      if (type === undefined) throw new Error('Variant is missing')
      if (byType.has(type)) throw new Error('Variant packet is repeated')
      if (
        type.schema.entries.some(
          (entry: SchemaEntry): boolean => entry.name === tag,
        )
      ) {
        throw new Error('Field collides with tag')
      }

      const entry: DiscriminatedEntry = { name, index, type }
      entries.push(entry)
      byName.set(name, entry)
      byType.set(type, entry)
    }

    return { entries, byName, byType }
  }
}
