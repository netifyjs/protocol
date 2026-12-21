import { EncoderError, Runtime, type RuntimeBytes } from '@netifyjs/netify'

import { Compiled } from '../../../../../compiled/index.ts'
import type { FieldType } from '../../../../../field/base/index.ts'
import type {
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../../../../field/discriminated/index.ts'
import type { FallbackField } from '../../../../../field/fallback/index.ts'
import {
  type FamilyTable,
  FieldFamily,
} from '../../../../../field/family/index.ts'
import type { NestedField } from '../../../../../field/nested/index.ts'
import { OptionalField } from '../../../../../field/optional/index.ts'
import type { TransformField } from '../../../../../field/transform/index.ts'
import type { UnionField } from '../../../../../field/union/index.ts'
import type { SchemaEntry, SchemaType } from '../../../../../schema/index.ts'
import type { TreeFields, TreeWrite } from '../../../../../tree/index.ts'
import { XmlShape } from '../../../../shape/index.ts'
import { XmlScanner } from '../../../scanner/index.ts'
import { XmlFrame } from '../../frame/index.ts'
import type { XmlByteBound } from '../bound/index.ts'
import { XmlWriteCollections } from '../collections/index.ts'
import { XmlWriteElement } from '../element/index.ts'
import type { XmlWriteEmitter } from '../emitter/index.ts'
import type { XmlByteWriter } from '../encoder/index.ts'
import type { XmlFastBytes } from '../fast/index.ts'
import type { XmlWritePlan } from '../plan/index.ts'
import { XmlWriteScalars } from '../scalars/index.ts'
import { XmlWriteState } from '../state/index.ts'

/**
 * Compiles direct XML byte sizers and writers for supported schemas
 * @class
 */
export class XmlWriteCompiler {
  /**
   * Cached runtime byte helpers
   */
  private static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Families left to an island
   */
  private static readonly none = (): null => null

  /**
   * Writes values with nothing inside
   * @param field what it holds
   * @param value variable it goes through
   * @param tag suffix for helper variables
   * @param sizeVar variable adding up the size
   * @param failReturn expression returned on a fallback
   * @param state compilation state
   */
  private static readonly leaf = (
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    state: XmlWriteState,
  ): XmlWritePlan | null =>
    XmlWriteScalars.emit(field, value, tag, sizeVar, failReturn, state)

  /**
   * Writes values holding several others
   * @param field what it holds
   * @param value variable it goes through
   * @param tag suffix for helper variables
   * @param sizeVar variable adding up the size
   * @param failReturn expression returned on a fallback
   * @param state compilation state
   */
  private static readonly collection = (
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    state: XmlWriteState,
  ): XmlWritePlan | null =>
    XmlWriteCollections.emit(
      field,
      value,
      tag,
      sizeVar,
      failReturn,
      state,
      XmlWriteCompiler.emitValue,
    )

  /**
   * How every family is written
   */
  private static readonly table: FamilyTable<
    [string, string, string, string, XmlWriteState],
    XmlWritePlan | null
  > = {
    number: XmlWriteCompiler.leaf,
    quantized: XmlWriteCompiler.leaf,
    bigint: XmlWriteCompiler.leaf,
    boolean: XmlWriteCompiler.leaf,
    text: XmlWriteCompiler.leaf,
    bytes: XmlWriteCompiler.leaf,
    uuid: XmlWriteCompiler.leaf,
    flags: XmlWriteCompiler.leaf,
    date: XmlWriteCompiler.leaf,
    choice: XmlWriteCompiler.leaf,
    literal: XmlWriteCompiler.leaf,
    list: XmlWriteCompiler.collection,
    set: XmlWriteCompiler.collection,
    tuple: XmlWriteCompiler.collection,
    map: XmlWriteCompiler.collection,
    union: (
      field: UnionField<unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      state: XmlWriteState,
    ): XmlWritePlan | null => {
      const plans = field.members.map(
        (member: FieldType<unknown>, index: number): XmlWritePlan =>
          XmlWriteElement.emit(
            XmlFrame.of(`_${String(index)}`),
            member,
            value,
            `${tag}_u${String(index)}`,
            sizeVar,
            failReturn,
            state,
            XmlWriteCompiler.emitValue,
          ),
      )
      return state.picked(field, value, tag, sizeVar, plans)
    },
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      state: XmlWriteState,
    ): XmlWritePlan | null =>
      XmlWriteCompiler.emitVariants(
        field,
        value,
        tag,
        sizeVar,
        failReturn,
        state,
      ),
    optional: XmlWriteCompiler.none,
    nested: (
      field: NestedField<unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      state: XmlWriteState,
    ): XmlWritePlan | null => {
      const helperId = XmlWriteCompiler.emitHelper(field.type, state)
      return {
        fixed: 0,
        bound: [
          `const nb_${tag} = bn_${String(helperId)}(${value})`,
          `if (nb_${tag} < 0) return -1`,
          `${sizeVar} += nb_${tag}`,
        ],
        write: [`if (!wn_${String(helperId)}(${value})) return ${failReturn}`],
      }
    },
    json: XmlWriteCompiler.none,
    transform: (
      field: TransformField<unknown, unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      state: XmlWriteState,
    ): XmlWritePlan | null =>
      state.encoded(field, value, tag, (wire: string): XmlWritePlan =>
        XmlWriteCompiler.emitValue(
          field.inner,
          wire,
          `${tag}_w`,
          sizeVar,
          failReturn,
          state,
        ),
      ),
    fallback: (
      field: FallbackField<unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      state: XmlWriteState,
    ): XmlWritePlan | null =>
      XmlWriteCompiler.emitValue(
        field.inner,
        value,
        `${tag}_d`,
        sizeVar,
        failReturn,
        state,
      ),
    custom: XmlWriteCompiler.none,
  }

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Compiles a direct XML byte sizer and writer for supported schemas, or null
   * @param name root element name
   * @param delimiter trailing frame byte
   * @param type the packet class
   */
  public static compile<P>(
    name: string,
    delimiter: number,
    type: SchemaType<P>,
    fields: TreeFields,
  ): XmlFastBytes {
    const schema = type.schema
    const state = new XmlWriteState(
      ['Failure', 'plain', 'runtimeBytes'],
      [EncoderError, XmlShape.plain, XmlWriteCompiler.runtimeBytes],
      fields,
    )
    const boundSteps: string[] = []
    const writeSteps: string[] = []

    if (schema.rules.length > 0) {
      state.bindWrite('schema', schema)
      writeSteps.push(
        'const reason = schema.breach(packet)',
        'if (reason !== null) throw new Failure(reason)',
      )
    }

    const rootOpen = XmlScanner.textEncoder.encode(`<${name}>`)
    writeSteps.push(...state.emitStaticLiteral(rootOpen))

    const bodyFixed = XmlWriteCompiler.emitEntries(
      schema.entries,
      'v',
      '',
      'size',
      '-1',
      boundSteps,
      writeSteps,
      state,
    )
    const rootClose = XmlScanner.textEncoder.encode(
      `</${name}>${delimiter === 0x0a ? '\n' : '\0'}`,
    )
    const fixed = rootOpen.length + bodyFixed + rootClose.length
    writeSteps.push(...state.emitStaticLiteral(rootClose))
    writeSteps.push('return at - offset')

    const boundPreamble = [
      `let size = ${String(fixed)}`,
      'let depth = 0',
      ...state.boundHelpers,
    ]
    const writePreamble = [
      'let at = offset',
      'let depth = 0',
      ...state.writeHelpers,
    ]
    state.share(boundPreamble, boundSteps, writePreamble)

    const bound = Compiled.build<XmlByteBound>(
      state.boundParameters,
      state.boundValues,
      [
        'return function bound(packet) {',
        ...boundPreamble,
        ...boundSteps,
        'return size',
        '}',
      ].join('\n'),
    )
    const write = Compiled.build<XmlByteWriter>(
      state.writeParameters,
      state.writeValues,
      [
        'return function writeBytes(packet, target, offset) {',
        ...writePreamble,
        ...writeSteps,
        '}',
      ].join('\n'),
    )

    return { bound, write }
  }

  /**
   * Appends byte-sizing and byte-writing steps for all entries of a schema, or null
   * @param entries schema entries in wire order
   * @param varPrefix prefix for value variable names
   * @param tagPrefix prefix for helper suffixes
   * @param sizeVar accumulator variable name for bound steps
   * @param failReturn expression returned on escape fallback
   * @param boundSteps destination bound statement list
   * @param writeSteps destination write statement list
   * @param state compilation state
   */
  private static emitEntries(
    entries: readonly SchemaEntry[],
    varPrefix: string,
    tagPrefix: string,
    sizeVar: string,
    failReturn: string,
    boundSteps: string[],
    writeSteps: string[],
    state: XmlWriteState,
  ): number {
    let fixed = 0

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const field = entry.field
      const key = Compiled.key(entry.name)
      const valueName = `${varPrefix}${String(index)}`
      const tagName = `${tagPrefix}${String(index)}`
      const frame = XmlFrame.of(entry.name)
      const optional = field instanceof OptionalField
      const step = XmlWriteElement.emit(
        frame,
        optional ? field.inner : field,
        valueName,
        optional ? `${tagName}_o` : tagName,
        sizeVar,
        failReturn,
        state,
        XmlWriteCompiler.emitValue,
      )
      const read = `const ${valueName} = packet[${key}]`
      if (!optional) {
        fixed += step.fixed
        if (step.bound.length > 0) boundSteps.push(read, ...step.bound)

        writeSteps.push(read, ...step.write)
        continue
      }

      boundSteps.push(
        read,
        `if (${valueName} !== null) {`,
        `${sizeVar} += ${String(step.fixed)}`,
        ...step.bound,
        '}',
      )
      const plan = state.ruled(field, valueName, tagName, {
        fixed: 0,
        bound: [],
        write: [`if (${valueName} !== null) {`, ...step.write, '}'],
      })
      writeSteps.push(read, ...plan.write)
    }

    return fixed
  }

  /**
   * Plan for what goes between a value's tags, its own rules included
   * @param field what it holds
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param sizeVar running size in the bound
   * @param failReturn what a failed write returns
   * @param state compilation state
   */
  private static readonly emitValue: XmlWriteEmitter = (
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    state: XmlWriteState,
  ): XmlWritePlan => {
    const plan = XmlWriteCompiler.emitBody(
      field,
      value,
      tag,
      sizeVar,
      failReturn,
      state,
    )
    if (plan !== null) return state.ruled(field, value, tag, plan)

    return state.text(
      XmlWriteCompiler.printer(state.fields.writer(field)),
      value,
      tag,
      sizeVar,
    )
  }

  /**
   * Turns a value into text that's safe between tags
   * @param write turns what the packet holds into a plain value
   */
  private static printer(write: TreeWrite): (value: unknown) => string {
    return (value: unknown): string => XmlShape.escape(String(write(value)))
  }

  /**
   * Unwrapped bound and write statements for one XML field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name for bound steps
   * @param failReturn expression returned on escape fallback
   * @param state compilation state
   */
  private static emitBody(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    state: XmlWriteState,
  ): XmlWritePlan | null {
    return FieldFamily.run<
      [string, string, string, string, XmlWriteState],
      XmlWritePlan | null
    >(XmlWriteCompiler.table, field, value, tag, sizeVar, failReturn, state)
  }

  /**
   * Plan for packets told apart by a tag element
   * @param field the discriminated field
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param sizeVar running size in the bound
   * @param failReturn what a failed write returns
   * @param state compilation state
   */
  private static emitVariants(
    field: DiscriminatedField<DiscriminatedVariants>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    state: XmlWriteState,
  ): XmlWritePlan {
    const owner = `dw_${tag}`
    state.bindBoth(owner, field)

    const bounds: string[] = []
    const writes: string[] = []
    for (const entry of field.entries) {
      const helperId = String(XmlWriteCompiler.emitHelper(entry.type, state))
      const lead = XmlScanner.textEncoder.encode(
        XmlShape.write(field.tag, entry.name),
      )
      bounds.push(
        `case ${String(entry.index)}: nb_${tag} = bn_${helperId}(${value}); ${sizeVar} += ${String(lead.length)}; break`,
      )
      writes.push(
        `case ${String(entry.index)}: {`,
        ...state.emitStaticLiteral(lead),
        `if (!wn_${helperId}(${value})) return ${failReturn}`,
        'break',
        '}',
      )
    }

    return {
      fixed: 0,
      bound: [
        `let nb_${tag} = -1`,
        `switch (${owner}.of(${value})?.index) {`,
        ...bounds,
        '}',
        `if (nb_${tag} < 0) return -1`,
        `${sizeVar} += nb_${tag}`,
      ],
      write: [
        `switch (${owner}.of(${value})?.index) {`,
        ...writes,
        "default: throw new Failure('Variant is unknown')",
        '}',
      ],
    }
  }

  /**
   * Number of the functions sizing and writing a nested packet's fields
   * @param type nested packet class
   * @param state compilation state
   */
  private static emitHelper(
    type: SchemaType<unknown>,
    state: XmlWriteState,
  ): number {
    const known = state.helperIdFor(type)
    if (known !== undefined) return known

    const nestedSchema = type.schema
    const helperId = state.allocateHelper(type)
    const boundName = `bn_${String(helperId)}`
    const writeName = `wn_${String(helperId)}`

    const nestedBoundSteps: string[] = [
      "if (typeof packet !== 'object' || packet === null) return -1",
      `if (depth >= ${String(XmlScanner.deepest)}) return -1`,
      'depth += 1',
    ]
    const nestedWriteSteps: string[] = [
      "if (typeof packet !== 'object' || packet === null) throw new Failure('Packet is invalid')",
      `if (depth >= ${String(XmlScanner.deepest)}) throw new Failure('Value is too deep')`,
    ]
    if (nestedSchema.rules.length > 0) {
      const schemaParam = `ns_${String(helperId)}`
      state.bindWrite(schemaParam, nestedSchema)
      nestedWriteSteps.push(
        `const nr = ${schemaParam}.breach(packet)`,
        'if (nr !== null) throw new Failure(nr)',
      )
    }

    nestedWriteSteps.push('depth += 1')

    const nestedFixed = XmlWriteCompiler.emitEntries(
      nestedSchema.entries,
      `nv_${String(helperId)}_`,
      `n${String(helperId)}_`,
      'local',
      'false',
      nestedBoundSteps,
      nestedWriteSteps,
      state,
    )
    nestedBoundSteps.splice(3, 0, `let local = ${String(nestedFixed)}`)
    nestedBoundSteps.push('depth -= 1', 'return local')
    nestedWriteSteps.push('depth -= 1', 'return true')
    state.addBoundHelper(
      [`function ${boundName}(packet) {`, ...nestedBoundSteps, '}'].join('\n'),
    )
    state.addWriteHelper(
      [`function ${writeName}(packet) {`, ...nestedWriteSteps, '}'].join('\n'),
    )

    return helperId
  }
}
