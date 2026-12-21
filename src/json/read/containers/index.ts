import type { FieldType } from '../../../field/base/index.ts'
import { ChoiceField } from '../../../field/choice/index.ts'
import { DiscriminatedField } from '../../../field/discriminated/index.ts'
import { FallbackField } from '../../../field/fallback/index.ts'
import { ListField } from '../../../field/list/index.ts'
import { MapField } from '../../../field/map/index.ts'
import { NestedField } from '../../../field/nested/index.ts'
import { NumberField } from '../../../field/number/index.ts'
import { OptionalField } from '../../../field/optional/index.ts'
import { SetField } from '../../../field/set/index.ts'
import { TextField } from '../../../field/text/index.ts'
import { TransformField } from '../../../field/transform/index.ts'
import { TupleField } from '../../../field/tuple/index.ts'
import { UuidField } from '../../../field/uuid/index.ts'
import { JsonWire } from '../../wire/index.ts'
import type { JsonReadContext } from '../context/index.ts'
import type { ReadEmitter } from '../emitter/index.ts'
import { JsonReadNested } from '../nested/index.ts'
import { JsonReadPrimitives } from '../primitives/index.ts'
import { JsonReadVariants } from '../variants/index.ts'

/**
 * Emits canonical JSON byte read statements for container fields
 * @class
 */
export class JsonReadContainers {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Read statements for one container or nested JSON field, or null
   * @param field what it holds
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param container enclosing delimiter context
   * @param context compilation state
   * @param emitValue recursive field read emitter
   */
  public static emit(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    container: 'object' | 'array',
    context: JsonReadContext,
    emitValue: ReadEmitter,
  ): string | null {
    if (field instanceof OptionalField) {
      const innerStep = emitValue(
        field.inner,
        value,
        `${tag}_o`,
        container,
        context,
      )

      return [
        `if (at + 4 <= end && bytes[at] === 110 && bytes[at + 1] === 117 && bytes[at + 2] === 108 && bytes[at + 3] === 108) { ${value} = null; at += 4 }`,
        'else {',
        innerStep,
        '}',
      ].join('\n')
    }

    if (FallbackField.is(field)) {
      return emitValue(field.inner, value, `${tag}_d`, container, context)
    }

    if (TransformField.is(field)) {
      return JsonReadContainers.emitTransform(
        field,
        value,
        tag,
        container,
        context,
        emitValue,
      )
    }

    if (field instanceof ListField) {
      const itemVar = `li_${tag}`
      const itemStep = emitValue(
        field.item,
        itemVar,
        `${tag}_l`,
        'array',
        context,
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
        `if (depth >= ${String(JsonWire.deepest)}) return null`,
        'if (at >= end || bytes[at] !== 0x5b) return null',
        'at += 1',
        `${value} = []`,
        'if (at < end && bytes[at] === 0x5d) {',
        'at += 1',
        minLine,
        '} else {',
        'depth += 1',
        'for (;;) {',
        maxLine,
        `let ${itemVar}`,
        itemStep,
        `${value}.push(${itemVar})`,
        'if (at >= end) return null',
        'if (bytes[at] === 0x2c) { at += 1; continue }',
        'if (bytes[at] === 0x5d) { at += 1; break }',
        'return null',
        '}',
        'depth -= 1',
        minLine,
        '}',
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    }

    if (field instanceof SetField) {
      const itemVar = `si_${tag}`
      const itemStep = emitValue(
        field.item,
        itemVar,
        `${tag}_s`,
        'array',
        context,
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
        `if (depth >= ${String(JsonWire.deepest)}) return null`,
        'if (at >= end || bytes[at] !== 0x5b) return null',
        'at += 1',
        `${value} = new Set()`,
        'if (at < end && bytes[at] === 0x5d) {',
        'at += 1',
        minLine,
        '} else {',
        'depth += 1',
        'for (;;) {',
        maxLine,
        `let ${itemVar}`,
        itemStep,
        `if (${value}.has(${itemVar})) return null`,
        `${value}.add(${itemVar})`,
        'if (at >= end) return null',
        'if (bytes[at] === 0x2c) { at += 1; continue }',
        'if (bytes[at] === 0x5d) { at += 1; break }',
        'return null',
        '}',
        'depth -= 1',
        minLine,
        '}',
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    }

    if (TupleField.is(field)) {
      const steps: string[] = [
        `if (depth >= ${String(JsonWire.deepest)}) return null`,
        'if (at >= end || bytes[at] !== 0x5b) return null',
        'at += 1',
        'depth += 1',
      ]
      const vars: string[] = []
      for (let index = 0; index < field.items.length; index++) {
        const itemField = field.items[index]
        if (itemField === undefined) return null

        const itemVar = `ti_${tag}_${String(index)}`
        const itemStep = emitValue(
          itemField,
          itemVar,
          `${tag}_t${String(index)}`,
          'array',
          context,
        )

        if (index > 0) {
          steps.push(
            'if (at >= end || bytes[at] !== 0x2c) return null',
            'at += 1',
          )
        }

        steps.push(`let ${itemVar}`, itemStep)
        vars.push(itemVar)
      }

      steps.push(
        'if (at >= end || bytes[at] !== 0x5d) return null',
        'at += 1',
        'depth -= 1',
        `${value} = [${vars.join(', ')}]`,
      )
      return steps.join('\n')
    }

    if (field instanceof MapField) {
      return JsonReadContainers.emitMap(field, value, tag, context, emitValue)
    }

    if (field instanceof NestedField) {
      return JsonReadNested.emit(field.type, value, context, emitValue)
    }

    if (DiscriminatedField.is(field)) {
      return JsonReadVariants.emit(field, value, context, emitValue)
    }

    return null
  }

  /**
   * Statements reading a wire value and decoding it
   * @param field the transform field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param container what the value sits in
   * @param context compilation state
   * @param emitValue reads the wire value
   */
  private static emitTransform(
    field: TransformField<unknown, unknown>,
    value: string,
    tag: string,
    container: 'object' | 'array',
    context: JsonReadContext,
    emitValue: ReadEmitter,
  ): string {
    const wireVar = `tw_${tag}`
    const owner = `tr_${tag}`
    context.parameters.push(owner)
    context.values.push(field)

    return [
      `let ${wireVar}`,
      emitValue(field.inner, wireVar, `${tag}_w`, container, context),
      `try { ${value} = ${owner}.decode(${wireVar}) } catch { return null }`,
      `if (${owner}.wireFault(${value}) !== null) return null`,
    ].join('\n')
  }

  /**
   * Read statements for a JSON object map field, or null
   * @param field the map field
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param context compilation state
   * @param emitValue recursive field read emitter
   */
  private static emitMap(
    field: MapField<unknown, unknown>,
    value: string,
    tag: string,
    context: JsonReadContext,
    emitValue: ReadEmitter,
  ): string | null {
    const keyVar = `mk_${tag}`
    const valVar = `mv_${tag}`
    const keyStep = JsonReadContainers.emitMapKey(
      field.key,
      keyVar,
      tag,
      context,
      emitValue,
    )
    if (keyStep === null) return null

    const valStep = emitValue(
      field.value,
      valVar,
      `${tag}_mv`,
      'object',
      context,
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
      `if (depth >= ${String(JsonWire.deepest)}) return null`,
      'if (at >= end || bytes[at] !== 0x7b) return null',
      'at += 1',
      `${value} = new Map()`,
      'if (at < end && bytes[at] === 0x7d) {',
      'at += 1',
      minLine,
      '} else {',
      'depth += 1',
      'for (;;) {',
      maxLine,
      `let ${keyVar}`,
      keyStep,
      'if (at >= end || bytes[at] !== 0x3a) return null',
      'at += 1',
      `let ${valVar}`,
      valStep,
      `if (${value}.has(${keyVar})) return null`,
      `${value}.set(${keyVar}, ${valVar})`,
      'if (at >= end) return null',
      'if (bytes[at] === 0x2c) { at += 1; continue }',
      'if (bytes[at] === 0x7d) { at += 1; break }',
      'return null',
      '}',
      'depth -= 1',
      minLine,
      '}',
    ]
      .filter((line: string): boolean => line.length > 0)
      .join('\n')
  }

  /**
   * Read statements for a JSON map key, or null
   * @param keyField the map key field
   * @param keyVar target variable name
   * @param tag suffix for helper variables
   * @param context compilation state
   * @param emitValue recursive field read emitter
   */
  private static emitMapKey(
    keyField: FieldType<unknown>,
    keyVar: string,
    tag: string,
    context: JsonReadContext,
    emitValue: ReadEmitter,
  ): string | null {
    if (keyField instanceof TextField) {
      const lines = [
        'if (at >= end || bytes[at] !== 0x22) return null',
        'at += 1',
        JsonReadPrimitives.emitText(keyField, keyVar, `${tag}_mk`),
        `if (${keyVar} === '__proto__') return null`,
      ]
      if (keyField.hasContentCheck) {
        const textParam = `tf_${tag}_mk`
        context.parameters.push(textParam)
        context.values.push(keyField)
        lines.push(
          `if (${textParam}.checkContent(${keyVar}) !== null) return null`,
        )
      }

      if (keyField.rules.length > 0) {
        const keyRule = `rkf_${tag}`
        context.parameters.push(keyRule)
        context.values.push(keyField)
        lines.push(`if (${keyRule}.breach(${keyVar}) !== null) return null`)
      }

      return lines.join('\n')
    }

    if (keyField instanceof UuidField || ChoiceField.is(keyField)) {
      return emitValue(keyField, keyVar, `${tag}_mk`, 'object', context)
    }

    if (keyField instanceof NumberField && keyField.whole) {
      const kMin = String(keyField.min)
      const kMax = String(keyField.max)
      const kTag = `${tag}_mk`
      const kMaxDigits = Math.min(
        16,
        Math.max(
          String(Math.abs(keyField.max)).length,
          String(Math.abs(keyField.min)).length,
        ),
      )
      const kLines: string[] = [
        'if (at >= end || bytes[at] !== 0x22) return null',
        'at += 1',
        'if (at >= end) return null',
      ]
      if (keyField.min < 0) {
        kLines.push(
          `let s${kTag} = false`,
          `if (bytes[at] === 0x2d) { s${kTag} = true; at += 1; if (at >= end) return null }`,
        )
      }

      kLines.push(
        `const d${kTag} = bytes[at] - 48`,
        `if (d${kTag} < 0 || d${kTag} > 9) return null`,
        `${keyVar} = d${kTag}`,
        'at += 1',
        `if (d${kTag} === 0) {`,
        keyField.min < 0
          ? `if (s${kTag} || at >= end || bytes[at] !== 0x22) return null`
          : 'if (at >= end || bytes[at] !== 0x22) return null',
        '} else {',
        `let c${kTag} = 1`,
        'while (at < end) {',
        `const n${kTag} = bytes[at]`,
        `if (n${kTag} === 0x22) break`,
        `const g${kTag} = n${kTag} - 48`,
        `if (g${kTag} < 0 || g${kTag} > 9) return null`,
        `if (++c${kTag} > ${String(kMaxDigits)}) return null`,
        ...(kMaxDigits === 16
          ? [
              `if (c${kTag} === 16 && (${keyVar} > 900719925474099 || (${keyVar} === 900719925474099 && g${kTag} > 1))) return null`,
            ]
          : []),
        `${keyVar} = ${keyVar} * 10 + g${kTag}`,
        'at += 1',
        '}',
        'if (at >= end || bytes[at] !== 0x22) return null',
        '}',
        'at += 1',
      )
      if (keyField.min < 0) kLines.push(`if (s${kTag}) ${keyVar} = -${keyVar}`)
      kLines.push(`if (${keyVar} < ${kMin} || ${keyVar} > ${kMax}) return null`)
      if (keyField.rules.length > 0) {
        const keyRule = `rkf_${tag}`
        context.parameters.push(keyRule)
        context.values.push(keyField)
        kLines.push(`if (${keyRule}.breach(${keyVar}) !== null) return null`)
      }

      return kLines.join('\n')
    }

    return null
  }
}
