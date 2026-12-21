import type { FieldType } from '../../../../field/base/index.ts'
import { ChoiceField } from '../../../../field/choice/index.ts'
import type {
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../../../field/discriminated/index.ts'
import type { FallbackField } from '../../../../field/fallback/index.ts'
import {
  type FamilyTable,
  FieldFamily,
} from '../../../../field/family/index.ts'
import type { ListField } from '../../../../field/list/index.ts'
import type { MapField } from '../../../../field/map/index.ts'
import type { NestedField } from '../../../../field/nested/index.ts'
import { NumberField } from '../../../../field/number/index.ts'
import type { OptionalField } from '../../../../field/optional/index.ts'
import type { SetField } from '../../../../field/set/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import type { TransformField } from '../../../../field/transform/index.ts'
import type { TupleField } from '../../../../field/tuple/index.ts'
import { UuidField } from '../../../../field/uuid/index.ts'
import { TreeRepeats } from '../../../tree/repeats/index.ts'
import type { JsonWriteContext } from '../context/index.ts'
import type { WriteEmitter } from '../emitter/index.ts'
import { JsonWriteNested } from '../nested/index.ts'
import type { WritePlan } from '../plan/index.ts'
import { JsonWritePrimitives } from '../primitives/index.ts'
import { JsonWriteVariants } from '../variants/index.ts'

/**
 * Emits direct JSON byte sizer and writer plans for container fields
 * @class
 */
export class JsonWriteContainers {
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
   * @param context compilation state
   */
  private static readonly leaf = (
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    context: JsonWriteContext,
  ): WritePlan | null =>
    JsonWritePrimitives.emit(field, value, tag, sizeVar, failReturn, context)

  /**
   * How every family is written
   */
  private static readonly table: FamilyTable<
    [string, string, string, string, JsonWriteContext, WriteEmitter],
    WritePlan | null
  > = {
    number: JsonWriteContainers.leaf,
    quantized: JsonWriteContainers.leaf,
    bigint: JsonWriteContainers.leaf,
    boolean: JsonWriteContainers.leaf,
    text: JsonWriteContainers.leaf,
    bytes: JsonWriteContainers.leaf,
    uuid: JsonWriteContainers.leaf,
    flags: JsonWriteContainers.leaf,
    date: JsonWriteContainers.leaf,
    choice: JsonWriteContainers.leaf,
    literal: JsonWriteContainers.leaf,
    list: (
      field: ListField<unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      context: JsonWriteContext,
      emitValue: WriteEmitter,
    ): WritePlan | null => {
      const fieldName = `f_${tag}`
      const itemVar = `li_${tag}`
      const inner = emitValue(
        field.item,
        itemVar,
        `${tag}_l`,
        sizeVar,
        failReturn,
        context,
      )

      context.writeParameters.push(fieldName)
      context.writeValues.push(field)
      const listChecks = [`!Array.isArray(${value})`]
      if (field.min > 0) {
        listChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        listChecks.push(`${value}.length > ${String(field.max)}`)
      }

      const boundLoop =
        inner.bound.length === 0
          ? [`${sizeVar} += ${value}.length * ${String(inner.fixed + 1)}`]
          : [
              `${sizeVar} += ${value}.length * ${String(inner.fixed + 1)}`,
              `for (let bi_${tag} = 0; bi_${tag} < ${value}.length; bi_${tag}++) {`,
              `const ${itemVar} = ${value}[bi_${tag}]`,
              ...inner.bound,
              '}',
            ]
      return {
        fixed: 2,
        bound: [`if (!Array.isArray(${value})) return -1`, ...boundLoop],
        write: [
          `if (${listChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'List is invalid')`,
          'target[at++] = 0x5b',
          `for (let idx_${tag} = 0; idx_${tag} < ${value}.length; idx_${tag}++) {`,
          `if (idx_${tag} > 0) target[at++] = 0x2c`,
          `const ${itemVar} = ${value}[idx_${tag}]`,
          ...inner.write,
          '}',
          'target[at++] = 0x5d',
        ],
      }
    },
    set: (
      field: SetField<unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      context: JsonWriteContext,
      emitValue: WriteEmitter,
    ): WritePlan | null => {
      const fieldName = `f_${tag}`
      const itemVar = `si_${tag}`
      const inner = emitValue(
        field.item,
        itemVar,
        `${tag}_s`,
        sizeVar,
        failReturn,
        context,
      )

      context.writeParameters.push(fieldName)
      context.writeValues.push(field)
      const setChecks = [`!(${value} instanceof Set)`]
      if (field.min > 0) {
        setChecks.push(`${value}.size < ${String(field.min)}`)
      }

      if (field.max !== null) {
        setChecks.push(`${value}.size > ${String(field.max)}`)
      }

      const boundLoop =
        inner.bound.length === 0
          ? [`${sizeVar} += ${value}.size * ${String(inner.fixed + 1)}`]
          : [
              `${sizeVar} += ${value}.size * ${String(inner.fixed + 1)}`,
              `for (const ${itemVar} of ${value}) {`,
              ...inner.bound,
              '}',
            ]
      return {
        fixed: 2,
        bound: [`if (!(${value} instanceof Set)) return -1`, ...boundLoop],
        write: [
          `if (${setChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Set is invalid')`,
          'target[at++] = 0x5b',
          `let ss_${tag} = false`,
          `for (const ${itemVar} of ${value}) {`,
          `if (ss_${tag}) target[at++] = 0x2c; else ss_${tag} = true`,
          ...inner.write,
          '}',
          'target[at++] = 0x5d',
        ],
      }
    },
    tuple: (
      field: TupleField<readonly unknown[]>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      context: JsonWriteContext,
      emitValue: WriteEmitter,
    ): WritePlan | null => {
      const boundSteps: string[] = [
        `if (!Array.isArray(${value}) || ${value}.length !== ${String(field.items.length)}) return -1`,
      ]
      const writeSteps: string[] = [
        `if (!Array.isArray(${value}) || ${value}.length !== ${String(field.items.length)}) throw new Failure('Tuple is invalid')`,
        'target[at++] = 0x5b',
      ]
      let tupleFixed = 2 + Math.max(0, field.items.length - 1)
      for (let index = 0; index < field.items.length; index++) {
        const itemField = field.items[index]
        if (itemField === undefined) return null

        const itemVar = `ti_${tag}_${String(index)}`
        const inner = emitValue(
          itemField,
          itemVar,
          `${tag}_t${String(index)}`,
          sizeVar,
          failReturn,
          context,
        )

        tupleFixed += inner.fixed
        if (inner.bound.length > 0) {
          boundSteps.push(
            `const ${itemVar} = ${value}[${String(index)}]`,
            ...inner.bound,
          )
        }

        if (index > 0) writeSteps.push('target[at++] = 0x2c')
        writeSteps.push(
          `const ${itemVar} = ${value}[${String(index)}]`,
          ...inner.write,
        )
      }

      writeSteps.push('target[at++] = 0x5d')
      return {
        fixed: tupleFixed,
        bound: boundSteps,
        write: writeSteps,
      }
    },
    map: (
      field: MapField<unknown, unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      context: JsonWriteContext,
      emitValue: WriteEmitter,
    ): WritePlan | null => {
      const fieldName = `f_${tag}`
      return JsonWriteContainers.emitMap(
        field,
        value,
        tag,
        fieldName,
        sizeVar,
        failReturn,
        context,
        emitValue,
      )
    },
    union: JsonWriteContainers.none,
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      context: JsonWriteContext,
      emitValue: WriteEmitter,
    ): WritePlan | null =>
      JsonWriteVariants.emit(
        field,
        value,
        tag,
        sizeVar,
        failReturn,
        context,
        emitValue,
      ),
    optional: (
      field: OptionalField<unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      context: JsonWriteContext,
      emitValue: WriteEmitter,
    ): WritePlan | null => {
      const inner = emitValue(
        field.inner,
        value,
        `${tag}_o`,
        sizeVar,
        failReturn,
        context,
      )

      return {
        fixed: 0,
        bound: [
          `if (${value} === null) { ${sizeVar} += 4 } else {`,
          `${sizeVar} += ${String(inner.fixed)}`,
          ...inner.bound,
          '}',
        ],
        write: [
          `if (${value} === null) { target[at] = 110; target[at + 1] = 117; target[at + 2] = 108; target[at + 3] = 108; at += 4 } else {`,
          ...inner.write,
          '}',
        ],
      }
    },
    nested: (
      field: NestedField<unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      context: JsonWriteContext,
      emitValue: WriteEmitter,
    ): WritePlan | null =>
      JsonWriteNested.emit(
        field.type,
        value,
        tag,
        sizeVar,
        failReturn,
        context,
        emitValue,
      ),
    json: JsonWriteContainers.none,
    transform: (
      field: TransformField<unknown, unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      context: JsonWriteContext,
      emitValue: WriteEmitter,
    ): WritePlan | null =>
      JsonWriteContainers.emitTransform(
        field,
        value,
        tag,
        sizeVar,
        failReturn,
        context,
        emitValue,
      ),
    fallback: (
      field: FallbackField<unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      failReturn: string,
      context: JsonWriteContext,
      emitValue: WriteEmitter,
    ): WritePlan | null =>
      emitValue(field.inner, value, `${tag}_d`, sizeVar, failReturn, context),
    custom: JsonWriteContainers.none,
  }

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Bound and write plan for one container or nested JSON field, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name for bound steps
   * @param failReturn expression returned on escape fallback
   * @param context compilation state
   * @param emitValue recursive field write emitter
   */
  public static emit(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    context: JsonWriteContext,
    emitValue: WriteEmitter,
  ): WritePlan | null {
    if (TreeRepeats.whole(field)) return null

    return FieldFamily.run<
      [string, string, string, string, JsonWriteContext, WriteEmitter],
      WritePlan | null
    >(
      JsonWriteContainers.table,
      field,
      value,
      tag,
      sizeVar,
      failReturn,
      context,
      emitValue,
    )
  }

  /**
   * Statements encoding a value while sizing and writing its wire form
   * @param field the transform field
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param sizeVar running size in the bound
   * @param failReturn what a failed write returns
   * @param context compilation state
   * @param emitValue writes the wire value
   */
  private static emitTransform(
    field: TransformField<unknown, unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    context: JsonWriteContext,
    emitValue: WriteEmitter,
  ): WritePlan {
    const wireVar = `tw_${tag}`
    const owner = `tr_${tag}`
    context.boundParameters.push(owner)
    context.boundValues.push(field)
    context.stashes = true

    const inner = emitValue(
      field.inner,
      wireVar,
      `${tag}_w`,
      sizeVar,
      failReturn,
      context,
    )
    return {
      fixed: inner.fixed,
      bound: [
        `let ${wireVar}`,
        `try { ${wireVar} = ${owner}.encode(${value}) } catch { return -1 }`,
        `stash.push(${wireVar})`,
        ...inner.bound,
      ],
      write: [`const ${wireVar} = stash[taken++]`, ...inner.write],
    }
  }

  /**
   * Bound and write plan for a JSON object map field, or null
   * @param field the map field
   * @param value local variable holding the map
   * @param tag suffix for helper variables
   * @param fieldName bound parameter name holding the field
   * @param sizeVar accumulator variable name for bound steps
   * @param failReturn expression returned on escape fallback
   * @param context compilation state
   * @param emitValue recursive field write emitter
   */
  private static emitMap(
    field: MapField<unknown, unknown>,
    value: string,
    tag: string,
    fieldName: string,
    sizeVar: string,
    failReturn: string,
    context: JsonWriteContext,
    emitValue: WriteEmitter,
  ): WritePlan | null {
    const keyField: FieldType<unknown> = field.key
    const keyVar = `mk_${tag}`
    const valVar = `mv_${tag}`
    const numericKey = field.key instanceof NumberField && field.key.whole
    if (
      !(field.key instanceof TextField) &&
      !(field.key instanceof UuidField) &&
      !ChoiceField.is(field.key) &&
      !numericKey
    ) {
      return null
    }

    const keyPlan = emitValue(
      keyField,
      keyVar,
      `${tag}_mk`,
      sizeVar,
      failReturn,
      context,
    )
    const valPlan = emitValue(
      field.value,
      valVar,
      `${tag}_mv`,
      sizeVar,
      failReturn,
      context,
    )

    context.writeParameters.push(fieldName)
    context.writeValues.push(field)
    const mapChecks = [`!(${value} instanceof Map)`]
    if (field.min > 0) mapChecks.push(`${value}.size < ${String(field.min)}`)
    if (field.max !== null) {
      mapChecks.push(`${value}.size > ${String(field.max)}`)
    }

    const keyQuoteOverhead = numericKey ? 2 : 0
    const entryFixed = 2 + keyQuoteOverhead + keyPlan.fixed + valPlan.fixed
    const entryBound =
      keyPlan.bound.length === 0 && valPlan.bound.length === 0
        ? [`${sizeVar} += ${value}.size * ${String(entryFixed)}`]
        : [
            `${sizeVar} += ${value}.size * ${String(entryFixed)}`,
            `for (const [${keyVar}, ${valVar}] of ${value}) {`,
            ...keyPlan.bound,
            ...valPlan.bound,
            '}',
          ]
    const keyWrite = numericKey
      ? ['target[at++] = 0x22', ...keyPlan.write, 'target[at++] = 0x22']
      : keyPlan.write
    return {
      fixed: 2,
      bound: [`if (!(${value} instanceof Map)) return -1`, ...entryBound],
      write: [
        `if (${mapChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Map is invalid')`,
        'target[at++] = 0x7b',
        `let ms_${tag} = false`,
        `for (const [${keyVar}, ${valVar}] of ${value}) {`,
        `if (ms_${tag}) target[at++] = 0x2c; else ms_${tag} = true`,
        `if (${keyVar} === '__proto__') throw new Failure('Key is invalid')`,
        ...keyWrite,
        'target[at++] = 0x3a',
        ...valPlan.write,
        '}',
        'target[at++] = 0x7d',
      ],
    }
  }
}
