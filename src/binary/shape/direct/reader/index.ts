import { DecoderError, type Endian } from '@netifyjs/netify'

import { Compiled } from '../../../../compiled/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import { CustomField } from '../../../../field/custom/index.ts'
import { DiscriminatedField } from '../../../../field/discriminated/index.ts'
import { FallbackField } from '../../../../field/fallback/index.ts'
import { JsonField } from '../../../../field/json/index.ts'
import { ListField } from '../../../../field/list/index.ts'
import { MapField } from '../../../../field/map/index.ts'
import { NestedField } from '../../../../field/nested/index.ts'
import { OptionalField } from '../../../../field/optional/index.ts'
import { SetField } from '../../../../field/set/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import { TransformField } from '../../../../field/transform/index.ts'
import { TupleField } from '../../../../field/tuple/index.ts'
import { UnionField } from '../../../../field/union/index.ts'
import { UuidField } from '../../../../field/uuid/index.ts'
import { Packet } from '../../../../packet/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import { BinaryCustom } from '../../custom/index.ts'
import { BinaryFieldInspector } from '../../inspect/index.ts'
import { DirectBits } from '../bits/index.ts'
import type { DirectContext } from '../context/index.ts'
import type { DirectReadItem } from '../item/index.ts'
import { DirectReadPrimitives } from '../primitives/index.ts'
import type { DirectRead } from '../read/index.ts'

/**
 * Compiles direct byte readers for supported binary schemas
 * @class
 */
export class DirectReadCompiler {
  /**
   * Most characters a reader with every nested packet inlined can have
   */
  private static readonly largest: number = 65_536

  /**
   * Characters inlined in a reader that outgrows the largest
   */
  private static readonly roomy: number = 32_768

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
    const parameters: string[] = [
      'type',
      'schema',
      'Failure',
      'Shape',
      'Uuid',
      'Json',
    ]
    const values: unknown[] = [
      type,
      schema,
      DecoderError,
      DirectBits,
      UuidField,
      JsonField,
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
    if (maker !== null) {
      parameters.push('make')
      values.push(maker)
    }

    const context: DirectContext = {
      little: endian === 'little',
      parameters,
      values,
      helpers: [],
      helperNames: new Map<unknown, string>(),
      nextHelper: 0,
      written: 0,
      budget,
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

    const preamble =
      context.helpers.length > 0
        ? ['let at = start', 'let depth = 0', ...context.helpers]
        : ['let at = start']
    return Compiled.build<DirectRead<P>>(
      parameters,
      values,
      [
        'return function fastRead(bytes, start, end) {',
        ...preamble,
        ...steps,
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

      const firstWidth = DirectBits.fixedWidth(item.field)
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

        const nextWidth = DirectBits.fixedWidth(next.field)
        if (nextWidth === null) break

        total += nextWidth
        runEnd += 1
      }

      if (total === 1) {
        steps.push("if (at >= end) throw new Failure('Packet is too short')")
      } else if (total > 1) {
        steps.push(
          `if (at + ${String(total)} > end) throw new Failure('Packet is too short')`,
        )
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
   * Direct byte read statements for one field, or null
   * @param field field descriptor
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param context compilation state
   * @param checked whether a coalesced bounds check already covers this field
   * @param staticDepth current inlined nested packet depth
   * @param inHelper whether emitting inside a nested helper function
   */
  private static emitField(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DirectContext,
    checked = false,
    staticDepth = 0,
    inHelper = false,
  ): string {
    const primitive = DirectReadPrimitives.emit(
      field,
      value,
      tag,
      context,
      checked,
    )
    if (primitive !== null) {
      context.written += primitive.length
      return primitive
    }

    const little = context.little
    const parameters = context.parameters
    const values = context.values
    const owner = `f_${tag}`
    const appendRule = (code: string): string => {
      if (field.rules.length === 0) return code

      parameters.push(owner)
      values.push(field)
      return `${code}\nconst rr_${tag} = ${owner}.breach(${value})\nif (rr_${tag} !== null) throw new Failure(rr_${tag})`
    }

    if (FallbackField.is(field)) {
      const inner = DirectReadCompiler.emitField(
        field.inner,
        value,
        `${tag}_d`,
        context,
        checked,
        staticDepth,
        inHelper,
      )
      return appendRule(inner)
    }

    if (field instanceof OptionalField) {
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
      return appendRule(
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
      )
    }

    if (field instanceof ListField) {
      const trusting =
        BinaryFieldInspector.least(field.item, new Set<unknown>(), 0) === 0
      const minItem = BinaryFieldInspector.least(
        field.item,
        new Set<unknown>(),
        trusting ? 1 : 0,
      )

      const itemChecked = DirectBits.fixedWidth(field.item) !== null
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
      const lines = [DirectBits.emitReadPrefix(field.prefix, countVar, little)]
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
      return appendRule(lines.join('\n'))
    }

    if (field instanceof SetField) {
      const trusting =
        BinaryFieldInspector.least(field.item, new Set<unknown>(), 0) === 0
      const minItem = BinaryFieldInspector.least(
        field.item,
        new Set<unknown>(),
        trusting ? 1 : 0,
      )

      const itemChecked = DirectBits.fixedWidth(field.item) !== null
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
      const lines = [DirectBits.emitReadPrefix(field.prefix, countVar, little)]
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
      return appendRule(lines.join('\n'))
    }

    if (TupleField.is(field)) {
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
      lines.push(`const ${value} = [${itemVars.join(', ')}]`)
      return appendRule(lines.join('\n'))
    }

    if (field instanceof MapField) {
      const trusting = BinaryFieldInspector.pair(field, 0) === 0
      const minPair = BinaryFieldInspector.pair(field, trusting ? 1 : 0)

      const pairChecked =
        DirectBits.fixedWidth(field.key) !== null &&
        DirectBits.fixedWidth(field.value) !== null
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
      const lines = [DirectBits.emitReadPrefix(field.prefix, countVar, little)]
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
      return appendRule(lines.join('\n'))
    }

    if (field instanceof NestedField) {
      const nestedSchema = field.type.schema
      const subDepth = inHelper
        ? null
        : BinaryFieldInspector.staticDepth(field.type)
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
          parameters.push(typeParam)
          values.push(field.type)
        } else {
          parameters.push(makerParam)
          values.push(nestedMaker)
        }

        if (nestedSchema.rules.length > 0) {
          parameters.push(schemaParam)
          values.push(nestedSchema)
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

        return appendRule(nestedBody.join('\n'))
      }

      const helper = DirectReadCompiler.emitNestedHelper(field.type, context)
      return appendRule(`const ${value} = ${helper}()`)
    }

    if (DiscriminatedField.is(field)) {
      const cases: string[] = []
      for (const entry of field.entries) {
        const helper = DirectReadCompiler.emitNestedHelper(entry.type, context)
        cases.push(`case ${String(entry.index)}: ${value} = ${helper}(); break`)
      }

      return appendRule(
        [
          "if (at >= end) throw new Failure('Packet is too short')",
          `let ${value}`,
          'switch (bytes[at++]) {',
          ...cases,
          "default: throw new Failure('Variant is unknown')",
          '}',
        ].join('\n'),
      )
    }

    if (field instanceof UnionField) {
      const cases: string[] = []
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
        cases.push(
          `case ${String(index)}: {\n${memberCode}\n${value} = ${memberVar}\nbreak\n}`,
        )
      }

      return appendRule(
        [
          "if (at >= end) throw new Failure('Packet is too short')",
          `let ${value}`,
          'switch (bytes[at++]) {',
          ...cases,
          "default: throw new Failure('Union is invalid')",
          '}',
        ].join('\n'),
      )
    }

    if (TransformField.is(field)) {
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
      parameters.push(owner)
      values.push(field)
      const lines = [
        innerCode,
        `let ${value}`,
        'try {',
        `${value} = ${owner}.decode(${wireVar})`,
        '} catch (cause) {',
        "throw new Failure('Field is invalid', { cause })",
        '}',
        `if (${owner}.wireFault(${value}) !== null) throw new Failure('Field is invalid')`,
      ]
      if (field.rules.length > 0) {
        lines.push(
          `const rr_${tag} = ${owner}.breach(${value})`,
          `if (rr_${tag} !== null) throw new Failure(rr_${tag})`,
        )
      }

      return lines.join('\n')
    }

    if (field instanceof JsonField) {
      const textVar = `jt_${tag}`
      parameters.push(owner)
      values.push(field)
      return [
        DirectReadPrimitives.emit(
          new TextField({ prefix: field.prefix }),
          textVar,
          `${tag}_j`,
          context,
          false,
        ) ?? '',
        `Json.scan(${textVar}, ${String(field.depth)}, 'Value is too deep')`,
        `let ${value}`,
        'try {',
        `${value} = JSON.parse(${textVar})`,
        '} catch (cause) {',
        "throw new Failure('Field is invalid', { cause })",
        '}',
        `const rr_${tag} = ${owner}.refusal(${value})`,
        `if (rr_${tag} !== null) throw new Failure(rr_${tag})`,
      ].join('\n')
    }

    if (field instanceof CustomField) {
      const customVar = `cr_${tag}`
      parameters.push(customVar)
      values.push(new BinaryCustom(field, little ? 'little' : 'big'))
      return [
        `const ${value} = ${customVar}.read(bytes, at, end)`,
        `at = ${customVar}.at`,
      ].join('\n')
    }

    throw new Error('Field has no binary form')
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
   * Emits or reuses a direct byte reader helper for a nested packet class
   * @param type nested packet class
   * @param context compilation state
   */
  private static emitNestedHelper(
    type: SchemaType<unknown>,
    context: DirectContext,
  ): string {
    const existing = context.helperNames.get(type)
    if (existing !== undefined) return existing

    const helperId = context.nextHelper++
    const helper = `rn_${String(helperId)}`
    context.helperNames.set(type, helper)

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
    nestedSteps.push(`const nested = ${build}`)
    if (nestedSchema.rules.length > 0) {
      nestedSteps.push(
        `const nr = ${schemaParam}.breach(nested)`,
        'if (nr !== null) throw new Failure(nr)',
      )
    }

    nestedSteps.push('depth -= 1', 'return nested')
    context.helpers.push(
      [`function ${helper}() {`, ...nestedSteps, '}'].join('\n'),
    )
    return helper
  }
}
