import { ByteBuf, EncoderError, type Endian } from '@netifyjs/netify'

import { Compiled } from '../../../../compiled/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import { DiscriminatedField } from '../../../../field/discriminated/index.ts'
import { FallbackField } from '../../../../field/fallback/index.ts'
import { ListField } from '../../../../field/list/index.ts'
import { MapField } from '../../../../field/map/index.ts'
import { NestedField } from '../../../../field/nested/index.ts'
import { OptionalField } from '../../../../field/optional/index.ts'
import { SetField } from '../../../../field/set/index.ts'
import { TransformField } from '../../../../field/transform/index.ts'
import { TupleField } from '../../../../field/tuple/index.ts'
import { UnionField } from '../../../../field/union/index.ts'
import { UuidField } from '../../../../field/uuid/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import type { WireCache } from '../../cache/index.ts'
import { DirectBits } from '../bits/index.ts'
import type { DirectContext } from '../context/index.ts'
import { DirectWriteLeaves } from '../leaves/index.ts'
import type { DirectWrite } from '../write/index.ts'

/**
 * Compiles direct framed byte writers for supported binary schemas
 * @class
 */
export class DirectWriteCompiler {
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
   * @param caches per-entry transform wire caches shared with bound, or null
   */
  public static compile(
    type: SchemaType<unknown>,
    endian: Endian,
    lengthSize: 1 | 2 | 4,
    opcodeSize: 1 | 2,
    opcode: number,
    maxFrameLength: number,
    maxDecompressedBytes: number | null = null,
    caches: ReadonlyMap<number, WireCache> | null = null,
  ): DirectWrite | null {
    const schema = type.schema
    const little = endian === 'little'
    const compressed = maxDecompressedBytes !== null
    const header = lengthSize + (compressed ? 1 : 0) + opcodeSize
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
      little,
      parameters,
      values,
      helpers: [],
      helperNames: new Map<unknown, string>(),
      nextHelper: 0,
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
        caches?.get(index) ?? null,
      )
      if (step === null) return null

      steps.push(`const ${valueName} = packet[${key}]`)
      if (step.length > 0) steps.push(step)
    }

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

    const preamble =
      context.helpers.length > 0
        ? [
            `let at = offset + ${String(header)}`,
            'let depth = 0',
            ...context.helpers,
          ]
        : [`let at = offset + ${String(header)}`]
    return Compiled.build<DirectWrite>(
      parameters,
      values,
      [
        'return function fastWrite(packet, target, offset) {',
        ...preamble,
        ...steps,
        '}',
      ].join('\n'),
    )
  }

  /**
   * Direct byte check and write statements for one field, or null
   * @param field field descriptor
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param context compilation state
   * @param cache wire value slot shared with bound, or null
   */
  private static emitField(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DirectContext,
    cache: WireCache | null = null,
  ): string | null {
    const leaf = DirectWriteLeaves.emit(field, value, tag, context)
    if (leaf !== null) return leaf

    const little = context.little
    const parameters = context.parameters
    const values = context.values
    const owner = `f_${tag}`
    let bound = false
    const bindField = (): void => {
      if (bound) return

      bound = true
      parameters.push(owner)
      values.push(field)
    }
    const ruleLines = (): string[] => {
      if (field.rules.length === 0) return []

      bindField()
      return [
        `const rr_${tag} = ${owner}.breach(${value})`,
        `if (rr_${tag} !== null) throw new Failure(rr_${tag})`,
      ]
    }
    const fuse = (check: string, write: string): string => {
      const lines: string[] = []
      if (check.length > 0) lines.push(check)

      lines.push(...ruleLines())
      if (write.length > 0) lines.push(write)

      return lines.join('\n')
    }

    if (FallbackField.is(field)) {
      const inner = DirectWriteCompiler.emitField(
        field.inner,
        value,
        `${tag}_d`,
        context,
      )
      if (inner === null) return null

      return fuse(inner, '')
    }

    if (field instanceof OptionalField) {
      const inner = DirectWriteCompiler.emitField(
        field.inner,
        value,
        `${tag}_o`,
        context,
      )
      if (inner === null) return null

      return fuse(
        `if (${value} === null) { target[at++] = 0 } else {\ntarget[at++] = 1\n${inner}\n}`,
        '',
      )
    }

    if (field instanceof ListField) {
      const itemVar = `li_${tag}`
      const inner = DirectWriteCompiler.emitField(
        field.item,
        itemVar,
        `${tag}_l`,
        context,
      )
      if (inner === null) return null

      const listChecks = [`!Array.isArray(${value})`]
      if (field.min > 0) {
        listChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        listChecks.push(`${value}.length > ${String(field.max)}`)
      }

      bindField()
      const largest = 2 ** (8 * field.prefix) - 1
      return fuse(
        [
          `if (${listChecks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'List is invalid')`,
          `if (${value}.length > ${String(largest)}) throw new Failure('Length is too large')`,
          DirectBits.emitPutInteger(
            'at',
            field.prefix,
            `${value}.length`,
            little,
          ),
          `at += ${String(field.prefix)}`,
          `for (let idx_${tag} = 0; idx_${tag} < ${value}.length; idx_${tag}++) {`,
          `const ${itemVar} = ${value}[idx_${tag}]`,
          inner,
          '}',
        ].join('\n'),
        '',
      )
    }

    if (field instanceof SetField) {
      const itemVar = `si_${tag}`
      const inner = DirectWriteCompiler.emitField(
        field.item,
        itemVar,
        `${tag}_s`,
        context,
      )
      if (inner === null) return null

      const setChecks = [`!(${value} instanceof Set)`]
      if (field.min > 0) setChecks.push(`${value}.size < ${String(field.min)}`)
      if (field.max !== null) {
        setChecks.push(`${value}.size > ${String(field.max)}`)
      }

      bindField()
      const largest = 2 ** (8 * field.prefix) - 1
      return fuse(
        `if (${setChecks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Set is invalid')`,
        [
          `if (${value}.size > ${String(largest)}) throw new Failure('Length is too large')`,
          DirectBits.emitPutInteger(
            'at',
            field.prefix,
            `${value}.size`,
            little,
          ),
          `at += ${String(field.prefix)}`,
          `for (const ${itemVar} of ${value}) {`,
          inner,
          '}',
        ].join('\n'),
      )
    }

    if (TupleField.is(field)) {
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
        if (inner === null) return null

        lines.push(`const ${itemVar} = ${value}[${String(index)}]`)
        if (inner.length > 0) lines.push(inner)
      }

      return fuse(lines.join('\n'), '')
    }

    if (field instanceof MapField) {
      const keyVar = `mk_${tag}`
      const itemVar = `mv_${tag}`
      const keyInner = DirectWriteCompiler.emitField(
        field.key,
        keyVar,
        `${tag}_mk`,
        context,
      )
      if (keyInner === null) return null

      const valInner = DirectWriteCompiler.emitField(
        field.value,
        itemVar,
        `${tag}_mv`,
        context,
      )
      if (valInner === null) return null

      const mapChecks = [`!(${value} instanceof Map)`]
      if (field.min > 0) mapChecks.push(`${value}.size < ${String(field.min)}`)
      if (field.max !== null) {
        mapChecks.push(`${value}.size > ${String(field.max)}`)
      }

      bindField()
      const largest = 2 ** (8 * field.prefix) - 1
      return fuse(
        [
          `if (${mapChecks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Map is invalid')`,
          `if (${value}.size > ${String(largest)}) throw new Failure('Length is too large')`,
          DirectBits.emitPutInteger(
            'at',
            field.prefix,
            `${value}.size`,
            little,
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
    }

    if (field instanceof NestedField) {
      const helper = DirectWriteCompiler.emitNestedHelper(field.type, context)
      if (helper === null) return null

      const lines: string[] = []
      if (field.rules.length > 0) {
        bindField()
        lines.push(
          `if (typeof ${value} !== 'object' || ${value} === null) throw new Failure('Packet is invalid')`,
          `const rr_${tag} = ${owner}.breach(${value})`,
          `if (rr_${tag} !== null) throw new Failure(rr_${tag})`,
        )
      }

      lines.push(`${helper}(${value})`)
      return lines.join('\n')
    }

    if (DiscriminatedField.is(field)) {
      const cases: string[] = []
      for (const entry of field.entries) {
        const helper = DirectWriteCompiler.emitNestedHelper(entry.type, context)
        if (helper === null) return null

        cases.push(`case ${String(entry.index)}: ${helper}(${value}); break`)
      }

      bindField()
      const entryVar = `de_${tag}`
      return fuse(
        `const ${entryVar} = ${owner}.of(${value})\nif (${entryVar} === null) throw new Failure('Variant is unknown')`,
        [
          `target[at++] = ${entryVar}.index`,
          `switch (${entryVar}.index) {`,
          ...cases,
          '}',
        ].join('\n'),
      )
    }

    if (field instanceof UnionField) {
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
        if (memberCode === null) return null

        cases.push(`case ${String(index)}: {\n${memberCode}\nbreak\n}`)
      }

      bindField()
      const idxVar = `ui_${tag}`
      const lines: string[] = [...ruleLines()]
      lines.push(
        `const ${idxVar} = ${owner}.pick(${value})`,
        `if (${idxVar} < 0) throw new Failure('Value matches no member')`,
        `target[at++] = ${idxVar}`,
        `switch (${idxVar}) {`,
        ...cases,
        '}',
      )
      return lines.join('\n')
    }

    if (TransformField.is(field)) {
      const wireVar = `tw_${tag}`
      const innerCode = DirectWriteCompiler.emitField(
        field.inner,
        wireVar,
        `${tag}_tr`,
        context,
      )
      if (innerCode === null) return null

      bindField()
      const lines: string[] = [`let ${wireVar}`]
      if (cache !== null) {
        const cacheVar = `wc_${tag}`
        parameters.push(cacheVar)
        values.push(cache)
        lines.push(
          `if (${cacheVar}.has && Object.is(${cacheVar}.input, ${value})) {`,
          `${wireVar} = ${cacheVar}.wire`,
          `${cacheVar}.has = false`,
          `${cacheVar}.input = undefined`,
          `${cacheVar}.wire = undefined`,
          '} else {',
          `${cacheVar}.has = false`,
          `${cacheVar}.input = undefined`,
          `${cacheVar}.wire = undefined`,
          'try {',
          `${wireVar} = ${owner}.encode(${value})`,
          '} catch {',
          "throw new Failure('Value is invalid')",
          '}',
          '}',
        )
      } else {
        lines.push(
          'try {',
          `${wireVar} = ${owner}.encode(${value})`,
          '} catch {',
          "throw new Failure('Value is invalid')",
          '}',
        )
      }

      if (innerCode.length > 0) lines.push(innerCode)
      lines.push(...ruleLines())
      return lines.join('\n')
    }

    return null
  }

  /**
   * Emits or reuses a direct byte writer helper for a nested packet class
   * @param type nested packet class
   * @param context compilation state
   */
  private static emitNestedHelper(
    type: SchemaType<unknown>,
    context: DirectContext,
  ): string | null {
    const existing = context.helperNames.get(type)
    if (existing !== undefined) return existing

    const helperId = context.nextHelper++
    const helper = `wn_${String(helperId)}`
    context.helperNames.set(type, helper)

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
      if (step === null) return null

      nestedSteps.push(`const ${fieldVar} = packet[${key}]`)
      if (step.length > 0) nestedSteps.push(step)
    }

    nestedSteps.push('depth -= 1')
    context.helpers.push(
      [`function ${helper}(packet) {`, ...nestedSteps, '}'].join('\n'),
    )
    return helper
  }
}
