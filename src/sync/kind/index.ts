import { DecoderError } from '@netifyjs/netify/errors'

import { BrowserBinaryShape } from '../../browser/binary/codec/shape/index.ts'
import type { FieldKind, FieldType } from '../../field/base/index.ts'
import { FallbackField } from '../../field/fallback/index.ts'
import { OptionalField } from '../../field/optional/index.ts'
import { BinaryFieldEncoders } from '../../format/bytes/encoders/index.ts'
import { BinaryFieldInspector } from '../../format/bytes/inspect/index.ts'
import type { Read } from '../../format/bytes/read/index.ts'
import type { ByteReader } from '../../format/bytes/reader/index.ts'
import { BinaryFieldReaders } from '../../format/bytes/readers/index.ts'
import type { BinaryUnit } from '../../format/bytes/unit/index.ts'
import type { Write } from '../../format/bytes/write/index.ts'
import type { ByteWriter } from '../../format/bytes/writer/index.ts'
import { BinaryFieldWriters } from '../../format/bytes/writers/index.ts'
import type { SchemaEntry, SchemaType } from '../../schema/index.ts'
import type { AnyEntity } from '../any/index.ts'
import type { EntityType } from '../entity/index.ts'
import type { EntityRecord } from '../record/index.ts'

/**
 * Entity class both ends know by number
 * @class
 */
export class EntityKind {
  /**
   * Fields whose values can't change once they're set
   */
  private static readonly fixed: ReadonlySet<FieldKind> = new Set<FieldKind>([
    'boolean',
    'choice',
    'float32',
    'float64',
    'int8',
    'int16',
    'int32',
    'int64',
    'literal',
    'quantized',
    'string',
    'uint8',
    'uint16',
    'uint32',
    'uint64',
    'uuid',
    'varint',
    'varuint',
  ])

  /**
   * Number on the wire
   */
  public readonly number: number

  /**
   * The entity class
   */
  public readonly type: EntityType<AnyEntity>

  /**
   * Field names in wire order
   */
  public readonly names: readonly string[]

  /**
   * Reads each field
   */
  private readonly reads: readonly Read[]

  /**
   * Writes each field
   */
  private readonly writes: readonly Write[]

  /**
   * @param number number on the wire
   * @param type the entity class
   */
  public constructor(number: number, type: EntityType<AnyEntity>) {
    const reason = EntityKind.refusal(type)
    if (reason !== null) throw new Error(reason)

    const known = new Map<unknown, BrowserBinaryShape<unknown>>()
    const resolve = (nested: SchemaType<unknown>): BinaryUnit<unknown> =>
      BrowserBinaryShape.of<unknown>(nested, known)
    const { entries } = type.schema

    this.number = number
    this.type = type
    this.names = entries.map((entry): string => entry.name)
    this.reads = entries.map((entry): Read =>
      BinaryFieldReaders.compile(entry.field, resolve),
    )
    this.writes = entries.map(({ field }: SchemaEntry): Write =>
      EntityKind.isFixed(field)
        ? BinaryFieldEncoders.plain(field, resolve)
        : BinaryFieldWriters.compile(field, resolve),
    )
  }

  /**
   * Writes every field
   * @param record the entity's values
   * @param writer where they go
   */
  public writeAll(record: EntityRecord, writer: ByteWriter): void {
    const { values } = record
    for (let index = 0; index < this.writes.length; index++) {
      this.writes[index]?.(values[index], writer)
    }
  }

  /**
   * Writes the fields that changed after a tick and says which
   * @param record the entity's values
   * @param since the tick
   * @param writer where they go
   */
  public writeSince(
    record: EntityRecord,
    since: number,
    writer: ByteWriter,
  ): number {
    const { values, changed } = record
    let mask = 0

    for (let index = 0; index < this.writes.length; index++) {
      if ((changed[index] ?? 0) <= since) continue

      mask |= 1 << index
      this.writes[index]?.(values[index], writer)
    }

    return mask >>> 0
  }

  /**
   * Reads every field in wire order
   * @param reader where they come from
   */
  public readAll(reader: ByteReader): unknown[] {
    return this.reads.map((read: Read): unknown => read(reader))
  }

  /**
   * Checks which fields an update has
   * @param mask bit for each field
   */
  public check(mask: number): number {
    if (mask === 0 || mask >= 2 ** this.reads.length) {
      throw new DecoderError('Entity fields are invalid')
    }

    return mask | 0
  }

  /**
   * Reads one field
   * @param index place in wire order
   * @param reader where it comes from
   */
  public readOne(index: number, reader: ByteReader): unknown {
    const read = this.reads[index]
    if (read === undefined) throw new DecoderError('Entity fields are invalid')

    return read(reader)
  }

  /**
   * Reads past an update
   * @param mask bit for each field it has
   * @param reader where it comes from
   */
  public skip(mask: number, reader: ByteReader): void {
    for (let index = 0; index < this.reads.length; index++) {
      if ((mask & (1 << index)) !== 0) this.reads[index]?.(reader)
    }
  }

  /**
   * Builds a client's copy
   * @param values values in wire order
   */
  public build(values: readonly unknown[]): AnyEntity {
    const input: Record<string, unknown> = {}
    for (const [index, name] of this.names.entries()) {
      input[name] = values[index]
    }

    return this.type.from(input)
  }

  /**
   * Whether a field's value stays as it was checked
   * @param field the field
   */
  private static isFixed(field: FieldType<unknown>): boolean {
    if (field instanceof OptionalField || FallbackField.is(field)) {
      return EntityKind.isFixed(field.inner as FieldType<unknown>)
    }

    return EntityKind.fixed.has(field.kind)
  }

  /**
   * Mask with every field in it
   */
  public get whole(): number {
    return (2 ** this.reads.length - 1) | 0
  }

  /**
   * Why an entity can't go on the wire, or null
   * @param type the entity class
   */
  private static refusal(type: EntityType<AnyEntity>): string | null {
    const last = type.schema.entries.at(-1)
    if (last !== undefined && BinaryFieldInspector.rest(last.field)) {
      return 'Bytes need a length'
    }

    return BrowserBinaryShape.refusal(type)
  }
}
