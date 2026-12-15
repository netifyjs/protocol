import { Runtime, type RuntimeBytes } from '@netifyjs/netify'

import { Compiled } from '../../../../../compiled/index.ts'
import type { FieldType } from '../../../../../field/base/index.ts'
import { ListField } from '../../../../../field/list/index.ts'
import { MapField } from '../../../../../field/map/index.ts'
import { NestedField } from '../../../../../field/nested/index.ts'
import { OptionalField } from '../../../../../field/optional/index.ts'
import { SetField } from '../../../../../field/set/index.ts'
import { TupleField } from '../../../../../field/tuple/index.ts'
import { Packet } from '../../../../../packet/index.ts'
import type { SchemaEntry, SchemaType } from '../../../../../schema/index.ts'
import { XmlScanner } from '../../../scanner/index.ts'
import type { XmlByteReader } from '../decoder/index.ts'
import { XmlReadScalars } from '../scalars/index.ts'
import { XmlReadState } from '../state/index.ts'

/**
 * Compiles canonical XML direct byte readers for supported schemas
 * @class
 */
export class XmlReadCompiler {
  /**
   * Cached runtime byte helpers
   */
  private static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Compiles a canonical XML byte reader for supported schemas, or null
   * @param name root element name
   * @param type the packet class
   */
  public static compile<P>(
    name: string,
    type: SchemaType<P>,
  ): XmlByteReader | null {
    const schema = type.schema
    const maker = Packet.maker<P>(type)
    const state = new XmlReadState(
      ['type', 'runtimeBytes', 'pow10', 'Scanner'],
      [type, XmlReadCompiler.runtimeBytes, XmlScanner.pow10, XmlScanner],
    )
    if (maker !== null) {
      state.bind('make', maker)
    }

    if (schema.rules.length > 0) {
      state.bind('schema', schema)
    }

    const steps: string[] = []
    const fields: string[] = []
    const args: string[] = []
    const ok = XmlReadCompiler.emitEntries(
      schema.entries,
      'v',
      '',
      steps,
      fields,
      args,
      state,
    )
    if (!ok) return null

    const closing = XmlScanner.textEncoder.encode(`</${name}>`)
    steps.push(XmlReadScalars.emitByteMatch(closing))
    steps.push('if (at !== end) return null')
    const build =
      maker === null
        ? `type.from({ ${fields.join(', ')} })`
        : `new make(${args.join(', ')})`
    if (schema.rules.length > 0) {
      steps.push(
        `const packet = ${build}`,
        'if (schema.breach(packet) !== null) return null',
        'return packet',
      )
    } else {
      steps.push(`return ${build}`)
    }

    const preamble = ['let at = start', 'let depth = 2', ...state.helpers]
    return Compiled.build<XmlByteReader>(
      state.parameters,
      state.values,
      [
        'return function readBytes(bytes, start, end) {',
        ...preamble,
        ...steps,
        '}',
      ].join('\n'),
    )
  }

  /**
   * Appends byte-reading steps for all entries of a schema
   * @param entries schema entries in wire order
   * @param varPrefix prefix for value variable names
   * @param tagPrefix prefix for helper suffixes
   * @param steps destination statement list
   * @param fields destination object property list
   * @param args destination positional argument list
   * @param state compilation state
   */
  private static emitEntries(
    entries: readonly SchemaEntry[],
    varPrefix: string,
    tagPrefix: string,
    steps: string[],
    fields: string[],
    args: string[],
    state: XmlReadState,
  ): boolean {
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const field = entry.field
      const valueName = `${varPrefix}${String(index)}`
      const tag = `${tagPrefix}${String(index)}`
      const openBytes = XmlScanner.textEncoder.encode(`<${entry.name}>`)
      const closeBytes = XmlScanner.textEncoder.encode(`</${entry.name}>`)
      if (field instanceof OptionalField) {
        const innerStep = XmlReadCompiler.emitValue(
          field.inner,
          valueName,
          `${tag}_o`,
          state,
        )
        if (innerStep === null) return false

        steps.push(
          `let ${valueName} = null`,
          `if (${XmlReadScalars.emitByteCondition(openBytes)}) {`,
          `at += ${String(openBytes.length)}`,
          innerStep,
          XmlReadScalars.emitByteMatch(closeBytes),
          '}',
        )
        if (field.rules.length > 0) {
          const ruleParam = `rf_${tag}`
          state.bind(ruleParam, field)
          steps.push(
            `if (${ruleParam}.breach(${valueName}) !== null) return null`,
          )
        }
      } else {
        const valueStep = XmlReadCompiler.emitValue(
          field,
          valueName,
          tag,
          state,
        )
        if (valueStep === null) return false

        steps.push(
          XmlReadScalars.emitByteMatch(openBytes),
          `let ${valueName}`,
          valueStep,
          XmlReadScalars.emitByteMatch(closeBytes),
        )
      }

      fields.push(`${Compiled.key(entry.name)}: ${valueName}`)
      args.push(valueName)
    }

    return true
  }

  /**
   * Statements reading one XML element's inner content into an existing variable, or null
   * @param field what it holds
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param state compilation state
   */
  private static emitValue(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    state: XmlReadState,
  ): string | null {
    const code = XmlReadCompiler.emitBody(field, value, tag, state)
    if (code === null || field.rules.length === 0) return code

    const ruleParam = `rf_${tag}`
    state.bind(ruleParam, field)
    return `${code}\nif (${ruleParam}.breach(${value}) !== null) return null`
  }

  /**
   * Unwrapped read statements for one XML element's inner content, or null
   * @param field what it holds
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param state compilation state
   */
  private static emitBody(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    state: XmlReadState,
  ): string | null {
    const scalar = XmlReadScalars.emit(field, value, tag, state)
    if (scalar !== null) return scalar

    if (field instanceof ListField) {
      if (field.item instanceof OptionalField) return null

      const itemVar = `li_${tag}`
      const itemStep = XmlReadCompiler.emitValue(
        field.item,
        itemVar,
        `${tag}_l`,
        state,
      )
      if (itemStep === null) return null

      const itemOpen = XmlScanner.textEncoder.encode('<item>')
      const itemClose = XmlScanner.textEncoder.encode('</item>')
      const maxLine =
        field.max === null
          ? ''
          : `if (${value}.length >= ${String(field.max)}) return null`
      const minLine =
        field.min === 0
          ? ''
          : `if (${value}.length < ${String(field.min)}) return null`
      return [
        `${value} = []`,
        'depth += 1',
        `while (${XmlReadScalars.emitByteCondition(itemOpen)}) {`,
        `if (depth > ${String(XmlScanner.deepest)}) return null`,
        maxLine,
        `at += ${String(itemOpen.length)}`,
        `let ${itemVar}`,
        itemStep,
        XmlReadScalars.emitByteMatch(itemClose),
        `${value}.push(${itemVar})`,
        '}',
        'depth -= 1',
        minLine,
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    }

    if (field instanceof SetField) {
      if (field.item instanceof OptionalField) return null

      const itemVar = `si_${tag}`
      const itemStep = XmlReadCompiler.emitValue(
        field.item,
        itemVar,
        `${tag}_s`,
        state,
      )
      if (itemStep === null) return null

      const itemOpen = XmlScanner.textEncoder.encode('<item>')
      const itemClose = XmlScanner.textEncoder.encode('</item>')
      const maxLine =
        field.max === null
          ? ''
          : `if (${value}.size >= ${String(field.max)}) return null`
      const minLine =
        field.min === 0
          ? ''
          : `if (${value}.size < ${String(field.min)}) return null`
      return [
        `${value} = new Set()`,
        'depth += 1',
        `while (${XmlReadScalars.emitByteCondition(itemOpen)}) {`,
        `if (depth > ${String(XmlScanner.deepest)}) return null`,
        maxLine,
        `at += ${String(itemOpen.length)}`,
        `let ${itemVar}`,
        itemStep,
        XmlReadScalars.emitByteMatch(itemClose),
        `if (${value}.has(${itemVar})) return null`,
        `${value}.add(${itemVar})`,
        '}',
        'depth -= 1',
        minLine,
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    }

    if (TupleField.is(field)) {
      const itemOpen = XmlScanner.textEncoder.encode('<item>')
      const itemClose = XmlScanner.textEncoder.encode('</item>')
      const steps: string[] =
        field.items.length > 0
          ? [
              `if (depth >= ${String(XmlScanner.deepest)}) return null`,
              'depth += 1',
            ]
          : []
      const vars: string[] = []
      for (let index = 0; index < field.items.length; index++) {
        const itemField = field.items[index]
        if (itemField === undefined || itemField instanceof OptionalField) {
          return null
        }

        const itemVar = `ti_${tag}_${String(index)}`
        const itemStep = XmlReadCompiler.emitValue(
          itemField,
          itemVar,
          `${tag}_t${String(index)}`,
          state,
        )
        if (itemStep === null) return null

        steps.push(
          XmlReadScalars.emitByteMatch(itemOpen),
          `let ${itemVar}`,
          itemStep,
          XmlReadScalars.emitByteMatch(itemClose),
        )
        vars.push(itemVar)
      }

      if (field.items.length > 0) steps.push('depth -= 1')
      steps.push(`${value} = [${vars.join(', ')}]`)
      return steps.join('\n')
    }

    if (field instanceof MapField) {
      if (field.value instanceof OptionalField) return null

      const keyVar = `mk_${tag}`
      const valVar = `mv_${tag}`
      const keyStep = XmlReadCompiler.emitValue(
        field.key,
        keyVar,
        `${tag}_mk`,
        state,
      )
      const valStep = XmlReadCompiler.emitValue(
        field.value,
        valVar,
        `${tag}_mv`,
        state,
      )
      if (keyStep === null || valStep === null) return null

      const entryOpen = XmlScanner.textEncoder.encode('<item><item>')
      const entryMid = XmlScanner.textEncoder.encode('</item><item>')
      const entryClose = XmlScanner.textEncoder.encode('</item></item>')
      const maxLine =
        field.max === null
          ? ''
          : `if (${value}.size >= ${String(field.max)}) return null`
      const minLine =
        field.min === 0
          ? ''
          : `if (${value}.size < ${String(field.min)}) return null`
      return [
        `${value} = new Map()`,
        'depth += 2',
        `while (${XmlReadScalars.emitByteCondition(entryOpen)}) {`,
        `if (depth > ${String(XmlScanner.deepest)}) return null`,
        maxLine,
        `at += ${String(entryOpen.length)}`,
        `let ${keyVar}`,
        keyStep,
        `if (${keyVar} === '__proto__') return null`,
        XmlReadScalars.emitByteMatch(entryMid),
        `let ${valVar}`,
        valStep,
        XmlReadScalars.emitByteMatch(entryClose),
        `if (${value}.has(${keyVar})) return null`,
        `${value}.set(${keyVar}, ${valVar})`,
        '}',
        'depth -= 2',
        minLine,
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    }

    if (field instanceof NestedField) {
      let helper = state.helperFor(field.type)
      if (helper === undefined) {
        const nestedSchema = field.type.schema
        const helperId = state.allocateHelper(field.type)
        helper = `rn_${String(helperId)}`

        const nestedMaker = Packet.maker<unknown>(field.type)
        const typeParam = `nt_${String(helperId)}`
        const makerParam = `nm_${String(helperId)}`
        const schemaParam = `ns_${String(helperId)}`
        state.bind(typeParam, field.type)
        if (nestedMaker !== null) {
          state.bind(makerParam, nestedMaker)
        }

        if (nestedSchema.rules.length > 0) {
          state.bind(schemaParam, nestedSchema)
        }

        const nestedSteps: string[] = [
          `if (depth >= ${String(XmlScanner.deepest)}) return null`,
          'depth += 1',
        ]
        const nestedFields: string[] = []
        const nestedArgs: string[] = []
        const ok = XmlReadCompiler.emitEntries(
          nestedSchema.entries,
          `nv_${String(helperId)}_`,
          `n${String(helperId)}_`,
          nestedSteps,
          nestedFields,
          nestedArgs,
          state,
        )
        if (!ok) return null

        const build =
          nestedMaker === null
            ? `${typeParam}.from({ ${nestedFields.join(', ')} })`
            : `new ${makerParam}(${nestedArgs.join(', ')})`
        if (nestedSchema.rules.length > 0) {
          nestedSteps.push(
            'depth -= 1',
            `const nested = ${build}`,
            `if (${schemaParam}.breach(nested) !== null) return null`,
            'return nested',
          )
        } else {
          nestedSteps.push('depth -= 1', `return ${build}`)
        }

        state.addHelper(
          [`function ${helper}() {`, ...nestedSteps, '}'].join('\n'),
        )
      }

      return `${value} = ${helper}()\nif (${value} === null) return null`
    }

    return null
  }
}
