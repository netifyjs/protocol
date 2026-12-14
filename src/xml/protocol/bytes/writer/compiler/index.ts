import { EncoderError, Runtime, type RuntimeBytes } from '@netifyjs/netify'

import { Compiled } from '../../../../../compiled/index.ts'
import type { FieldType } from '../../../../../field/base/index.ts'
import { NestedField } from '../../../../../field/nested/index.ts'
import { OptionalField } from '../../../../../field/optional/index.ts'
import type { SchemaEntry, SchemaType } from '../../../../../schema/index.ts'
import { XmlShape } from '../../../../shape/index.ts'
import { XmlScanner } from '../../../scanner/index.ts'
import type { XmlByteBound } from '../bound/index.ts'
import { XmlWriteCollections } from '../collections/index.ts'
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
  ): XmlFastBytes | null {
    const schema = type.schema
    if (schema.rules.length > 0) return null

    const state = new XmlWriteState(
      ['Failure', 'plain', 'runtimeBytes'],
      [EncoderError, XmlShape.plain, XmlWriteCompiler.runtimeBytes],
    )
    const boundSteps: string[] = []
    const writeSteps: string[] = []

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
    if (bodyFixed === null) return null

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
  ): number | null {
    let fixed = 0

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const field = entry.field
      if (field.rules.length > 0) return null

      const key = Compiled.key(entry.name)
      const valueName = `${varPrefix}${String(index)}`
      const tagName = `${tagPrefix}${String(index)}`
      const openBytes = XmlScanner.textEncoder.encode(`<${entry.name}>`)
      const closeBytes = XmlScanner.textEncoder.encode(`</${entry.name}>`)
      if (field instanceof OptionalField) {
        const inner = XmlWriteCompiler.emitValue(
          field.inner,
          valueName,
          `${tagName}_o`,
          sizeVar,
          failReturn,
          state,
        )
        if (inner === null) return null

        boundSteps.push(
          `const ${valueName} = packet[${key}]`,
          `if (${valueName} !== null) {`,
          `${sizeVar} += ${String(openBytes.length + closeBytes.length + inner.fixed)}`,
          ...inner.bound,
          '}',
        )
        writeSteps.push(
          `const ${valueName} = packet[${key}]`,
          `if (${valueName} !== null) {`,
          ...state.emitStaticLiteral(openBytes),
          ...inner.write,
          ...state.emitStaticLiteral(closeBytes),
          '}',
        )
      } else {
        const step = XmlWriteCompiler.emitValue(
          field,
          valueName,
          tagName,
          sizeVar,
          failReturn,
          state,
        )
        if (step === null) return null

        fixed += openBytes.length + closeBytes.length + step.fixed
        if (step.bound.length > 0) {
          boundSteps.push(`const ${valueName} = packet[${key}]`, ...step.bound)
        }

        writeSteps.push(
          `const ${valueName} = packet[${key}]`,
          ...state.emitStaticLiteral(openBytes),
          ...step.write,
          ...state.emitStaticLiteral(closeBytes),
        )
      }
    }

    return fixed
  }

  /**
   * Statements bounding and writing one XML field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name for bound steps
   * @param failReturn expression returned on escape fallback
   * @param state compilation state
   */
  private static emitValue(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    state: XmlWriteState,
  ): XmlWritePlan | null {
    if (field.rules.length > 0) return null

    const scalar = XmlWriteScalars.emit(
      field,
      value,
      tag,
      sizeVar,
      failReturn,
      state,
    )
    if (scalar !== null) return scalar

    const collection = XmlWriteCollections.emit(
      field,
      value,
      tag,
      sizeVar,
      failReturn,
      state,
      (
        childField: FieldType<unknown>,
        childValue: string,
        childTag: string,
        childSizeVar: string,
        childFailReturn: string,
        childState: XmlWriteState,
      ): XmlWritePlan | null =>
        XmlWriteCompiler.emitValue(
          childField,
          childValue,
          childTag,
          childSizeVar,
          childFailReturn,
          childState,
        ),
    )
    if (collection !== null) return collection

    if (field instanceof NestedField) {
      let helperId = state.helperIdFor(field.type)
      if (helperId === undefined) {
        const nestedSchema = field.type.schema
        if (nestedSchema.rules.length > 0) return null

        helperId = state.allocateHelper(field.type)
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
          'depth += 1',
        ]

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
        if (nestedFixed === null) return null

        nestedBoundSteps.splice(3, 0, `let local = ${String(nestedFixed)}`)
        nestedBoundSteps.push('depth -= 1', 'return local')
        nestedWriteSteps.push('depth -= 1', 'return true')
        state.addBoundHelper(
          [`function ${boundName}(packet) {`, ...nestedBoundSteps, '}'].join(
            '\n',
          ),
        )
        state.addWriteHelper(
          [`function ${writeName}(packet) {`, ...nestedWriteSteps, '}'].join(
            '\n',
          ),
        )
      }

      const boundName = `bn_${String(helperId)}`
      const writeName = `wn_${String(helperId)}`
      return {
        fixed: 0,
        bound: [
          `const nb_${tag} = ${boundName}(${value})`,
          `if (nb_${tag} < 0) return -1`,
          `${sizeVar} += nb_${tag}`,
        ],
        write: [`if (!${writeName}(${value})) return ${failReturn}`],
      }
    }

    return null
  }
}
