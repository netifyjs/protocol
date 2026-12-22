import { EncoderError } from '@netifyjs/netify'

import type { FieldType } from '../../field/base/index.ts'
import { BigIntField } from '../../field/bigint/index.ts'
import { BooleanField } from '../../field/boolean/index.ts'
import { BytesField } from '../../field/bytes/index.ts'
import { ChoiceField } from '../../field/choice/index.ts'
import { DateField } from '../../field/date/index.ts'
import { FlagsField } from '../../field/flags/index.ts'
import { NumberField } from '../../field/number/index.ts'
import { QuantizedField } from '../../field/quantized/index.ts'
import { TextField } from '../../field/text/index.ts'
import { DirectBits } from '../../format/binary/shape/direct/bits/index.ts'
import { DirectReadCompiler } from '../../format/binary/shape/direct/reader/index.ts'
import type { PacketWriter } from '../../format/binary/writer/index.ts'
import type { Write } from '../../format/bytes/write/index.ts'
import { Compiled } from '../../format/compiled/index.ts'
import type { SchemaEntry, SchemaType } from '../../schema/index.ts'
import type { DeltaApplier } from '../applier/index.ts'
import type { FieldEqual } from '../comparator/index.ts'
import type { DeltaDiffer } from '../differ/index.ts'
import type { PacketMaker } from '../maker/index.ts'
import type { DeltaMerger } from '../merger/index.ts'

/**
 * Compiles positional fast-path applier, differ and merger functions for packets
 * @class
 */
export class DeltaPlan {
  /**
   * Non-float primitive field kinds safe for strict inequality checks
   */
  private static readonly strictEqualKinds: ReadonlySet<string> =
    new Set<string>([
      'int8',
      'uint8',
      'int16',
      'uint16',
      'int32',
      'uint32',
      'varint',
      'varuint',
      'int64',
      'uint64',
      'boolean',
      'string',
      'choice',
      'uuid',
    ])

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Compiles an unrolled diff encoder over schema fields
   * @param entries schema entries in wire order
   * @param comparators field equality comparators in schema order
   * @param writes compiled field writers in schema order
   */
  public static differ<P>(
    entries: readonly SchemaEntry[],
    comparators: readonly FieldEqual[],
    writes: readonly Write[],
  ): DeltaDiffer<P> {
    const parameters: string[] = ['Failure']
    const values: unknown[] = [EncoderError]
    const steps: string[] = ['let mask = 0']

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      const comparator = comparators[index]
      const write = writes[index]
      if (
        entry === undefined ||
        comparator === undefined ||
        write === undefined
      ) {
        continue
      }

      const key = Compiled.key(entry.name)
      const tag = String(index)
      const previousName = `p${tag}`
      const nextName = `n${tag}`
      const fieldName = `f${tag}`
      const reasonName = `r${tag}`
      const bit = String(1 << index)

      parameters.push(fieldName)
      values.push(entry.field)

      let writeStep = DeltaPlan.inlineWrite(
        entry.field,
        nextName,
        fieldName,
        tag,
      )
      if (writeStep === null) {
        const writeName = `w${tag}`
        parameters.push(writeName)
        values.push(write)
        writeStep = `${writeName}(${nextName}, writer)`
      }

      let condition: string
      if (comparator === Object.is) {
        condition = DeltaPlan.strictEqualKinds.has(entry.field.kind)
          ? `${previousName} !== ${nextName}`
          : `!Object.is(${previousName}, ${nextName})`
      } else {
        const equalName = `e${tag}`
        parameters.push(equalName)
        values.push(comparator)
        condition = `!${equalName}(${previousName}, ${nextName})`
      }

      steps.push(
        `const ${previousName} = previous[${key}]`,
        `const ${nextName} = next[${key}]`,
        `if (${condition}) {`,
        `mask |= ${bit}`,
        writeStep,
        '} else if (!trustedPrevious) {',
        `const ${reasonName} = ${fieldName}.refusal(${nextName})`,
        `if (${reasonName} !== null) throw new Failure(${reasonName})`,
        '}',
      )
    }

    steps.push('return mask >>> 0')

    const compiled = Compiled.tryBuild<DeltaDiffer<P>>(
      parameters,
      values,
      `return function diffDelta(previous, next, trustedPrevious, writer) {\n${steps.join('\n')}\n}`,
    )
    if (compiled !== null) return compiled

    return (
      previous: P,
      next: P,
      trustedPrevious: boolean,
      writer: PacketWriter,
    ): number => {
      const previousRecord = previous as Readonly<Record<string, unknown>>
      const nextRecord = next as Readonly<Record<string, unknown>>
      let mask = 0
      for (let index = 0; index < entries.length; index++) {
        const entry = entries[index]
        const comparator = comparators[index]
        const write = writes[index]
        if (
          entry === undefined ||
          comparator === undefined ||
          write === undefined
        ) {
          continue
        }

        const prevValue = previousRecord[entry.name]
        const nextValue = nextRecord[entry.name]
        if (!comparator(prevValue, nextValue)) {
          mask |= 1 << index
          write(nextValue, writer)
        } else if (!trustedPrevious) {
          const reason = entry.field.refusal(nextValue)
          if (reason !== null) throw new EncoderError(reason)
        }
      }

      return mask >>> 0
    }
  }

  /**
   * Compiles a direct sparse patch applier reading straight off wire bytes, or null
   * @param type packet class carrying the schema
   * @param maker positional packet constructor, or null
   */
  public static applier<P>(
    type: SchemaType<P>,
    maker: PacketMaker<P> | null,
  ): DeltaApplier<P> | null {
    return DeltaPlan.attemptApplier<P>(type, maker, DirectReadCompiler.largest)
  }

  /**
   * Compiles a positional partial overlay builder for a plain packet subclass, or null
   * @param entries schema entries in wire order
   * @param maker positional packet constructor
   */
  public static merger<P>(
    entries: readonly SchemaEntry[],
    maker: PacketMaker<P>,
  ): DeltaMerger<P> | null {
    const steps: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const patchName = `c${String(index)}`
      const valueName = `v${String(index)}`
      const key = Compiled.key(entry.name)
      steps.push(
        `const ${patchName} = hasOwn(changes, ${key}) ? changes[${key}] : undefined`,
        `const ${valueName} = ${patchName} !== undefined ? ${patchName} : base[${key}]`,
      )
      args.push(valueName)
    }

    steps.push(`return new make(${args.join(', ')})`)

    return Compiled.tryBuild<DeltaMerger<P>>(
      ['make', 'hasOwn'],
      [maker, Object.hasOwn],
      `return function mergeDelta(base, changes) {\n${steps.join('\n')}\n}`,
    )
  }

  /**
   * Compiles a direct sparse patch applier within a source budget, or null
   * @param type packet class carrying the schema
   * @param maker positional packet constructor, or null
   * @param budget characters nested packets can fill inline
   */
  private static attemptApplier<P>(
    type: SchemaType<P>,
    maker: PacketMaker<P> | null,
    budget: number,
  ): DeltaApplier<P> | null {
    const entries = type.schema.entries
    const context = DirectReadCompiler.createContext('big', budget)
    if (maker !== null) {
      context.parameters.push('make')
      context.values.push(maker)
    } else {
      context.parameters.push('type')
      context.values.push(type)
    }

    const steps: string[] = []
    const fields: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const valueName = `v${String(index)}`
      const decodedName = `dv_${String(index)}`
      const bit = String(1 << index)
      const key = Compiled.key(entry.name)
      const readCode = DirectReadCompiler.emitField(
        entry.field,
        decodedName,
        String(index),
        context,
      )
      steps.push(
        `let ${valueName}`,
        `if ((mask & (${bit})) !== 0) {`,
        readCode,
        `${valueName} = ${decodedName}`,
        '} else {',
        `${valueName} = base[${key}]`,
        '}',
      )
      fields.push(`${key}: ${valueName}`)
      args.push(valueName)
    }

    if (budget > DirectReadCompiler.roomy && context.written >= budget) {
      return DeltaPlan.attemptApplier<P>(type, maker, DirectReadCompiler.roomy)
    }

    const build =
      maker === null
        ? `type.from({ ${fields.join(', ')} })`
        : `new make(${args.join(', ')})`
    steps.push(
      "if (at !== end) throw new Failure('Packet has bytes left over')",
      `return ${build}`,
    )

    return Compiled.tryBuild<DeltaApplier<P>>(
      context.parameters,
      context.values,
      [
        'return function applyDelta(base, mask, bytes, start, end) {',
        'let at = start',
        'let depth = 0',
        context.nesting.settle(steps),
        '}',
      ].join('\n'),
    )
  }

  /**
   * Inline check and write statements for a primitive field, or null
   * @param field field descriptor
   * @param value local variable holding the next value
   * @param owner bound variable holding the field
   * @param tag suffix for helper variables
   */
  private static inlineWrite(
    field: FieldType<unknown>,
    value: string,
    owner: string,
    tag: string,
  ): string | null {
    if (field.rules.length > 0) return null

    if (field instanceof NumberField) {
      const method = DirectBits.numberMethod(field.kind)
      const check = DirectBits.numberCheck(field, value)
      return `if (${check}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')\nwriter.${method}(${value})`
    }

    if (field instanceof BigIntField) {
      const method = field.kind === 'int64' ? 'int64' : 'uint64'
      const min = `${String(field.min)}n`
      const max = `${String(field.max)}n`
      return `if (typeof ${value} !== 'bigint' || ${value} < ${min} || ${value} > ${max}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')\nwriter.${method}(${value})`
    }

    if (field instanceof QuantizedField) {
      const method =
        field.width === 1 ? 'uint8' : field.width === 2 ? 'uint16' : 'uint32'
      return [
        `if (typeof ${value} !== 'number' || !Number.isFinite(${value})) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
        `const qi_${tag} = Math.round((${value} - (${String(field.min)})) / ${String(field.precision)})`,
        `const qw_${tag} = qi_${tag} < 0 ? 0 : qi_${tag} > ${String(field.steps)} ? ${String(field.steps)} : qi_${tag}`,
        `writer.${method}(qw_${tag})`,
      ].join('\n')
    }

    if (field instanceof BooleanField) {
      return `if (typeof ${value} !== 'boolean') throw new Failure(${owner}.refusal(${value}) ?? 'Boolean is invalid')\nwriter.boolean(${value})`
    }

    if (field instanceof TextField && !field.hasContentCheck) {
      const checks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      return `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Text is invalid')\nwriter.string(${value}, ${String(field.prefix)})`
    }

    if (field instanceof BytesField) {
      const checks = [`!(${value} instanceof Uint8Array)`]
      if (field.fixed !== null) {
        checks.push(`${value}.length !== ${String(field.fixed)}`)
      } else {
        if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
        if (field.max !== null) {
          checks.push(`${value}.length > ${String(field.max)}`)
        }
      }

      const call =
        field.fixed !== null || field.prefix === 0
          ? `writer.bytes(${value})`
          : `writer.blob(${value}, ${String(field.prefix)})`
      return `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Bytes are invalid')\n${call}`
    }

    if (FlagsField.is(field)) {
      const method =
        field.width === 1 ? 'uint8' : field.width === 2 ? 'uint16' : 'uint32'
      return [
        `const fm_${tag} = ${owner}.pack(${value})`,
        `if (fm_${tag} < 0) throw new Failure('Flags are invalid')`,
        `writer.${method}(fm_${tag})`,
      ].join('\n')
    }

    if (ChoiceField.is(field)) {
      const method = field.width === 1 ? 'uint8' : 'uint16'
      return [
        `const ci_${tag} = typeof ${value} === 'string' ? ${owner}.indexOf(${value}) : -1`,
        `if (ci_${tag} < 0) throw new Failure('Choice is unknown')`,
        `writer.${method}(ci_${tag})`,
      ].join('\n')
    }

    if (field instanceof DateField) {
      return [
        `if (!(${value} instanceof Date)) throw new Failure('Date is invalid')`,
        `const dm_${tag} = ${value}.getTime()`,
        `if (!Number.isFinite(dm_${tag}) || dm_${tag} < ${String(field.minMs)} || dm_${tag} > ${String(field.maxMs)}) throw new Failure(${owner}.refusal(${value}) ?? 'Date is out of range')`,
        `writer.int64(BigInt(dm_${tag}))`,
      ].join('\n')
    }

    return null
  }
}
