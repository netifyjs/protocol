import { Runtime, type RuntimeBytes } from '@netifyjs/netify'

import { Compiled } from '../../../../compiled/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import type {
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../../../field/discriminated/index.ts'
import { FallbackField } from '../../../../field/fallback/index.ts'
import {
  type FamilyTable,
  FieldFamily,
} from '../../../../field/family/index.ts'
import type { ListField } from '../../../../field/list/index.ts'
import type { MapField } from '../../../../field/map/index.ts'
import type { NestedField } from '../../../../field/nested/index.ts'
import { OptionalField } from '../../../../field/optional/index.ts'
import type { SetField } from '../../../../field/set/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import type { TransformField } from '../../../../field/transform/index.ts'
import type { TupleField } from '../../../../field/tuple/index.ts'
import type { UnionField } from '../../../../field/union/index.ts'
import { Packet } from '../../../../packet/index.ts'
import type { SchemaEntry, SchemaType } from '../../../../schema/index.ts'
import type { TreeFields } from '../../../tree/index.ts'
import { XmlShape } from '../../shape/index.ts'
import { XmlScanner } from '../../scanner/index.ts'
import { XmlFrame } from '../../frame/index.ts'
import type { XmlByteReader } from '../decoder/index.ts'
import { XmlReadElement } from '../element/index.ts'
import type { XmlReadEmitter } from '../emitter/index.ts'
import { XmlReadScalars } from '../scalars/index.ts'
import { XmlReadState } from '../state/index.ts'

/**
 * Compiles canonical XML direct byte readers for supported schemas
 * @class
 */
export class XmlReadCompiler {
  /**
   * Text of any length
   */
  private static readonly anyText: TextField = new TextField({})

  /**
   * Cached runtime byte helpers
   */
  private static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Families left to an island
   */
  private static readonly none = (): null => null

  /**
   * Reads values with nothing inside
   * @param field what it holds
   * @param value variable it goes through
   * @param tag suffix for helper variables
   * @param state compilation state
   */
  private static readonly leaf = (
    field: FieldType<unknown>,
    value: string,
    tag: string,
    state: XmlReadState,
  ): string | null => XmlReadScalars.emit(field, value, tag, state)

  /**
   * How every family is read
   */
  private static readonly table: FamilyTable<
    [string, string, XmlReadState],
    string | null
  > = {
    number: XmlReadCompiler.leaf,
    quantized: XmlReadCompiler.leaf,
    bigint: XmlReadCompiler.leaf,
    boolean: XmlReadCompiler.leaf,
    text: XmlReadCompiler.leaf,
    bytes: XmlReadCompiler.leaf,
    uuid: XmlReadCompiler.leaf,
    flags: XmlReadCompiler.leaf,
    date: XmlReadCompiler.leaf,
    choice: XmlReadCompiler.leaf,
    literal: XmlReadCompiler.leaf,
    list: (
      field: ListField<unknown>,
      value: string,
      tag: string,
      state: XmlReadState,
    ): string | null => {
      const itemVar = `li_${tag}`
      const itemStep = XmlReadCompiler.emitEach(
        XmlFrame.item,
        field.item,
        itemVar,
        `${tag}_l`,
        state,
      )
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
        `while (${XmlReadElement.starts(XmlFrame.item, field.item)}) {`,
        `if (depth > ${String(XmlScanner.deepest)}) return null`,
        maxLine,
        itemStep,
        `${value}.push(${itemVar})`,
        '}',
        'depth -= 1',
        minLine,
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    },
    set: (
      field: SetField<unknown>,
      value: string,
      tag: string,
      state: XmlReadState,
    ): string | null => {
      const itemVar = `si_${tag}`
      const itemStep = XmlReadCompiler.emitEach(
        XmlFrame.item,
        field.item,
        itemVar,
        `${tag}_s`,
        state,
      )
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
        `while (${XmlReadElement.starts(XmlFrame.item, field.item)}) {`,
        `if (depth > ${String(XmlScanner.deepest)}) return null`,
        maxLine,
        itemStep,
        `if (${value}.has(${itemVar})) return null`,
        `${value}.add(${itemVar})`,
        '}',
        'depth -= 1',
        minLine,
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    },
    tuple: (
      field: TupleField<readonly unknown[]>,
      value: string,
      tag: string,
      state: XmlReadState,
    ): string | null => {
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
        if (itemField === undefined) continue

        const itemVar = `ti_${tag}_${String(index)}`
        steps.push(
          `let ${itemVar}`,
          XmlReadElement.emit(
            XmlFrame.item,
            itemField,
            itemVar,
            `${tag}_t${String(index)}`,
            state,
            XmlReadCompiler.emitValue,
          ),
        )
        vars.push(itemVar)
      }

      if (field.items.length > 0) steps.push('depth -= 1')
      steps.push(`${value} = [${vars.join(', ')}]`)
      return steps.join('\n')
    },
    map: (
      field: MapField<unknown, unknown>,
      value: string,
      tag: string,
      state: XmlReadState,
    ): string | null => {
      const keyVar = `mk_${tag}`
      const valVar = `mv_${tag}`
      const keyStep = XmlReadCompiler.emitValue(
        field.key,
        keyVar,
        `${tag}_mk`,
        state,
      )
      const valStep = XmlReadElement.emit(
        XmlFrame.pair,
        field.value,
        valVar,
        `${tag}_mv`,
        state,
        XmlReadCompiler.emitValue,
      )
      const entryOpen = XmlScanner.textEncoder.encode('<item><item>')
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
        `let ${valVar}`,
        valStep,
        `if (${value}.has(${keyVar})) return null`,
        `${value}.set(${keyVar}, ${valVar})`,
        '}',
        'depth -= 2',
        minLine,
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    },
    union: (
      field: UnionField<unknown>,
      value: string,
      tag: string,
      state: XmlReadState,
    ): string | null => XmlReadCompiler.emitUnion(field, value, tag, state),
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      value: string,
      tag: string,
      state: XmlReadState,
    ): string | null => {
      const open = XmlScanner.textEncoder.encode(`<${field.tag}>`)
      const cases = field.entries.map((entry): string => {
        const rest = XmlScanner.textEncoder.encode(
          `${XmlShape.escape(entry.name)}</${field.tag}>`,
        )
        const step = XmlReadCompiler.emitNested(entry.type, value, state)
        return `if (${XmlReadScalars.emitByteCondition(rest)}) {\nat += ${String(rest.length)}\n${step}\n}`
      })
      return [
        XmlReadScalars.emitByteMatch(open),
        cases.join('\nelse '),
        'else return null',
      ].join('\n')
    },
    optional: XmlReadCompiler.none,
    nested: (
      field: NestedField<unknown>,
      value: string,
      tag: string,
      state: XmlReadState,
    ): string | null => XmlReadCompiler.emitNested(field.type, value, state),
    json: XmlReadCompiler.none,
    transform: (
      field: TransformField<unknown, unknown>,
      value: string,
      tag: string,
      state: XmlReadState,
    ): string | null =>
      state.decoded(field, value, tag, (wire: string): string =>
        XmlReadCompiler.emitValue(field.inner, wire, `${tag}_w`, state),
      ),
    fallback: (
      field: FallbackField<unknown>,
      value: string,
      tag: string,
      state: XmlReadState,
    ): string | null =>
      XmlReadCompiler.emitValue(field.inner, value, `${tag}_d`, state),
    custom: XmlReadCompiler.none,
  }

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
    treeFields: TreeFields,
  ): XmlByteReader {
    const schema = type.schema
    const maker = Packet.maker<P>(type)
    const state = new XmlReadState(
      ['type', 'runtimeBytes', 'pow10', 'Scanner'],
      [type, XmlReadCompiler.runtimeBytes, XmlScanner.pow10, XmlScanner],
      treeFields,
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
    const trailing = XmlReadCompiler.emitEntries(
      schema.entries,
      'v',
      '',
      steps,
      fields,
      args,
      state,
    )
    const closing = XmlScanner.textEncoder.encode(`${trailing}</${name}>`)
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

    const preamble = ['let at = start', 'let depth = 2']
    return Compiled.build<XmlByteReader>(
      state.parameters,
      state.values,
      [
        'return function readBytes(bytes, start, end) {',
        ...preamble,
        state.nesting.settle(steps),
        '}',
      ].join('\n'),
    )
  }

  /**
   * Appends byte-reading steps for all entries of a schema and returns any trailing close tag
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
  ): string {
    let pending = ''

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const field = entry.field
      const valueName = `${varPrefix}${String(index)}`
      const tag = `${tagPrefix}${String(index)}`
      const optional = field instanceof OptionalField
      const fallback = FallbackField.is(field)
      if (!optional && !fallback && !XmlFrame.nullable(field)) {
        const open = XmlScanner.textEncoder.encode(`${pending}<${entry.name}>`)
        steps.push(
          XmlReadScalars.emitByteMatch(open),
          `let ${valueName}`,
          XmlReadCompiler.emitValue(field, valueName, tag, state),
        )
        pending = `</${entry.name}>`
      } else {
        if (pending.length > 0) {
          steps.push(
            XmlReadScalars.emitByteMatch(
              XmlScanner.textEncoder.encode(pending),
            ),
          )
          pending = ''
        }

        const frame = XmlFrame.of(entry.name)
        if (!optional && !fallback) {
          steps.push(
            `let ${valueName}`,
            XmlReadElement.emit(
              frame,
              field,
              valueName,
              tag,
              state,
              XmlReadCompiler.emitValue,
            ),
          )
        } else {
          const inner = field.inner
          const body = XmlFrame.nullable(inner)
            ? XmlReadElement.emit(
                frame,
                inner,
                valueName,
                `${tag}_o`,
                state,
                XmlReadCompiler.emitValue,
              )
            : [
                `at += ${String(frame.open.length)}`,
                XmlReadElement.rest(
                  frame,
                  inner,
                  valueName,
                  `${tag}_o`,
                  state,
                  XmlReadCompiler.emitValue,
                ),
              ].join('\n')
          const code = [
            optional ? `let ${valueName} = null` : `let ${valueName}`,
            `if (${XmlReadElement.starts(frame, inner)}) {`,
            body,
            '}',
          ]
          if (!optional) {
            state.bind(`ff_${tag}`, field)
            code.push(`else ${valueName} = ff_${tag}.fresh()`)
          }

          steps.push(state.ruled(field, valueName, tag, code.join('\n')))
        }
      }

      fields.push(`${Compiled.key(entry.name)}: ${valueName}`)
      args.push(valueName)
    }

    return pending
  }

  /**
   * Statements for what's between a value's tags, its own rules included
   * @param field what it holds
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param state compilation state
   */
  private static readonly emitValue: XmlReadEmitter = (
    field: FieldType<unknown>,
    value: string,
    tag: string,
    state: XmlReadState,
  ): string => {
    const code = XmlReadCompiler.emitBody(field, value, tag, state)
    if (code !== null) return state.ruled(field, value, tag, code)

    const text = `is_${tag}`
    return [
      `let ${text}`,
      XmlReadScalars.emitReadText(XmlReadCompiler.anyText, text, `${tag}_i`),
      state.plain(field, value, tag, text),
    ].join('\n')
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
    return FieldFamily.run<[string, string, XmlReadState], string | null>(
      XmlReadCompiler.table,
      field,
      value,
      tag,
      state,
    )
  }

  /**
   * Statements reading one item of a list or set
   * @param frame the tags
   * @param field what it holds
   * @param value variable to declare and fill
   * @param tag suffix for helper variables
   * @param state compilation state
   */
  private static emitEach(
    frame: XmlFrame,
    field: FieldType<unknown>,
    value: string,
    tag: string,
    state: XmlReadState,
  ): string {
    if (XmlFrame.nullable(field)) {
      return [
        `let ${value}`,
        XmlReadElement.emit(
          frame,
          field,
          value,
          tag,
          state,
          XmlReadCompiler.emitValue,
        ),
      ].join('\n')
    }

    return [
      `at += ${String(frame.open.length)}`,
      `let ${value}`,
      XmlReadElement.rest(
        frame,
        field,
        value,
        tag,
        state,
        XmlReadCompiler.emitValue,
      ),
    ].join('\n')
  }

  /**
   * Statements reading whichever union member the element names
   * @param field the union field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param state compilation state
   */
  private static emitUnion(
    field: UnionField<unknown>,
    value: string,
    tag: string,
    state: XmlReadState,
  ): string {
    const cases = field.members.map(
      (member: FieldType<unknown>, index: number): string => {
        const frame = XmlFrame.of(`_${String(index)}`)
        const code = XmlReadElement.emit(
          frame,
          member,
          value,
          `${tag}_u${String(index)}`,
          state,
          XmlReadCompiler.emitValue,
        )
        return `if (${XmlReadElement.starts(frame, member)}) {\n${code}\n}`
      },
    )

    return [
      `if (depth >= ${String(XmlScanner.deepest)}) return null`,
      'depth += 1',
      cases.join('\nelse '),
      'else return null',
      'depth -= 1',
    ].join('\n')
  }

  /**
   * Statements reading a nested packet's fields into a variable
   * @param type nested packet class
   * @param value variable to fill
   * @param state compilation state
   */
  private static emitNested(
    type: SchemaType<unknown>,
    value: string,
    state: XmlReadState,
  ): string {
    return state.nesting.read(type, value, (id: number): readonly string[] =>
      XmlReadCompiler.nestedSteps(type, id, state),
    )
  }

  /**
   * Statements reading a nested packet's fields into `made`
   * @param type nested packet class
   * @param helperId number its variables carry
   * @param state compilation state
   */
  private static nestedSteps(
    type: SchemaType<unknown>,
    helperId: number,
    state: XmlReadState,
  ): readonly string[] {
    const nestedSchema = type.schema

    const nestedMaker = Packet.maker<unknown>(type)
    const typeParam = `nt_${String(helperId)}`
    const makerParam = `nm_${String(helperId)}`
    const schemaParam = `ns_${String(helperId)}`
    state.bind(typeParam, type)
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
    const trailing = XmlReadCompiler.emitEntries(
      nestedSchema.entries,
      `nv_${String(helperId)}_`,
      `n${String(helperId)}_`,
      nestedSteps,
      nestedFields,
      nestedArgs,
      state,
    )
    if (trailing.length > 0) {
      nestedSteps.push(
        XmlReadScalars.emitByteMatch(XmlScanner.textEncoder.encode(trailing)),
      )
    }
    const build =
      nestedMaker === null
        ? `${typeParam}.from({ ${nestedFields.join(', ')} })`
        : `new ${makerParam}(${nestedArgs.join(', ')})`
    if (nestedSchema.rules.length > 0) {
      nestedSteps.push(
        'depth -= 1',
        `made = ${build}`,
        `if (${schemaParam}.breach(made) !== null) return null`,
      )
    } else {
      nestedSteps.push('depth -= 1', `made = ${build}`)
    }

    return nestedSteps
  }
}
