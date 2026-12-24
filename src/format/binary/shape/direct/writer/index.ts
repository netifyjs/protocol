import { ByteBuf, EncoderError, type Endian } from '@netifyjs/netify'

import { Nesting } from '../../../../nesting/index.ts'
import { Compiled } from '../../../../../compiled/index.ts'
import type { FieldType } from '../../../../../field/base/index.ts'
import type { CustomField } from '../../../../../field/custom/index.ts'
import type {
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../../../../field/discriminated/index.ts'
import type { FallbackField } from '../../../../../field/fallback/index.ts'
import {
  type FamilyTable,
  FieldFamily,
} from '../../../../../field/family/index.ts'
import type { JsonField } from '../../../../../field/json/index.ts'
import type { ListField } from '../../../../../field/list/index.ts'
import type { MapField } from '../../../../../field/map/index.ts'
import type { NestedField } from '../../../../../field/nested/index.ts'
import type { OptionalField } from '../../../../../field/optional/index.ts'
import type { SetField } from '../../../../../field/set/index.ts'
import { TextField } from '../../../../../field/text/index.ts'
import type { TransformField } from '../../../../../field/transform/index.ts'
import type { TupleField } from '../../../../../field/tuple/index.ts'
import type { UnionField } from '../../../../../field/union/index.ts'
import { UuidField } from '../../../../../field/uuid/index.ts'
import type { SchemaType } from '../../../../../schema/index.ts'
import type { Stash } from '../../../../stash/index.ts'
import { BinaryCarry } from '../../carry/index.ts'
import { DirectBits } from '../bits/index.ts'
import type { DirectContext } from '../context/index.ts'
import { DirectWriteLeaves } from '../leaves/index.ts'
import { DirectRules } from '../rules/index.ts'
import type { DirectWrite } from '../write/index.ts'

/**
 * Shared pieces assembled for a compiled direct byte writer
 */
type WriteAssembly = {
  /**
   * Compilation state with bound parameters and nested helpers
   */
  readonly context: DirectContext

  /**
   * Initial local variable declarations
   */
  readonly preamble: string[]

  /**
   * Field write statements
   */
  readonly steps: string[]
}

/**
 * Compiles direct framed byte writers for supported binary schemas
 * @class
 */
export class DirectWriteCompiler {
  /**
   * Writes values with nothing inside
   * @param field what it holds
   * @param value variable it goes through
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  private static readonly leaf = (
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DirectContext,
  ): string => DirectWriteLeaves.emit(field, value, tag, context)

  /**
   * How every family is written
   */
  private static readonly table: FamilyTable<
    [string, string, DirectContext],
    string
  > = {
    number: DirectWriteCompiler.leaf,
    quantized: DirectWriteCompiler.leaf,
    bigint: DirectWriteCompiler.leaf,
    boolean: DirectWriteCompiler.leaf,
    text: DirectWriteCompiler.leaf,
    bytes: DirectWriteCompiler.leaf,
    uuid: DirectWriteCompiler.leaf,
    flags: DirectWriteCompiler.leaf,
    date: DirectWriteCompiler.leaf,
    choice: DirectWriteCompiler.leaf,
    literal: DirectWriteCompiler.leaf,
    list: (
      field: ListField<unknown>,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const rules = new DirectRules(field, value, tag, context)
      const itemVar = `li_${tag}`
      const inner = DirectWriteCompiler.emitField(
        field.item,
        itemVar,
        `${tag}_l`,
        context,
      )
      const listChecks = [`!Array.isArray(${value})`]
      if (field.min > 0) {
        listChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        listChecks.push(`${value}.length > ${String(field.max)}`)
      }

      rules.bind()
      const largest = 2 ** (8 * field.prefix) - 1
      return rules.fuse(
        [
          `if (${listChecks.join(' || ')}) throw new Failure(${rules.owner}.refusal(${value}) ?? 'List is invalid')`,
          `if (${value}.length > ${String(largest)}) throw new Failure('Length is too large')`,
          DirectBits.emitPutInteger(
            'at',
            field.prefix,
            `${value}.length`,
            context.little,
          ),
          `at += ${String(field.prefix)}`,
          `for (let idx_${tag} = 0; idx_${tag} < ${value}.length; idx_${tag}++) {`,
          `const ${itemVar} = ${value}[idx_${tag}]`,
          inner,
          '}',
        ].join('\n'),
        '',
      )
    },
    set: (
      field: SetField<unknown>,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const rules = new DirectRules(field, value, tag, context)
      const itemVar = `si_${tag}`
      const inner = DirectWriteCompiler.emitField(
        field.item,
        itemVar,
        `${tag}_s`,
        context,
      )
      const setChecks = [`!(${value} instanceof Set)`]
      if (field.min > 0) setChecks.push(`${value}.size < ${String(field.min)}`)
      if (field.max !== null) {
        setChecks.push(`${value}.size > ${String(field.max)}`)
      }

      rules.bind()
      const largest = 2 ** (8 * field.prefix) - 1
      return rules.fuse(
        `if (${setChecks.join(' || ')}) throw new Failure(${rules.owner}.refusal(${value}) ?? 'Set is invalid')`,
        [
          `if (${value}.size > ${String(largest)}) throw new Failure('Length is too large')`,
          DirectBits.emitPutInteger(
            'at',
            field.prefix,
            `${value}.size`,
            context.little,
          ),
          `at += ${String(field.prefix)}`,
          `for (const ${itemVar} of ${value}) {`,
          inner,
          '}',
        ].join('\n'),
      )
    },
    tuple: (
      field: TupleField<readonly unknown[]>,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const rules = new DirectRules(field, value, tag, context)
      const lines: string[] = [
        `if (!Array.isArray(${value}) || ${value}.length !== ${String(field.items.length)}) throw new Failure('Tuple is invalid')`,
      ]
      for (let index = 0; index < field.items.length; index++) {
        const item = field.items[index]
        if (item === undefined) continue

        const itemVar = `ti_${tag}_${String(index)}`
        const inner = DirectWriteCompiler.emitField(
          item,
          itemVar,
          `${tag}_t${String(index)}`,
          context,
        )
        lines.push(`const ${itemVar} = ${value}[${String(index)}]`)
        if (inner.length > 0) lines.push(inner)
      }

      return rules.fuse(lines.join('\n'), '')
    },
    map: (
      field: MapField<unknown, unknown>,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const rules = new DirectRules(field, value, tag, context)
      const keyVar = `mk_${tag}`
      const itemVar = `mv_${tag}`
      const keyInner = DirectWriteCompiler.emitField(
        field.key,
        keyVar,
        `${tag}_mk`,
        context,
      )
      const valInner = DirectWriteCompiler.emitField(
        field.value,
        itemVar,
        `${tag}_mv`,
        context,
      )
      const mapChecks = [`!(${value} instanceof Map)`]
      if (field.min > 0) mapChecks.push(`${value}.size < ${String(field.min)}`)
      if (field.max !== null) {
        mapChecks.push(`${value}.size > ${String(field.max)}`)
      }

      rules.bind()
      const largest = 2 ** (8 * field.prefix) - 1
      return rules.fuse(
        [
          `if (${mapChecks.join(' || ')}) throw new Failure(${rules.owner}.refusal(${value}) ?? 'Map is invalid')`,
          `if (${value}.size > ${String(largest)}) throw new Failure('Length is too large')`,
          DirectBits.emitPutInteger(
            'at',
            field.prefix,
            `${value}.size`,
            context.little,
          ),
          `at += ${String(field.prefix)}`,
          `for (const [${keyVar}, ${itemVar}] of ${value}) {`,
          `if (${keyVar} === '__proto__') throw new Failure('Key is invalid')`,
          keyInner,
          valInner,
          '}',
        ].join('\n'),
        '',
      )
    },
    union: (
      field: UnionField<unknown>,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const rules = new DirectRules(field, value, tag, context)
      const cases: string[] = []
      for (let index = 0; index < field.members.length; index++) {
        const member = field.members[index]
        if (member === undefined) continue

        const memberCode = DirectWriteCompiler.emitField(
          member,
          value,
          `${tag}_u${String(index)}`,
          context,
        )
        cases.push(`case ${String(index)}: {\n${memberCode}\nbreak\n}`)
      }

      rules.bind()
      const idxVar = `ui_${tag}`
      const lines: string[] = [...rules.lines()]
      lines.push(
        ...(BinaryCarry.field(field)
          ? [`const ${idxVar} = stash[taken++]`]
          : [
              `const ${idxVar} = ${rules.owner}.candidate(${value})`,
              `if (${idxVar} < 0) throw new Failure('Value matches no member')`,
            ]),
        `target[at++] = ${idxVar}`,
        `switch (${idxVar}) {`,
        ...cases,
        '}',
      )
      return lines.join('\n')
    },
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const rules = new DirectRules(field, value, tag, context)
      if (field.entries.length <= 16) {
        const ruleLines = rules.lines()
        const cases: string[] = []
        for (const entry of field.entries) {
          const variantVar = `vt_${tag}_${String(entry.index)}`
          context.parameters.push(variantVar)
          context.values.push(entry.type)
          cases.push(
            `case ${variantVar}: {`,
            ...ruleLines,
            `target[at++] = ${String(entry.index)}`,
            DirectWriteCompiler.emitNested(entry.type, value, context),
            'break',
            '}',
          )
        }

        return [
          `if (typeof ${value} !== 'object' || ${value} === null) throw new Failure('Variant is unknown')`,
          `switch (${value}.constructor) {`,
          ...cases,
          "default: throw new Failure('Variant is unknown')",
          '}',
        ].join('\n')
      }

      const cases: string[] = []
      for (const entry of field.entries) {
        cases.push(
          `case ${String(entry.index)}: {`,
          DirectWriteCompiler.emitNested(entry.type, value, context),
          'break',
          '}',
        )
      }

      rules.bind()
      const entryVar = `de_${tag}`
      return rules.fuse(
        `const ${entryVar} = ${rules.owner}.of(${value})\nif (${entryVar} === null) throw new Failure('Variant is unknown')`,
        [
          `target[at++] = ${entryVar}.index`,
          `switch (${entryVar}.index) {`,
          ...cases,
          '}',
        ].join('\n'),
      )
    },
    optional: (
      field: OptionalField<unknown>,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const rules = new DirectRules(field, value, tag, context)
      const inner = DirectWriteCompiler.emitField(
        field.inner,
        value,
        `${tag}_o`,
        context,
      )
      return rules.fuse(
        `if (${value} === null) { target[at++] = 0 } else {\ntarget[at++] = 1\n${inner}\n}`,
        '',
      )
    },
    nested: (
      field: NestedField<unknown>,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const rules = new DirectRules(field, value, tag, context)
      const lines: string[] = []
      if (field.rules.length > 0) {
        rules.bind()
        lines.push(
          `if (typeof ${value} !== 'object' || ${value} === null) throw new Failure('Packet is invalid')`,
          `const rr_${tag} = ${rules.owner}.breach(${value})`,
          `if (rr_${tag} !== null) throw new Failure(rr_${tag})`,
        )
      }

      lines.push(DirectWriteCompiler.emitNested(field.type, value, context))
      return lines.join('\n')
    },
    json: (
      field: JsonField,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const textVar = `jt_${tag}`
      return [
        `const ${textVar} = stash[taken++]`,
        DirectWriteLeaves.emit(
          new TextField({ prefix: field.prefix }),
          textVar,
          `${tag}_j`,
          context,
        ),
      ].join('\n')
    },
    transform: (
      field: TransformField<unknown, unknown>,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const rules = new DirectRules(field, value, tag, context)
      const wireVar = `tw_${tag}`
      const innerCode = DirectWriteCompiler.emitField(
        field.inner,
        wireVar,
        `${tag}_tr`,
        context,
      )
      rules.bind()
      const lines: string[] = BinaryCarry.field(field)
        ? [`const ${wireVar} = stash[taken++]`]
        : [
            `let ${wireVar}`,
            'try {',
            `${wireVar} = ${rules.owner}.encode(${value})`,
            '} catch {',
            "throw new Failure('Value is invalid')",
            '}',
          ]

      if (innerCode.length > 0) lines.push(innerCode)
      lines.push(...rules.lines())
      return lines.join('\n')
    },
    fallback: (
      field: FallbackField<unknown>,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const rules = new DirectRules(field, value, tag, context)
      const inner = DirectWriteCompiler.emitField(
        field.inner,
        value,
        `${tag}_d`,
        context,
      )
      return rules.fuse(inner, '')
    },
    custom: (
      field: CustomField<unknown>,
      value: string,
      tag: string,
    ): string => {
      const bytesVar = `cb_${tag}`
      return [
        `const ${bytesVar} = stash[taken++]`,
        `target.set(${bytesVar}, at)`,
        `at += ${bytesVar}.length`,
      ].join('\n')
    },
  }

  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Compiles a direct framed byte writer for a packet class, or null
   * @param type packet class
   * @param endian byte order of every number
   * @param lengthSize bytes in the frame length prefix
   * @param opcodeSize bytes in the opcode
   * @param opcode packet opcode on the wire
   * @param maxFrameLength largest frame body allowed
   * @param maxDecompressedBytes largest uncompressed payload allowed for compressed framing, or null
   * @param stash carries values from sizing, or null
   */
  public static compile(
    type: SchemaType<unknown>,
    endian: Endian,
    lengthSize: 1 | 2 | 4,
    opcodeSize: 1 | 2,
    opcode: number,
    maxFrameLength: number,
    maxDecompressedBytes: number | null = null,
    stash: Stash | null = null,
  ): DirectWrite {
    const little = endian === 'little'
    const compressed = maxDecompressedBytes !== null
    const header = lengthSize + (compressed ? 1 : 0) + opcodeSize
    const { context, preamble, steps } = DirectWriteCompiler.assemble(
      type,
      endian,
      header,
      stash,
    )

    if (compressed) {
      steps.push(
        'const total = at - offset',
        `const body = total - ${String(lengthSize)}`,
        `if (body - 1 > ${String(maxDecompressedBytes)} || body > ${String(maxFrameLength)}) throw new Failure('Packet is too large')`,
        DirectBits.emitPutInteger('offset', lengthSize, 'body', little),
        `target[offset + ${String(lengthSize)}] = 0`,
        DirectBits.emitPutInteger(
          `offset + ${String(lengthSize + 1)}`,
          opcodeSize,
          String(opcode),
          little,
        ),
        'return total',
      )
    } else {
      steps.push(
        'const total = at - offset',
        `const body = total - ${String(lengthSize)}`,
        `if (body > ${String(maxFrameLength)}) throw new Failure('Packet is too large')`,
        DirectBits.emitPutInteger('offset', lengthSize, 'body', little),
        DirectBits.emitPutInteger(
          `offset + ${String(lengthSize)}`,
          opcodeSize,
          String(opcode),
          little,
        ),
        'return total',
      )
    }

    return Compiled.build<DirectWrite>(
      context.parameters,
      context.values,
      [
        'return function fastWrite(packet, target, offset) {',
        ...preamble,
        context.nesting.settle(steps),
        '}',
      ].join('\n'),
    )
  }

  /**
   * Compiles a direct byte writer prefixed by one header byte, or null
   * @param type packet class
   * @param endian byte order of every number
   * @param prefix leading header byte
   * @param maxLength largest encoded byte size allowed
   * @param stash carries values from sizing, or null
   */
  public static compilePrefixed(
    type: SchemaType<unknown>,
    endian: Endian,
    prefix: number,
    maxLength: number,
    stash: Stash | null = null,
  ): DirectWrite | null {
    const { context, preamble, steps } = DirectWriteCompiler.assemble(
      type,
      endian,
      1,
      stash,
    )

    steps.push(
      'const total = at - offset',
      `if (total > ${String(maxLength)}) throw new Failure('Packet is too large')`,
      `target[offset] = ${String(prefix)}`,
      'return total',
    )

    return Compiled.tryBuild<DirectWrite>(
      context.parameters,
      context.values,
      [
        'return function fastPrefixedWrite(packet, target, offset) {',
        ...preamble,
        context.nesting.settle(steps),
        '}',
      ].join('\n'),
    )
  }

  /**
   * Builds shared parameters, preamble and field write steps for a packet class
   * @param type packet class
   * @param endian byte order of every number
   * @param header bytes reserved ahead of the fields
   * @param stash carries values from sizing, or null
   */
  private static assemble(
    type: SchemaType<unknown>,
    endian: Endian,
    header: number,
    stash: Stash | null,
  ): WriteAssembly {
    const schema = type.schema
    const entries = schema.entries
    const parameters: string[] = [
      'schema',
      'Failure',
      'Buf',
      'Uuid',
      'runtimeBytes',
    ]
    const values: unknown[] = [
      schema,
      EncoderError,
      ByteBuf,
      UuidField,
      DirectBits.runtimeBytes,
    ]
    if (DirectBits.hostLittle) {
      parameters.push('su32', 'sf32', 'sf64', 'si64', 'su64')
      values.push(
        DirectBits.scratchU32,
        DirectBits.scratchF32,
        DirectBits.scratchF64,
        DirectBits.scratchI64,
        DirectBits.scratchU64,
      )
    } else {
      parameters.push('sb', 'sv')
      values.push(DirectBits.scratchBytes, DirectBits.scratchView)
    }

    const context: DirectContext = {
      little: endian === 'little',
      parameters,
      values,
      nesting: new Nesting(),
      written: 0,
      budget: Number.POSITIVE_INFINITY,
    }
    const steps: string[] =
      schema.rules.length > 0
        ? [
            'const reason = schema.breach(packet)',
            'if (reason !== null) throw new Failure(reason)',
          ]
        : []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const key = Compiled.key(entry.name)
      const valueName = `v${String(index)}`
      const tag = String(index)
      const step = DirectWriteCompiler.emitField(
        entry.field,
        valueName,
        tag,
        context,
      )
      steps.push(`const ${valueName} = packet[${key}]`)
      if (step.length > 0) steps.push(step)
    }

    const preamble = [`let at = offset + ${String(header)}`, 'let depth = 0']
    if (stash !== null) {
      parameters.push('held')
      values.push(stash)
      preamble.push(
        'const stash = held.take(packet)',
        "if (stash === null) throw new Failure('Packet has no size yet')",
        'let taken = 0',
      )
    }

    return { context, preamble, steps }
  }

  /**
   * Direct byte check and write statements for one field, or null
   * @param field field descriptor
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  private static emitField(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DirectContext,
  ): string {
    return FieldFamily.run<[string, string, DirectContext], string>(
      DirectWriteCompiler.table,
      field,
      value,
      tag,
      context,
    )
  }

  /**
   * Statements writing a nested packet
   * @param type nested packet class
   * @param value variable holding it
   * @param context compilation state
   */
  private static emitNested(
    type: SchemaType<unknown>,
    value: string,
    context: DirectContext,
  ): string {
    return context.nesting.write(type, value, (id: number): readonly string[] =>
      DirectWriteCompiler.nestedSteps(type, id, context),
    )
  }

  /**
   * Statements writing a nested packet from `packet`
   * @param type nested packet class
   * @param helperId number its variables carry
   * @param context compilation state
   */
  private static nestedSteps(
    type: SchemaType<unknown>,
    helperId: number,
    context: DirectContext,
  ): readonly string[] {
    const nestedSchema = type.schema
    const schemaParam = `ns_${String(helperId)}`
    if (nestedSchema.rules.length > 0) {
      context.parameters.push(schemaParam)
      context.values.push(nestedSchema)
    }

    const nestedSteps: string[] = [
      "if (typeof packet !== 'object' || packet === null) throw new Failure('Packet is invalid')",
      `if (depth >= ${String(DirectBits.deepest)}) throw new Failure('Value is too deep')`,
      'depth += 1',
    ]
    if (nestedSchema.rules.length > 0) {
      nestedSteps.push(
        `const nr = ${schemaParam}.breach(packet)`,
        'if (nr !== null) throw new Failure(nr)',
      )
    }

    for (let index = 0; index < nestedSchema.entries.length; index++) {
      const entry = nestedSchema.entries[index]
      if (entry === undefined) continue

      const key = Compiled.key(entry.name)
      const fieldVar = `nv_${String(helperId)}_${String(index)}`
      const step = DirectWriteCompiler.emitField(
        entry.field,
        fieldVar,
        `n${String(helperId)}_${String(index)}`,
        context,
      )
      nestedSteps.push(`const ${fieldVar} = packet[${key}]`)
      if (step.length > 0) nestedSteps.push(step)
    }

    nestedSteps.push('depth -= 1')
    return nestedSteps
  }
}
