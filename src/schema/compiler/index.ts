import { Compiled } from '../../format/compiled/index.ts'
import { FallbackField } from '../../field/fallback/index.ts'
import type { SchemaCheck } from '../check/index.ts'
import type { SchemaEntry } from '../layout/index.ts'
import type { SchemaFill } from '../fill/index.ts'

/**
 * Builds specialised fill and validation functions for schema entries
 * @class
 */
export class SchemaCompiler {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Builds a fill function that copies values and evaluates defaults
   * @param entries fields in wire order
   */
  public static filler(entries: readonly SchemaEntry[]): SchemaFill {
    const steps = entries.map((entry: SchemaEntry, index: number): string => {
      const key = Compiled.key(entry.name)
      const value = `v${String(index)}`
      return FallbackField.is(entry.field)
        ? `const ${value} = hasOwn(v, ${key}) ? v[${key}] : undefined\nt[${key}] = ${value} === undefined ? f${String(index)}.fresh() : ${value}`
        : `t[${key}] = hasOwn(v, ${key}) ? v[${key}] : undefined`
    })

    const built = Compiled.tryBuild<SchemaFill>(
      [
        'hasOwn',
        ...entries.map(
          (_entry: SchemaEntry, index: number): string => `f${String(index)}`,
        ),
      ],
      [
        Object.hasOwn,
        ...entries.map((entry: SchemaEntry): unknown => entry.field),
      ],
      `return function fill(t, v) {\n${steps.join('\n')}\n}`,
    )
    if (built !== null) return built

    return (
      target: object,
      values: Readonly<Record<string, unknown>>,
    ): void => {
      const record = target as Record<string, unknown>
      for (const entry of entries) {
        const value = Object.hasOwn(values, entry.name)
          ? values[entry.name]
          : undefined
        record[entry.name] =
          value === undefined && FallbackField.is(entry.field)
            ? entry.field.fresh()
            : value
      }
    }
  }

  /**
   * Builds a field validator that inspects own properties
   * @param entries fields in wire order
   */
  public static checker(entries: readonly SchemaEntry[]): SchemaCheck {
    if (entries.length === 0) return (): string | null => null

    const steps = entries.map((entry: SchemaEntry, index: number): string => {
      const key = Compiled.key(entry.name)
      const result = `r${String(index)}`
      return (
        `const ${result} = f${String(index)}.refusal(hasOwn(p, ${key}) ? p[${key}] : undefined)\n` +
        `if (${result} !== null) return ${result}`
      )
    })

    const built = Compiled.tryBuild<SchemaCheck>(
      [
        'hasOwn',
        ...entries.map(
          (_entry: SchemaEntry, index: number): string => `f${String(index)}`,
        ),
      ],
      [
        Object.hasOwn,
        ...entries.map((entry: SchemaEntry): unknown => entry.field),
      ],
      `return function check(p) {\n${steps.join('\n')}\nreturn null\n}`,
    )
    if (built !== null) return built

    return (packet: object): string | null => {
      const record = packet as Readonly<Record<string, unknown>>
      for (const entry of entries) {
        const value = Object.hasOwn(record, entry.name)
          ? record[entry.name]
          : undefined
        const reason = entry.field.refusal(value)
        if (reason !== null) return reason
      }

      return null
    }
  }
}
