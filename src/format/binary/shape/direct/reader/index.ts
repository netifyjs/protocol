import { DecoderError, type Endian } from '@netifyjs/netify'

import { DoubleWords } from '../../../../double/index.ts'
import { Nesting } from '../../../../nesting/index.ts'
import { BinaryTraits } from '../../../../bytes/traits/index.ts'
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
import { JsonField } from '../../../../../field/json/index.ts'
import type { ListField } from '../../../../../field/list/index.ts'
import type { MapField } from '../../../../../field/map/index.ts'
import type { NestedField } from '../../../../../field/nested/index.ts'
import type { OptionalField } from '../../../../../field/optional/index.ts'
import { FieldParts } from '../../../../../field/parts/index.ts'
import type { SetField } from '../../../../../field/set/index.ts'
import { TextField } from '../../../../../field/text/index.ts'
import type { TransformField } from '../../../../../field/transform/index.ts'
import type { TupleField } from '../../../../../field/tuple/index.ts'
import type { UnionField } from '../../../../../field/union/index.ts'
import { UuidField } from '../../../../../field/uuid/index.ts'
import { Packet } from '../../../../../packet/index.ts'
import type { SchemaType } from '../../../../../schema/index.ts'
import { BinaryCustom } from '../../custom/index.ts'
import { DirectBits } from '../bits/index.ts'
import type { DirectContext } from '../context/index.ts'
import { DirectReadPrimitives } from '../primitives/index.ts'
import type { DirectRead } from '../read/index.ts'
import { DirectRules } from '../rules/index.ts'

/**
 * One field entry queued for direct byte reading
 */
export type DirectReadItem = {
  /**
   * Field descriptor to decode
   */
  readonly field: FieldType<unknown>

  /**
   * Local variable receiving the decoded value
   */
  readonly valueName: string

  /**
   * Suffix for unique generated helper variables
   */
  readonly tag: string
}

/**
 * Compiles direct byte readers for supported binary schemas
 * @class
 */
export class DirectReadCompiler {
  /**
   * Most characters a reader with every nested packet inlined can have
   */
  public static readonly largest: number = 65_536

  /**
   * Characters inlined in a reader that outgrows the largest
   */
  public static readonly roomy: number = 32_768

  /**
   * Reads values with nothing inside
   * @param field what it holds
   * @param value variable to declare and fill
   * @param tag suffix for helper variables
   * @param context compilation state
   * @param checked whether its bytes are known to be there
   */
  private static readonly leaf = (
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DirectContext,
    checked: boolean,
  ): string =>
    DirectReadCompiler.account(
      context,
      DirectReadPrimitives.emit(field, value, tag, context, checked),
    )

  /**
   * How every family is read
   */
  private static readonly table: FamilyTable<
    [string, string, DirectContext, boolean, number, boolean],
    string
  > = {
    number: DirectReadCompiler.leaf,
    quantized: DirectReadCompiler.leaf,
    bigint: DirectReadCompiler.leaf,
    boolean: DirectReadCompiler.leaf,
    text: DirectReadCompiler.leaf,
    bytes: DirectReadCompiler.leaf,
    uuid: DirectReadCompiler.leaf,
    flags: DirectReadCompiler.leaf,
    date: DirectReadCompiler.leaf,
    choice: DirectReadCompiler.leaf,
    literal: DirectReadCompiler.leaf,
    list: (
      field: ListField<unknown>,
      value: string,
      tag: string,
      context: DirectContext,
      checked: boolean,
      staticDepth: number,
      inHelper: boolean,
    ): string => {
      const { least, counted } = BinaryTraits.of(field.item)
      const trusting = least === 0
      const minItem = trusting ? counted : least

      const itemChecked = BinaryTraits.width(field.item) !== null
      const itemVar = `li_${tag}`
      const itemCode = DirectReadCompiler.emitField(
        field.item,
        itemVar,
        `${tag}_l`,
        context,
        itemChecked,
        staticDepth,
        inHelper,
      )
      const countVar = `lc_${tag}`
      const lines = [
        DirectBits.emitReadPrefix(field.prefix, countVar, context.little),
      ]
      if (field.min > 0) {
        lines.push(
          `if (${countVar} < ${String(field.min)}) throw new Failure('List is too short')`,
        )
      }

      if (field.max !== null) {
        lines.push(
          `if (${countVar} > ${String(field.max)}) throw new Failure('List is too long')`,
        )
      }

      lines.push(
        `if (${countVar} * ${String(minItem)} > end - at) throw new Failure('Packet is too short')`,
        `const ${value} = new Array(${countVar})`,
        `for (let idx_${tag} = 0; idx_${tag} < ${countVar}; idx_${tag}++) {`,
        ...DirectReadCompiler.guarded(trusting, 'List item', tag, [
          itemCode,
          `${value}[idx_${tag}] = ${itemVar}`,
        ]),
        '}',
      )
      return DirectReadCompiler.account(
        context,
        DirectReadCompiler.ruled(field, value, tag, context, lines.join('\n')),
        itemCode.length,
      )
    },
    set: (
      field: SetField<unknown>,
      value: string,
      tag: string,
      context: DirectContext,
      checked: boolean,
      staticDepth: number,
      inHelper: boolean,
    ): string => {
      const { least, counted } = BinaryTraits.of(field.item)
      const trusting = least === 0
      const minItem = trusting ? counted : least

      const itemChecked = BinaryTraits.width(field.item) !== null
      const itemVar = `si_${tag}`
      const itemCode = DirectReadCompiler.emitField(
        field.item,
        itemVar,
        `${tag}_s`,
        context,
        itemChecked,
        staticDepth,
        inHelper,
      )
      const countVar = `ec_${tag}`
      const lines = [
        DirectBits.emitReadPrefix(field.prefix, countVar, context.little),
      ]
      if (field.min > 0) {
        lines.push(
          `if (${countVar} < ${String(field.min)}) throw new Failure('Set is too short')`,
        )
      }

      if (field.max !== null) {
        lines.push(
          `if (${countVar} > ${String(field.max)}) throw new Failure('Set is too long')`,
        )
      }

      lines.push(
        `if (${countVar} * ${String(minItem)} > end - at) throw new Failure('Packet is too short')`,
        `const ${value} = new Set()`,
        `for (let idx_${tag} = 0; idx_${tag} < ${countVar}; idx_${tag}++) {`,
        ...DirectReadCompiler.guarded(trusting, 'Set item', tag, [
          itemCode,
          `if (${value}.has(${itemVar})) throw new Failure('Item is repeated')`,
          `${value}.add(${itemVar})`,
        ]),
        '}',
      )
      return DirectReadCompiler.account(
        context,
        DirectReadCompiler.ruled(field, value, tag, context, lines.join('\n')),
        itemCode.length,
      )
    },
    tuple: (
      field: TupleField<readonly unknown[]>,
      value: string,
      tag: string,
      context: DirectContext,
      checked: boolean,
      staticDepth: number,
      inHelper: boolean,
    ): string => {
      const itemVars: string[] = []
      const tupleItems: DirectReadItem[] = []
      for (let index = 0; index < field.items.length; index++) {
        const item = field.items[index]
        if (item === undefined) continue

        const itemVar = `ti_${tag}_${String(index)}`
        tupleItems.push({
          field: item,
          valueName: itemVar,
          tag: `${tag}_t${String(index)}`,
        })
        itemVars.push(itemVar)
      }

      const lines = DirectReadCompiler.emitSequence(
        tupleItems,
        context,
        checked,
        staticDepth,
        inHelper,
      )
      let innerLength = 0
      for (const line of lines) innerLength += line.length

      lines.push(`const ${value} = [${itemVars.join(', ')}]`)
      return DirectReadCompiler.account(
        context,
        DirectReadCompiler.ruled(field, value, tag, context, lines.join('\n')),
        innerLength,
      )
    },
    map: (
      field: MapField<unknown, unknown>,
      value: string,
      tag: string,
      context: DirectContext,
      checked: boolean,
      staticDepth: number,
      inHelper: boolean,
    ): string => {
      const pair = BinaryTraits.together([field.key, field.value])
      const trusting = pair.least === 0
      const minPair = trusting ? pair.counted : pair.least

      const pairChecked =
        BinaryTraits.width(field.key) !== null &&
        BinaryTraits.width(field.value) !== null
      const keyVar = `mk_${tag}`
      const itemVar = `mv_${tag}`
      const keyCode = DirectReadCompiler.emitField(
        field.key,
        keyVar,
        `${tag}_mk`,
        context,
        pairChecked,
        staticDepth,
        inHelper,
      )
      const itemCode = DirectReadCompiler.emitField(
        field.value,
        itemVar,
        `${tag}_mv`,
        context,
        pairChecked,
        staticDepth,
        inHelper,
      )
      const countVar = `mc_${tag}`
      const lines = [
        DirectBits.emitReadPrefix(field.prefix, countVar, context.little),
      ]
      if (field.min > 0) {
        lines.push(
          `if (${countVar} < ${String(field.min)}) throw new Failure('Map is too short')`,
        )
      }

      if (field.max !== null) {
        lines.push(
          `if (${countVar} > ${String(field.max)}) throw new Failure('Map is too long')`,
        )
      }

      lines.push(
        `if (${countVar} * ${String(minPair)} > end - at) throw new Failure('Map is too long')`,
        `const ${value} = new Map()`,
        `for (let idx_${tag} = 0; idx_${tag} < ${countVar}; idx_${tag}++) {`,
        ...DirectReadCompiler.guarded(trusting, 'Map entry', tag, [
          keyCode,
          `if (${keyVar} === '__proto__') throw new Failure('Key is invalid')`,
          `if (${value}.has(${keyVar})) throw new Failure('Key is repeated')`,
          itemCode,
          `${value}.set(${keyVar}, ${itemVar})`,
        ]),
        '}',
      )
      return DirectReadCompiler.account(
        context,
        DirectReadCompiler.ruled(field, value, tag, context, lines.join('\n')),
        keyCode.length + itemCode.length,
      )
    },
    union: (
      field: UnionField<unknown>,
      value: string,
      tag: string,
      context: DirectContext,
      checked: boolean,
      staticDepth: number,
      inHelper: boolean,
    ): string => {
      const cases: string[] = []
      let childrenLength = 0
      for (let index = 0; index < field.members.length; index++) {
        const member = field.members[index]
        if (member === undefined) continue

        const memberVar = `um_${tag}_${String(index)}`
        const memberCode = DirectReadCompiler.emitField(
          member,
          memberVar,
          `${tag}_u${String(index)}`,
          context,
          false,
          staticDepth,
          inHelper,
        )
        childrenLength += memberCode.length
        cases.push(
          `case ${String(index)}: {\n${memberCode}\n${value} = ${memberVar}\nbreak\n}`,
        )
      }

      return DirectReadCompiler.account(
        context,
        DirectReadCompiler.ruled(
          field,
          value,
          tag,
          context,
          [
            "if (at >= end) throw new Failure('Packet is too short')",
            `let ${value}`,
            'switch (bytes[at++]) {',
            ...cases,
            "default: throw new Failure('Union is invalid')",
            '}',
          ].join('\n'),
        ),
        childrenLength,
      )
    },
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const cases: string[] = []
      for (const entry of field.entries) {
        cases.push(
          `case ${String(entry.index)}: {`,
          DirectReadCompiler.emitNested(entry.type, value, context),
          'break',
          '}',
        )
      }

      return DirectReadCompiler.account(
        context,
        DirectReadCompiler.ruled(
          field,
          value,
          tag,
          context,
          [
            "if (at >= end) throw new Failure('Packet is too short')",
            `let ${value}`,
            'switch (bytes[at++]) {',
            ...cases,
            "default: throw new Failure('Variant is unknown')",
            '}',
          ].join('\n'),
        ),
      )
    },
    optional: (
      field: OptionalField<unknown>,
      value: string,
      tag: string,
      context: DirectContext,
      checked: boolean,
      staticDepth: number,
      inHelper: boolean,
    ): string => {
      const innerVar = `oi_${tag}`
      const innerCode = DirectReadCompiler.emitField(
        field.inner,
        innerVar,
        `${tag}_o`,
        context,
        false,
        staticDepth,
        inHelper,
      )
      return DirectReadCompiler.account(
        context,
        DirectReadCompiler.ruled(
          field,
          value,
          tag,
          context,
          [
            "if (at >= end) throw new Failure('Packet is too short')",
            `const of_${tag} = bytes[at++]`,
            `if (of_${tag} > 1) throw new Failure('Flag is invalid')`,
            `let ${value}`,
            `if (of_${tag} === 0) {`,
            `${value} = null`,
            '} else {',
            innerCode,
            `${value} = ${innerVar}`,
            '}',
          ].join('\n'),
        ),
        innerCode.length,
      )
    },
    nested: (
      field: NestedField<unknown>,
      value: string,
      tag: string,
      context: DirectContext,
      checked: boolean,
      staticDepth: number,
      inHelper: boolean,
    ): string => {
      const nestedSchema = field.type.schema
      const subDepth = inHelper ? null : FieldParts.depth(field.type)
      if (
        !inHelper &&
        context.written < context.budget &&
        nestedSchema.entries.length <= 16 &&
        subDepth !== null &&
        staticDepth + 1 + subDepth < DirectBits.deepest
      ) {
        const nestedMaker = Packet.maker<unknown>(field.type)
        const typeParam = `it_${tag}`
        const schemaParam = `is_${tag}`
        const makerParam = `im_${tag}`
        if (nestedMaker === null) {
          context.parameters.push(typeParam)
          context.values.push(field.type)
        } else {
          context.parameters.push(makerParam)
          context.values.push(nestedMaker)
        }

        if (nestedSchema.rules.length > 0) {
          context.parameters.push(schemaParam)
          context.values.push(nestedSchema)
        }

        const nestedSequence: DirectReadItem[] = []
        const nestedFields: string[] = []
        const nestedArgs: string[] = []
        for (let index = 0; index < nestedSchema.entries.length; index++) {
          const entry = nestedSchema.entries[index]
          if (entry === undefined) continue

          const fieldVar = `iv_${tag}_${String(index)}`
          nestedSequence.push({
            field: entry.field,
            valueName: fieldVar,
            tag: `${tag}_i${String(index)}`,
          })
          nestedFields.push(`${Compiled.key(entry.name)}: ${fieldVar}`)
          nestedArgs.push(fieldVar)
        }

        const nestedBody = DirectReadCompiler.emitSequence(
          nestedSequence,
          context,
          checked,
          staticDepth + 1,
          false,
        )
        let innerLength = 0
        for (const line of nestedBody) innerLength += line.length

        const build =
          nestedMaker === null
            ? `${typeParam}.from({ ${nestedFields.join(', ')} })`
            : `new ${makerParam}(${nestedArgs.join(', ')})`
        nestedBody.push(`const ${value} = ${build}`)
        if (nestedSchema.rules.length > 0) {
          nestedBody.push(
            `const nr_${tag} = ${schemaParam}.breach(${value})`,
            `if (nr_${tag} !== null) throw new Failure(nr_${tag})`,
          )
        }

        return DirectReadCompiler.account(
          context,
          DirectReadCompiler.ruled(
            field,
            value,
            tag,
            context,
            nestedBody.join('\n'),
          ),
          innerLength,
        )
      }

      return DirectReadCompiler.account(
        context,
        DirectReadCompiler.ruled(
          field,
          value,
          tag,
          context,
          `let ${value}\n${DirectReadCompiler.emitNested(field.type, value, context)}`,
        ),
      )
    },
    json: (
      field: JsonField,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const textVar = `jt_${tag}`
      context.parameters.push(`f_${tag}`)
      context.values.push(field)
      return DirectReadCompiler.account(
        context,
        [
          DirectReadPrimitives.emit(
            new TextField({ prefix: field.prefix }),
            textVar,
            `${tag}_j`,
            context,
            false,
          ),
          `Json.scan(${textVar}, ${String(field.depth)}, 'Value is too deep')`,
          `let ${value}`,
          'try {',
          `${value} = JSON.parse(${textVar})`,
          '} catch (cause) {',
          "throw new Failure('Field is invalid', { cause })",
          '}',
          `const rr_${tag} = f_${tag}.refusal(${value})`,
          `if (rr_${tag} !== null) throw new Failure(rr_${tag})`,
        ].join('\n'),
      )
    },
    transform: (
      field: TransformField<unknown, unknown>,
      value: string,
      tag: string,
      context: DirectContext,
      checked: boolean,
      staticDepth: number,
      inHelper: boolean,
    ): string => {
      const wireVar = `tw_${tag}`
      const innerCode = DirectReadCompiler.emitField(
        field.inner,
        wireVar,
        `${tag}_tr`,
        context,
        checked,
        staticDepth,
        inHelper,
      )
      context.parameters.push(`f_${tag}`)
      context.values.push(field)
      const lines = [
        innerCode,
        `let ${value}`,
        'try {',
        `${value} = f_${tag}.decode(${wireVar})`,
        '} catch (cause) {',
        "throw new Failure('Field is invalid', { cause })",
        '}',
        `if (f_${tag}.wireFault(${value}) !== null) throw new Failure('Field is invalid')`,
      ]
      if (field.rules.length > 0) {
        lines.push(
          `const rr_${tag} = f_${tag}.breach(${value})`,
          `if (rr_${tag} !== null) throw new Failure(rr_${tag})`,
        )
      }

      return DirectReadCompiler.account(
        context,
        lines.join('\n'),
        innerCode.length,
      )
    },
    fallback: (
      field: FallbackField<unknown>,
      value: string,
      tag: string,
      context: DirectContext,
      checked: boolean,
      staticDepth: number,
      inHelper: boolean,
    ): string => {
      const inner = DirectReadCompiler.emitField(
        field.inner,
        value,
        `${tag}_d`,
        context,
        checked,
        staticDepth,
        inHelper,
      )
      return DirectReadCompiler.account(
        context,
        DirectReadCompiler.ruled(field, value, tag, context, inner),
        inner.length,
      )
    },
    custom: (
      field: CustomField<unknown>,
      value: string,
      tag: string,
      context: DirectContext,
    ): string => {
      const customVar = `cr_${tag}`
      context.parameters.push(customVar)
      context.values.push(
        new BinaryCustom(field, context.little ? 'little' : 'big'),
      )
      return DirectReadCompiler.account(
        context,
        [
          `const ${value} = ${customVar}.read(bytes, at, end)`,
          `at = ${customVar}.at`,
        ].join('\n'),
      )
    },
  }

  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Compiles a direct byte reader for a packet class, or null
   * @param type packet class
   * @param endian byte order of every number
   */
  public static compile<P>(type: SchemaType<P>, endian: Endian): DirectRead<P> {
    return DirectReadCompiler.attempt<P>(
      type,
      endian,
      DirectReadCompiler.largest,
    )
  }

  /**
   * Builds initial compilation state with shared direct-read bindings
   * @param endian byte order of every number
   * @param budget characters nested packets can fill inline
   */
  public static createContext(endian: Endian, budget: number): DirectContext {
    const parameters: string[] = ['Failure', 'Shape', 'Uuid', 'Json']
    const values: unknown[] = [DecoderError, DirectBits, UuidField, JsonField]
    if (DirectBits.hostLittle) {
      parameters.push('su32', 'sf32', 'sf64', 'si64', 'su64', 'doubles')
      values.push(
        DirectBits.scratchU32,
        DirectBits.scratchF32,
        DirectBits.scratchF64,
        DirectBits.scratchI64,
        DirectBits.scratchU64,
        DoubleWords.scales,
      )
    } else {
      parameters.push('sb', 'sv')
      values.push(DirectBits.scratchBytes, DirectBits.scratchView)
    }

    return {
      little: endian === 'little',
      parameters,
      values,
      nesting: new Nesting(),
      written: 0,
      budget,
    }
  }

  /**
   * Compiles a reader within a budget, or null
   * @param type packet class
   * @param endian byte order of every number
   * @param budget characters nested packets can fill inline
   */
  private static attempt<P>(
    type: SchemaType<P>,
    endian: Endian,
    budget: number,
  ): DirectRead<P> {
    const schema = type.schema
    const entries = schema.entries
    const maker = Packet.maker<P>(type)
    const context = DirectReadCompiler.createContext(endian, budget)
    context.parameters.push('type', 'schema')
    context.values.push(type, schema)
    if (maker !== null) {
      context.parameters.push('make')
      context.values.push(maker)
    }

    const sequence: DirectReadItem[] = []
    const fields: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const valueName = `v${String(index)}`
      sequence.push({ field: entry.field, valueName, tag: String(index) })
      fields.push(`${Compiled.key(entry.name)}: ${valueName}`)
      args.push(valueName)
    }

    const steps = DirectReadCompiler.emitSequence(sequence, context)
    if (budget > DirectReadCompiler.roomy && context.written >= budget) {
      return DirectReadCompiler.attempt<P>(
        type,
        endian,
        DirectReadCompiler.roomy,
      )
    }

    steps.push(
      "if (at !== end) throw new Failure('Packet has bytes left over')",
    )
    const build =
      maker === null
        ? `type.from({ ${fields.join(', ')} })`
        : `new make(${args.join(', ')})`
    if (schema.rules.length > 0) {
      steps.push(
        `const packet = ${build}`,
        'const reason = schema.breach(packet)',
        'if (reason !== null) throw new Failure(reason)',
        'return packet',
      )
    } else {
      steps.push(`return ${build}`)
    }

    const preamble = ['let at = start', 'let depth = 0']
    return Compiled.build<DirectRead<P>>(
      context.parameters,
      context.values,
      [
        'return function fastRead(bytes, start, end) {',
        ...preamble,
        context.nesting.settle(steps),
        '}',
      ].join('\n'),
    )
  }

  /**
   * Emits direct byte read statements for a field sequence, coalescing fixed-width bounds checks
   * @param items ordered fields and variable bindings
   * @param context compilation state
   * @param checked whether an outer bounds check already covers every item
   * @param staticDepth current inlined nested packet depth
   * @param inHelper whether emitting inside a nested helper function
   */
  private static emitSequence(
    items: readonly DirectReadItem[],
    context: DirectContext,
    checked = false,
    staticDepth = 0,
    inHelper = false,
  ): string[] {
    const steps: string[] = []
    if (checked) {
      for (const item of items) {
        const step = DirectReadCompiler.emitField(
          item.field,
          item.valueName,
          item.tag,
          context,
          true,
          staticDepth,
          inHelper,
        )
        steps.push(step)
      }

      return steps
    }

    let index = 0

    while (index < items.length) {
      const item = items[index]
      if (item === undefined) {
        index += 1
        continue
      }

      const firstWidth = BinaryTraits.width(item.field)
      if (firstWidth === null) {
        const step = DirectReadCompiler.emitField(
          item.field,
          item.valueName,
          item.tag,
          context,
          false,
          staticDepth,
          inHelper,
        )
        steps.push(step)
        index += 1
        continue
      }

      let total = firstWidth
      let runEnd = index + 1
      while (runEnd < items.length) {
        const next = items[runEnd]
        if (next === undefined) break

        const nextWidth = BinaryTraits.width(next.field)
        if (nextWidth === null) break

        total += nextWidth
        runEnd += 1
      }

      if (total === 1) {
        const check = "if (at >= end) throw new Failure('Packet is too short')"
        context.written += check.length
        steps.push(check)
      } else if (total > 1) {
        const check = `if (at + ${String(total)} > end) throw new Failure('Packet is too short')`
        context.written += check.length
        steps.push(check)
      }

      for (let cursor = index; cursor < runEnd; cursor++) {
        const current = items[cursor]
        if (current === undefined) continue

        const step = DirectReadCompiler.emitField(
          current.field,
          current.valueName,
          current.tag,
          context,
          true,
          staticDepth,
          inHelper,
        )
        steps.push(step)
      }

      index = runEnd
    }

    return steps
  }

  /**
   * Direct byte read statements for one field
   * @param field field descriptor
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param context compilation state
   * @param checked whether a coalesced bounds check already covers this field
   * @param staticDepth current inlined nested packet depth
   * @param inHelper whether emitting inside a nested helper function
   */
  public static emitField(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DirectContext,
    checked = false,
    staticDepth = 0,
    inHelper = false,
  ): string {
    return FieldFamily.run<
      [string, string, DirectContext, boolean, number, boolean],
      string
    >(
      DirectReadCompiler.table,
      field,
      value,
      tag,
      context,
      checked,
      staticDepth,
      inHelper,
    )
  }

  /**
   * Adds non-child source characters to the budget counter
   * @param context compilation state
   * @param code emitted source text
   * @param inner source characters already counted by children
   */
  private static account(
    context: DirectContext,
    code: string,
    inner = 0,
  ): string {
    context.written += code.length - inner
    return code
  }

  /**
   * Adds a field's own rules to the end of its read
   * @param field what it holds
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param context compilation state
   * @param code statements reading it
   */
  private static ruled(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DirectContext,
    code: string,
  ): string {
    return new DirectRules(field, value, tag, context).fuse(code, '')
  }

  /**
   * Statements for one item of a list, set or map
   * @param trusting whether the item might take no bytes
   * @param name what to call the item in errors
   * @param tag suffix for helper variables
   * @param lines statements reading the item
   */
  private static guarded(
    trusting: boolean,
    name: string,
    tag: string,
    lines: readonly string[],
  ): readonly string[] {
    if (!trusting) return lines

    return [
      `const ib_${tag} = at`,
      ...lines,
      `if (at === ib_${tag}) throw new Failure('${name} is empty')`,
    ]
  }

  /**
   * Statements reading a nested packet
   * @param type nested packet class
   * @param value variable to fill
   * @param context compilation state
   */
  private static emitNested(
    type: SchemaType<unknown>,
    value: string,
    context: DirectContext,
  ): string {
    return context.nesting.read(type, value, (id: number): readonly string[] =>
      DirectReadCompiler.nestedSteps(type, id, context),
    )
  }

  /**
   * Statements reading a nested packet into `made`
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
    const nestedMaker = Packet.maker<unknown>(type)
    const typeParam = `nt_${String(helperId)}`
    const schemaParam = `ns_${String(helperId)}`
    const makerParam = `nm_${String(helperId)}`
    context.parameters.push(typeParam, schemaParam)
    context.values.push(type, nestedSchema)
    if (nestedMaker !== null) {
      context.parameters.push(makerParam)
      context.values.push(nestedMaker)
    }

    const nestedSteps: string[] = [
      `if (depth >= ${String(DirectBits.deepest)}) throw new Failure('Packet is too deep')`,
      'depth += 1',
    ]
    const nestedSequence: DirectReadItem[] = []
    const nestedFields: string[] = []
    const nestedArgs: string[] = []
    for (let index = 0; index < nestedSchema.entries.length; index++) {
      const entry = nestedSchema.entries[index]
      if (entry === undefined) continue

      const fieldVar = `nv_${String(helperId)}_${String(index)}`
      nestedSequence.push({
        field: entry.field,
        valueName: fieldVar,
        tag: `n${String(helperId)}_${String(index)}`,
      })
      nestedFields.push(`${Compiled.key(entry.name)}: ${fieldVar}`)
      nestedArgs.push(fieldVar)
    }

    const nestedBody = DirectReadCompiler.emitSequence(
      nestedSequence,
      context,
      false,
      0,
      true,
    )
    nestedSteps.push(...nestedBody)

    const build =
      nestedMaker === null
        ? `${typeParam}.from({ ${nestedFields.join(', ')} })`
        : `new ${makerParam}(${nestedArgs.join(', ')})`
    nestedSteps.push(`made = ${build}`)
    if (nestedSchema.rules.length > 0) {
      nestedSteps.push(
        `const nr = ${schemaParam}.breach(made)`,
        'if (nr !== null) throw new Failure(nr)',
      )
    }

    nestedSteps.push('depth -= 1')
    return nestedSteps
  }
}
