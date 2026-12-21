import { EncoderError, type RuntimeBytes } from '@netifyjs/netify'

import { Compiled } from '../../../compiled/index.ts'
import type { FieldType } from '../../../field/base/index.ts'
import { OptionalField } from '../../../field/optional/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import { Stash } from '../../../stash/index.ts'
import type { TreeFields } from '../../../tree/index.ts'
import { JsonWire } from '../../wire/index.ts'
import type { ByteBound } from '../bound/index.ts'
import { JsonWriteContainers } from '../containers/index.ts'
import type { JsonWriteContext } from '../context/index.ts'
import type { WriteEmitter } from '../emitter/index.ts'
import type { WriteHelper } from '../helper/index.ts'
import { JsonWriteIsland } from '../island/index.ts'
import type { FastBytes } from '../pair/index.ts'
import type { WritePlan } from '../plan/index.ts'
import { JsonWritePrimitives } from '../primitives/index.ts'
import type { ByteWriter } from '../writer/index.ts'

/**
 * Compiles direct JSON byte sizers and writers for supported packet schemas
 * @class
 */
export class JsonByteWriter {
  /**
   * Recursive write value emitter passed to container helpers
   */
  private static readonly emitDelegate: WriteEmitter = (
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    context: JsonWriteContext,
  ): WritePlan =>
    JsonByteWriter.emitValue(field, value, tag, sizeVar, failReturn, context)

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Compiles a direct JSON byte sizer and writer for supported schemas, or null
   * @param tag property naming the packet's type
   * @param name the packet's wire name
   * @param delimiter trailing frame byte
   * @param type the packet class
   * @param runtimeBytes runtime byte conversion helpers
   */
  public static compile<P>(
    tag: string,
    name: string,
    delimiter: number,
    type: SchemaType<P>,
    runtimeBytes: RuntimeBytes,
    treeFields: TreeFields,
  ): FastBytes {
    const schema = type.schema
    const entries = schema.entries
    const context: JsonWriteContext = {
      boundParameters: [],
      boundValues: [],
      boundHelpers: [],
      writeParameters: ['Failure', 'plainText', 'runtimeBytes'],
      writeValues: [EncoderError, JsonWire.plainText, runtimeBytes],
      writeHelpers: [],
      helperNames: new Map<unknown, WriteHelper>(),
      nextHelper: 0,
      nextChunk: 0,
      fields: treeFields,
      stash: new Stash(),
      stashes: false,
    }
    const boundSteps: string[] = []
    const writeSteps: string[] = []
    let fixed = 0

    if (schema.rules.length > 0) {
      context.writeParameters.push('schema')
      context.writeValues.push(schema)
      writeSteps.push(
        'const reason = schema.breach(packet)',
        'if (reason !== null) throw new Failure(reason)',
      )
    }

    const opening = JsonWire.encodeUtf8(
      `{${JSON.stringify(tag)}:${JSON.stringify(name)}`,
    )
    fixed += opening.length
    writeSteps.push(...JsonWritePrimitives.emitStaticLiteral(opening, context))

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const field = entry.field
      const key = Compiled.key(entry.name)
      const valueName = `v${String(index)}`
      const tagName = String(index)
      const keyBytes = JsonWire.encodeUtf8(`,${JSON.stringify(entry.name)}:`)
      if (field instanceof OptionalField) {
        const inner = JsonByteWriter.emitValue(
          field.inner,
          valueName,
          `${tagName}_o`,
          'size',
          '-1',
          context,
        )

        boundSteps.push(
          `const ${valueName} = packet[${key}]`,
          `if (${valueName} !== null) {`,
          `size += ${String(keyBytes.length + inner.fixed)}`,
          ...inner.bound,
          '}',
        )
        writeSteps.push(
          `const ${valueName} = packet[${key}]`,
          `if (${valueName} !== null) {`,
          ...JsonWritePrimitives.emitStaticLiteral(keyBytes, context),
          ...inner.write,
          '}',
        )
        if (field.rules.length > 0) {
          const ruleParam = `rf_${tagName}`
          context.writeParameters.push(ruleParam)
          context.writeValues.push(field)
          writeSteps.push(
            `const rr_${tagName} = ${ruleParam}.breach(${valueName})`,
            `if (rr_${tagName} !== null) throw new Failure(rr_${tagName})`,
          )
        }
      } else {
        const step = JsonByteWriter.emitValue(
          field,
          valueName,
          tagName,
          'size',
          '-1',
          context,
        )

        fixed += keyBytes.length + step.fixed
        if (step.bound.length > 0) {
          boundSteps.push(`const ${valueName} = packet[${key}]`, ...step.bound)
        }

        writeSteps.push(
          `const ${valueName} = packet[${key}]`,
          ...JsonWritePrimitives.emitStaticLiteral(keyBytes, context),
          ...step.write,
        )
      }
    }

    const closing = JsonWire.encodeUtf8(`}${delimiter === 0x0a ? '\n' : '\0'}`)
    fixed += closing.length
    writeSteps.push(...JsonWritePrimitives.emitStaticLiteral(closing, context))
    writeSteps.push('return at - offset')

    const boundPreamble = [
      `let size = ${String(fixed)}`,
      'let depth = 0',
      ...context.boundHelpers,
    ]
    const writePreamble = [
      'let at = offset',
      'let depth = 0',
      ...context.writeHelpers,
    ]

    if (context.stashes) {
      context.boundParameters.push('held')
      context.boundValues.push(context.stash)
      context.writeParameters.push('held')
      context.writeValues.push(context.stash)
      boundPreamble.push('const stash = []')
      boundSteps.push('held.keep(packet, stash)')
      writePreamble.push(
        'const stash = held.take(packet)',
        'if (stash === null) return -1',
        'let taken = 0',
      )
    }

    const bound = Compiled.build<ByteBound>(
      context.boundParameters,
      context.boundValues,
      [
        'return function bound(packet) {',
        ...boundPreamble,
        ...boundSteps,
        'return size',
        '}',
      ].join('\n'),
    )
    const write = Compiled.build<ByteWriter>(
      context.writeParameters,
      context.writeValues,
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
   * Statements bounding and writing one JSON field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name for bound steps
   * @param failReturn expression returned on escape fallback
   * @param context compilation state
   */
  private static emitValue(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    context: JsonWriteContext,
  ): WritePlan {
    const plan = JsonByteWriter.emitBody(
      field,
      value,
      tag,
      sizeVar,
      failReturn,
      context,
    )
    if (plan === null) {
      return JsonWriteIsland.emit(field, value, tag, sizeVar, context)
    }

    if (field.rules.length === 0) return plan

    const ruleParam = `rf_${tag}`
    context.writeParameters.push(ruleParam)
    context.writeValues.push(field)
    return {
      fixed: plan.fixed,
      bound: plan.bound,
      write: [
        ...plan.write,
        `const rr_${tag} = ${ruleParam}.breach(${value})`,
        `if (rr_${tag} !== null) throw new Failure(rr_${tag})`,
      ],
    }
  }

  /**
   * Unwrapped bound and write statements for one JSON field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name for bound steps
   * @param failReturn expression returned on escape fallback
   * @param context compilation state
   */
  private static emitBody(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    context: JsonWriteContext,
  ): WritePlan | null {
    const primitive = JsonWritePrimitives.emit(
      field,
      value,
      tag,
      sizeVar,
      failReturn,
      context,
    )
    if (primitive !== null) return primitive

    return JsonWriteContainers.emit(
      field,
      value,
      tag,
      sizeVar,
      failReturn,
      context,
      JsonByteWriter.emitDelegate,
    )
  }
}
