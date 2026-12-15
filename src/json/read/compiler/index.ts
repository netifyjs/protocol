import type { RuntimeBytes } from '@netifyjs/netify'

import { Compiled } from '../../../compiled/index.ts'
import type { FieldType } from '../../../field/base/index.ts'
import { OptionalField } from '../../../field/optional/index.ts'
import { Packet } from '../../../packet/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import { JsonWire } from '../../wire/index.ts'
import { JsonReadContainers } from '../containers/index.ts'
import type { JsonReadContext } from '../context/index.ts'
import type { ReadEmitter } from '../emitter/index.ts'
import { JsonReadPrimitives } from '../primitives/index.ts'
import type { ByteReader } from '../reader/index.ts'

/**
 * Compiles canonical JSON direct byte readers for supported packet schemas
 * @class
 */
export class JsonByteReader {
  /**
   * Recursive read value emitter passed to container helpers
   */
  private static readonly emitDelegate: ReadEmitter = (
    field: FieldType<unknown>,
    value: string,
    tag: string,
    container: 'object' | 'array',
    context: JsonReadContext,
  ): string | null =>
    JsonByteReader.emitValue(field, value, tag, container, context)

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Compiles a canonical JSON byte reader for supported schemas, or null
   * @param type the packet class
   * @param runtimeBytes runtime byte conversion helpers
   */
  public static compile<P>(
    type: SchemaType<P>,
    runtimeBytes: RuntimeBytes,
  ): ByteReader | null {
    const schema = type.schema
    const entries = schema.entries
    const maker = Packet.maker<P>(type)
    const parameters: string[] = ['type', 'runtimeBytes', 'pow10', 'Wire']
    const values: unknown[] = [type, runtimeBytes, JsonWire.pow10, JsonWire]
    if (maker !== null) {
      parameters.push('make')
      values.push(maker)
    }

    if (schema.rules.length > 0) {
      parameters.push('schema')
      values.push(schema)
    }

    const context: JsonReadContext = {
      parameters,
      values,
      helpers: [],
      helperNames: new Map<unknown, string>(),
      nextHelper: 0,
    }
    const steps: string[] = []
    const fields: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const field = entry.field
      const valueName = `v${String(index)}`
      const tag = String(index)
      const keyBytes = JsonWire.encodeUtf8(`,${JSON.stringify(entry.name)}:`)
      if (field instanceof OptionalField) {
        const innerStep = JsonByteReader.emitValue(
          field.inner,
          valueName,
          `${tag}_o`,
          'object',
          context,
        )
        if (innerStep === null) return null

        steps.push(
          `let ${valueName} = null`,
          `if (${JsonWire.emitByteCondition(keyBytes)}) {`,
          `at += ${String(keyBytes.length)}`,
          `if (at + 4 <= end && bytes[at] === 110 && bytes[at + 1] === 117 && bytes[at + 2] === 108 && bytes[at + 3] === 108) { at += 4 }`,
          'else {',
          innerStep,
          '}',
          '}',
        )
        if (field.rules.length > 0) {
          const ruleParam = `rf_${tag}`
          context.parameters.push(ruleParam)
          context.values.push(field)
          steps.push(
            `if (${ruleParam}.breach(${valueName}) !== null) return null`,
          )
        }
      } else {
        const valueStep = JsonByteReader.emitValue(
          field,
          valueName,
          tag,
          'object',
          context,
        )
        if (valueStep === null) return null

        steps.push(
          JsonWire.emitByteMatch(keyBytes),
          `let ${valueName}`,
          valueStep,
        )
      }

      fields.push(`${Compiled.key(entry.name)}: ${valueName}`)
      args.push(valueName)
    }

    steps.push('if (at !== end - 1 || bytes[at] !== 0x7d) return null')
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

    const preamble = ['let at = start', 'let depth = 1', ...context.helpers]
    return Compiled.build<ByteReader>(
      parameters,
      values,
      [
        'return function readBytes(bytes, start, end) {',
        ...preamble,
        ...steps,
        '}',
      ].join('\n'),
    )
  }

  /**
   * Statements reading one JSON value into an already-declared variable, or null
   * @param field what it holds
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param container enclosing delimiter context
   * @param context compilation state
   */
  private static emitValue(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    container: 'object' | 'array',
    context: JsonReadContext,
  ): string | null {
    const code = JsonByteReader.emitBody(field, value, tag, container, context)
    if (code === null || field.rules.length === 0) return code

    const ruleParam = `rf_${tag}`
    context.parameters.push(ruleParam)
    context.values.push(field)
    return `${code}\nif (${ruleParam}.breach(${value}) !== null) return null`
  }

  /**
   * Unwrapped read statements for one JSON field value, or null
   * @param field what it holds
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param container enclosing delimiter context
   * @param context compilation state
   */
  private static emitBody(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    container: 'object' | 'array',
    context: JsonReadContext,
  ): string | null {
    const endByte = container === 'object' ? 0x7d : 0x5d
    const primitive = JsonReadPrimitives.emit(
      field,
      value,
      tag,
      endByte,
      context,
    )
    if (primitive !== null) return primitive

    return JsonReadContainers.emit(
      field,
      value,
      tag,
      container,
      context,
      JsonByteReader.emitDelegate,
    )
  }
}
