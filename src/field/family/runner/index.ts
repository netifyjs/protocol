import type { FieldKind, FieldType } from '../../base/index.ts'
import type { FamilyMembers } from '../members/index.ts'
import type { FamilyTable } from '../table/index.ts'

/**
 * Finds what a table has for a field
 * @class
 */
export class FieldFamily {
  /**
   * Family of every kind of field
   */
  private static readonly kinds: Readonly<
    Record<FieldKind, keyof FamilyMembers>
  > = {
    int8: 'number',
    uint8: 'number',
    int16: 'number',
    uint16: 'number',
    int32: 'number',
    uint32: 'number',
    float32: 'number',
    float64: 'number',
    varint: 'number',
    varuint: 'number',
    quantized: 'quantized',
    int64: 'bigint',
    uint64: 'bigint',
    boolean: 'boolean',
    string: 'text',
    bytes: 'bytes',
    uuid: 'uuid',
    flags: 'flags',
    date: 'date',
    choice: 'choice',
    literal: 'literal',
    list: 'list',
    set: 'set',
    tuple: 'tuple',
    map: 'map',
    union: 'union',
    discriminated: 'discriminated',
    optional: 'optional',
    nested: 'nested',
    json: 'json',
    transform: 'transform',
    default: 'fallback',
    custom: 'custom',
  }

  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Family a field belongs to
   * @param field any field
   */
  public static of(field: FieldType<unknown>): keyof FamilyMembers {
    return FieldFamily.kinds[field.kind]
  }

  /**
   * Runs a table's entry for a field
   * @param table something to run for every family
   * @param field any field
   * @param rest whatever the entry takes after the field
   */
  public static run<Rest extends readonly unknown[], Result>(
    table: FamilyTable<Rest, Result>,
    field: FieldType<unknown>,
    ...rest: Rest
  ): Result {
    const entry = table[FieldFamily.of(field)] as (
      field: FieldType<unknown>,
      ...rest: Rest
    ) => Result

    return entry(field, ...rest)
  }
}
