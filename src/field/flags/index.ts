import { Compiled } from '../../format/compiled/index.ts'
import { FieldType } from '../base/type/index.ts'
import type { Rule } from '../rule/type/index.ts'

/**
 * Named boolean flag map held by a FlagsField
 */
export type FlagMap<T extends string> = Readonly<Record<T, boolean>>

/**
 * Packs a flag map into a bitmask, or -1 if invalid
 */
type FlagPacker = (value: unknown) => number

/**
 * Unpacks a bitmask into a monomorphic flag map
 */
type FlagUnpacker<T extends string> = (mask: number) => FlagMap<T>

/**
 * Up to 32 named boolean flags packed into a 1, 2 or 4 byte bitmask on binary wires
 * @class
 */
export class FlagsField<T extends string> extends FieldType<FlagMap<T>> {
  /**
   * Reserved property names rejected as flag names
   */
  private static readonly forbidden: ReadonlySet<string> = new Set<string>([
    '__proto__',
    'constructor',
    'prototype',
  ])

  /**
   * Flag names in bit order, bit 0 first
   */
  public readonly names: readonly T[]

  /**
   * Bitmask covering every declared flag bit
   */
  public readonly validMask: number

  /**
   * Bytes the bitmask takes on binary wires
   */
  public readonly width: 1 | 2 | 4

  /**
   * Compiled packer from flag map to bitmask, or -1 on bad input
   */
  private readonly packer: FlagPacker

  /**
   * Compiled unpacker from bitmask to flag map
   */
  private readonly unpacker: FlagUnpacker<T>

  /**
   * @param names flag names in bit order, 1 to 32 entries
   * @param rules extra rules on top of its own
   */
  public constructor(names: readonly T[], rules: readonly Rule<never>[] = []) {
    super('flags', rules)

    const reason = FlagsField.validateNames(names)
    if (reason !== null) throw new Error(reason)

    this.names = [...names]
    this.width = names.length <= 8 ? 1 : names.length <= 16 ? 2 : 4
    this.validMask =
      names.length === 32 ? 0xffffffff : ((1 << names.length) - 1) >>> 0
    this.packer = FlagsField.compilePacker(this.names)
    this.unpacker = FlagsField.compileUnpacker<T>(this.names)
  }

  /**
   * Whether a field is a FlagsField of any names
   * @param field any field
   */
  public static is(field: FieldType<unknown>): field is FlagsField<string> {
    return field instanceof FlagsField
  }

  /**
   * Packs a flag map into an unsigned bitmask, or -1 if the value is invalid
   * @param value flag map to pack
   */
  public pack(value: unknown): number {
    return this.packer(value)
  }

  /**
   * Unpacks a validated bitmask into a flag map
   * @param mask unsigned bitmask
   */
  public unpack(mask: number): FlagMap<T> {
    return this.unpacker(mask)
  }

  /**
   * Whether a raw bitmask carries only declared flag bits
   * @param mask unsigned integer off the wire
   */
  public acceptsMask(mask: number): boolean {
    if (!Number.isInteger(mask) || mask < 0 || mask > 0xffffffff) return false

    return ((mask >>> 0) & ~this.validMask) === 0
  }

  /**
   * Unused high bits must be rejected on decode
   */
  protected limited(): boolean {
    return true
  }

  /**
   * Why a value doesn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  protected fault(value: unknown): string | null {
    return this.packer(value) < 0 ? 'Flags are invalid' : null
  }

  /**
   * A copy with these rules
   * @param rules every extra rule
   */
  protected rebuild(rules: readonly Rule<never>[]): FlagsField<T> {
    return new FlagsField<T>(this.names, rules)
  }

  /**
   * Why a flag list can't be used, or null
   * @param names flag names asked for
   */
  private static validateNames(names: readonly string[]): string | null {
    if (names.length === 0 || names.length > 32) return 'Flags are invalid'

    const seen = new Set<string>()
    for (const name of names) {
      if (name.length === 0 || FlagsField.forbidden.has(name)) {
        return 'Flag is invalid'
      }

      if (seen.has(name)) return 'Flag is repeated'
      seen.add(name)
    }

    return null
  }

  /**
   * Compiles an unrolled validator and bitmask packer
   * @param names declared flag names in bit order
   */
  private static compilePacker(names: readonly string[]): FlagPacker {
    const isBun =
      typeof (globalThis as { readonly Bun?: unknown }).Bun !== 'undefined'
    const lines: string[] = [
      "if (typeof value !== 'object' || value === null || Array.isArray(value)) return -1",
      'const proto = Object.getPrototypeOf(value)',
      'if (proto !== Object.prototype && proto !== null) return -1',
      ...(isBun
        ? [
            `if (Object.keys(value).length !== ${String(names.length)}) return -1`,
          ]
        : [
            'let n = 0',
            'for (const _ in value) n += 1',
            `if (n !== ${String(names.length)}) return -1`,
          ]),
      'let mask = 0',
    ]

    for (let index = 0; index < names.length; index++) {
      const name = names[index]
      if (name === undefined) continue

      const key = Compiled.key(name)
      const bit = String((1 << index) >>> 0)
      lines.push(
        `const f${String(index)} = Object.hasOwn(value, ${key}) ? value[${key}] : undefined`,
        `if (typeof f${String(index)} !== 'boolean') return -1`,
        `if (f${String(index)}) mask = (mask | ${bit}) >>> 0`,
      )
    }

    lines.push('return mask')
    const built = Compiled.tryBuild<FlagPacker>(
      [],
      [],
      ['return function pack(value) {', ...lines, '}'].join('\n'),
    )
    if (built !== null) return built

    const count = names.length
    return (value: unknown): number => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return -1
      }

      const proto: unknown = Object.getPrototypeOf(value)
      if (proto !== Object.prototype && proto !== null) return -1
      let total = 0
      for (const key in value) {
        if (Object.hasOwn(value, key)) total += 1
      }

      if (total !== count) return -1

      const record = value as Readonly<Record<string, unknown>>
      let mask = 0
      for (let index = 0; index < count; index++) {
        const name = names[index]
        if (name === undefined) continue

        const entry = Object.hasOwn(record, name) ? record[name] : undefined
        if (typeof entry !== 'boolean') return -1
        if (entry) mask = (mask | ((1 << index) >>> 0)) >>> 0
      }

      return mask
    }
  }

  /**
   * Compiles an unrolled bitmask unpacker returning a monomorphic object
   * @param names declared flag names in bit order
   */
  private static compileUnpacker<T extends string>(
    names: readonly T[],
  ): FlagUnpacker<T> {
    const props = names.map((name: T, index: number): string => {
      const bit = String((1 << index) >>> 0)
      return `${Compiled.key(name)}: ((mask & ${bit}) !== 0)`
    })
    const built = Compiled.tryBuild<FlagUnpacker<T>>(
      [],
      [],
      `return function unpack(mask) { return { ${props.join(', ')} } }`,
    )
    if (built !== null) return built

    const count = names.length
    return (mask: number): FlagMap<T> => {
      const target: Record<string, boolean> = {}
      for (let index = 0; index < count; index++) {
        const name = names[index]
        if (name === undefined) continue

        target[name] = (mask & ((1 << index) >>> 0)) !== 0
      }

      return target as FlagMap<T>
    }
  }
}
