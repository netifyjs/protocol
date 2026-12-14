import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import type { FieldType } from '../../field/base/index.ts'
import { BytesField } from '../../field/bytes/index.ts'
import { ChoiceField } from '../../field/choice/index.ts'
import { LiteralField } from '../../field/literal/index.ts'
import { NestedField } from '../../field/nested/index.ts'
import { TransformField } from '../../field/transform/index.ts'
import type { UnionField } from '../../field/union/index.ts'
import type { SchemaEntry } from '../../schema/index.ts'
import { TreeLeaves } from '../leaves/index.ts'
import type { TreeRead } from '../read/index.ts'
import type { TreeStyle } from '../style/index.ts'
import { TreeTag } from '../tag/index.ts'
import type { TreeWrite } from '../write/index.ts'

/**
 * The literal field that tells a union's packets apart
 */
type Discriminator = {
  /**
   * Its name in every packet
   */
  readonly key: string

  /**
   * Each packet by its value
   */
  readonly members: ReadonlyMap<unknown, NestedField<unknown>>
}

/**
 * Tries a plain value as one union member, giving its value or a miss
 */
type Probe = (raw: unknown) => unknown

/**
 * Compiles a reader for a union member
 */
type BuildRead = (field: FieldType<unknown>, style: TreeStyle) => TreeRead

/**
 * Compiles a writer for a union member
 */
type BuildWrite = (field: FieldType<unknown>, style: TreeStyle) => TreeWrite

/**
 * Readers and writers for tagged and untagged union fields
 * @class
 */
export class TreeUnions {
  /**
   * What a probe gives for a value its member doesn't read
   */
  private static readonly miss: unique symbol = Symbol('miss')

  /**
   * Reads a union whose value says which member it is
   * @param field what it holds
   * @param style how leaves look
   * @param buildRead compiles a checked member reader
   */
  public static tagReader(
    field: UnionField<unknown>,
    style: TreeStyle,
    buildRead: BuildRead,
  ): TreeRead {
    const members = field.members.map((member: FieldType<unknown>): TreeRead =>
      buildRead(member, style),
    )

    return (raw: unknown): unknown => {
      const member = raw instanceof TreeTag ? members[raw.index] : undefined
      if (member === undefined || !(raw instanceof TreeTag)) {
        throw new DecoderError('Union is invalid')
      }

      return member(raw.value)
    }
  }

  /**
   * Reads a union by the shape of its value
   * @param field what it holds
   * @param style how leaves look
   * @param buildRead compiles a checked member reader
   * @param buildPlainRead compiles an unchecked member reader
   */
  public static unionReader(
    field: UnionField<unknown>,
    style: TreeStyle,
    buildRead: BuildRead,
    buildPlainRead: BuildRead,
  ): TreeRead {
    const lists: TreeRead[] = []
    const objects: FieldType<unknown>[] = []
    const scalars: FieldType<unknown>[] = []

    for (const member of field.members) {
      const kind = TransformField.wire(member).kind
      if (
        kind === 'nested' ||
        kind === 'map' ||
        kind === 'discriminated' ||
        (kind === 'flags' && !style.bytes)
      ) {
        objects.push(member)
        continue
      }

      if (kind === 'list' || kind === 'tuple' || kind === 'set') {
        lists.push(buildRead(member, style))
      } else {
        scalars.push(member)
      }
    }

    if (lists.length > 1) throw new Error('Union is ambiguous')

    const list = lists[0] ?? null
    const object = TreeUnions.objectReader(objects, style, buildRead)
    const scalar = TreeUnions.scalarReader(
      scalars,
      style,
      buildRead,
      buildPlainRead,
    )

    return (raw: unknown): unknown => {
      if (Array.isArray(raw)) {
        if (list === null) throw new DecoderError('Value matches no member')
        return list(raw)
      }

      if (TreeLeaves.plain(raw)) {
        if (object === null) throw new DecoderError('Value matches no member')
        return object(raw)
      }

      return scalar(raw)
    }
  }

  /**
   * Writes the member a value fits, tagged on text wires
   * @param field what it holds
   * @param style how leaves look
   * @param buildPlainWrite compiles an unchecked member writer
   */
  public static unionWriter(
    field: UnionField<unknown>,
    style: TreeStyle,
    buildPlainWrite: BuildWrite,
  ): TreeWrite {
    const members = field.members.map((member: FieldType<unknown>): TreeWrite =>
      buildPlainWrite(member, style),
    )

    return (value: unknown): unknown => {
      const index = field.pick(value)
      const member = members[index]
      if (member === undefined) {
        throw new EncoderError('Value matches no member')
      }

      return style.text ? TreeTag.of(index, member(value)) : member(value)
    }
  }

  /**
   * Reads whichever scalar member takes a value first, looking literals and choices up directly
   * @param members the members that aren't lists or objects
   * @param style how leaves look
   * @param buildRead compiles a checked member reader
   * @param buildPlainRead compiles an unchecked member reader
   */
  private static scalarReader(
    members: readonly FieldType<unknown>[],
    style: TreeStyle,
    buildRead: BuildRead,
    buildPlainRead: BuildRead,
  ): TreeRead {
    const probes = members.map((member: FieldType<unknown>): Probe =>
      TreeUnions.probe(member, style, buildRead, buildPlainRead),
    )
    const keyed = new Map<unknown, Probe>()
    const open: Probe[] = []

    for (let index = 0; index < members.length; index++) {
      const member = members[index]
      const probe = probes[index]
      if (member === undefined || probe === undefined) continue

      const values = TreeUnions.values(member)
      if (values === null) {
        open.push(probe)
        continue
      }

      for (const value of values) {
        const first = probes.find(
          (each: Probe): boolean => each(value) !== TreeUnions.miss,
        )
        if (first !== undefined && !keyed.has(value)) keyed.set(value, first)
      }
    }

    return (raw: unknown): unknown => {
      const direct = keyed.get(raw)
      const value =
        direct === undefined ? TreeUnions.first(open, raw) : direct(raw)
      if (value === TreeUnions.miss) {
        throw new DecoderError('Value matches no member')
      }

      return value
    }
  }

  /**
   * The value the first probe reads, or a miss
   * @param probes members in order
   * @param raw what the wire carried
   */
  private static first(probes: readonly Probe[], raw: unknown): unknown {
    for (const probe of probes) {
      const value = probe(raw)
      if (value !== TreeUnions.miss) return value
    }

    return TreeUnions.miss
  }

  /**
   * Every value a literal or choice member can hold, or null for others
   * @param member a scalar union member
   */
  private static values(member: FieldType<unknown>): readonly unknown[] | null {
    if (member instanceof LiteralField) return [member.value as unknown]
    if (ChoiceField.is(member)) return member.names

    return null
  }

  /**
   * Tries a value as one member, checking it without throwing where it can
   * @param member a scalar union member
   * @param style how leaves look
   * @param buildRead compiles a checked member reader
   * @param buildPlainRead compiles an unchecked member reader
   */
  private static probe(
    member: FieldType<unknown>,
    style: TreeStyle,
    buildRead: BuildRead,
    buildPlainRead: BuildRead,
  ): Probe {
    if (
      member.kind === 'transform' ||
      member.kind === 'custom' ||
      member.kind === 'flags' ||
      member.kind === 'date' ||
      member instanceof BytesField
    ) {
      const read = buildRead(member, style)
      return (raw: unknown): unknown => {
        try {
          return read(raw)
        } catch (error) {
          if (error instanceof DecoderError) return TreeUnions.miss
          throw error
        }
      }
    }

    const plain = buildPlainRead(member, style)
    return (raw: unknown): unknown => {
      const value = plain(raw)
      return member.refusal(value) === null ? value : TreeUnions.miss
    }
  }

  /**
   * Reads whichever object member a raw object is, or null for none
   * @param members the members held as objects
   * @param style how leaves look
   * @param buildRead compiles a checked member reader
   */
  private static objectReader(
    members: readonly FieldType<unknown>[],
    style: TreeStyle,
    buildRead: BuildRead,
  ): TreeRead | null {
    const only = members.length === 1 ? members[0] : undefined
    if (only !== undefined) return buildRead(only, style)
    if (members.length === 0) return null

    const nested = members.filter(
      (member: FieldType<unknown>): member is NestedField<unknown> =>
        member instanceof NestedField,
    )
    if (nested.length !== members.length) throw new Error('Union is ambiguous')

    const tag = TreeUnions.discriminator(nested)
    if (tag === null) throw new Error('Union is ambiguous')

    const readers = new Map<unknown, TreeRead>()
    for (const [value, member] of tag.members) {
      readers.set(value, buildRead(member, style))
    }

    return (raw: unknown): unknown => {
      const read = readers.get((raw as Record<string, unknown>)[tag.key])
      if (read === undefined) throw new DecoderError('Value matches no member')

      return read(raw)
    }
  }

  /**
   * A literal field every packet has under one name with its own value, or null
   * @param members packets a union can be
   */
  private static discriminator(
    members: readonly NestedField<unknown>[],
  ): Discriminator | null {
    const first = members[0]
    if (first === undefined) return null

    for (const entry of first.type.schema.entries) {
      if (!(entry.field instanceof LiteralField)) continue

      const found = new Map<unknown, NestedField<unknown>>()
      for (const member of members) {
        const field = member.type.schema.entries.find(
          (each: SchemaEntry): boolean => each.name === entry.name,
        )?.field
        if (!(field instanceof LiteralField)) break

        found.set(field.value, member)
      }

      if (found.size === members.length) {
        return { key: entry.name, members: found }
      }
    }

    return null
  }
}
