import type { FieldType } from '../../../../../field/base/index.ts'
import { ListField } from '../../../../../field/list/index.ts'
import { MapField } from '../../../../../field/map/index.ts'
import { OptionalField } from '../../../../../field/optional/index.ts'
import { SetField } from '../../../../../field/set/index.ts'
import { TupleField } from '../../../../../field/tuple/index.ts'
import { XmlScanner } from '../../../scanner/index.ts'
import type { XmlWritePlan } from '../plan/index.ts'
import type { XmlWriteState } from '../state/index.ts'

/**
 * Emits a write plan for a child field value
 */
type ValueEmitter = (
  field: FieldType<unknown>,
  value: string,
  tag: string,
  sizeVar: string,
  failReturn: string,
  state: XmlWriteState,
) => XmlWritePlan | null

/**
 * Emits compiled XML byte-sizing and byte-writing plans for collection fields
 * @class
 */
export class XmlWriteCollections {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Statements bounding and writing a list, set, tuple or map field, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name for bound steps
   * @param failReturn expression returned on escape fallback
   * @param state compilation state
   * @param emitChild recursive value emitter
   */
  public static emit(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    state: XmlWriteState,
    emitChild: ValueEmitter,
  ): XmlWritePlan | null {
    const fieldName = `f_${tag}`

    if (field instanceof ListField) {
      if (field.item instanceof OptionalField) return null

      const itemVar = `li_${tag}`
      const inner = emitChild(
        field.item,
        itemVar,
        `${tag}_l`,
        sizeVar,
        failReturn,
        state,
      )
      if (inner === null) return null

      state.bindWrite(fieldName, field)
      const listChecks = [`!Array.isArray(${value})`]
      if (field.min > 0) {
        listChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        listChecks.push(`${value}.length > ${String(field.max)}`)
      }

      const itemOpen = XmlScanner.textEncoder.encode('<item>')
      const itemClose = XmlScanner.textEncoder.encode('</item>')
      const itemOverhead = itemOpen.length + itemClose.length + inner.fixed
      const boundLoop =
        inner.bound.length === 0
          ? [`${sizeVar} += ${value}.length * ${String(itemOverhead)}`]
          : [
              `${sizeVar} += ${value}.length * ${String(itemOverhead)}`,
              `for (let bi_${tag} = 0; bi_${tag} < ${value}.length; bi_${tag}++) {`,
              `const ${itemVar} = ${value}[bi_${tag}]`,
              ...inner.bound,
              '}',
            ]
      return {
        fixed: 0,
        bound: [`if (!Array.isArray(${value})) return -1`, ...boundLoop],
        write: [
          `if (${listChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'List is invalid')`,
          `for (let idx_${tag} = 0; idx_${tag} < ${value}.length; idx_${tag}++) {`,
          `const ${itemVar} = ${value}[idx_${tag}]`,
          ...state.emitStaticLiteral(itemOpen),
          ...inner.write,
          ...state.emitStaticLiteral(itemClose),
          '}',
        ],
      }
    }

    if (field instanceof SetField) {
      if (field.item instanceof OptionalField) return null

      const itemVar = `si_${tag}`
      const inner = emitChild(
        field.item,
        itemVar,
        `${tag}_s`,
        sizeVar,
        failReturn,
        state,
      )
      if (inner === null) return null

      state.bindWrite(fieldName, field)
      const setChecks = [`!(${value} instanceof Set)`]
      if (field.min > 0) {
        setChecks.push(`${value}.size < ${String(field.min)}`)
      }

      if (field.max !== null) {
        setChecks.push(`${value}.size > ${String(field.max)}`)
      }

      const itemOpen = XmlScanner.textEncoder.encode('<item>')
      const itemClose = XmlScanner.textEncoder.encode('</item>')
      const itemOverhead = itemOpen.length + itemClose.length + inner.fixed
      const boundLoop =
        inner.bound.length === 0
          ? [`${sizeVar} += ${value}.size * ${String(itemOverhead)}`]
          : [
              `${sizeVar} += ${value}.size * ${String(itemOverhead)}`,
              `for (const ${itemVar} of ${value}) {`,
              ...inner.bound,
              '}',
            ]
      return {
        fixed: 0,
        bound: [`if (!(${value} instanceof Set)) return -1`, ...boundLoop],
        write: [
          `if (${setChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Set is invalid')`,
          `for (const ${itemVar} of ${value}) {`,
          ...state.emitStaticLiteral(itemOpen),
          ...inner.write,
          ...state.emitStaticLiteral(itemClose),
          '}',
        ],
      }
    }

    if (TupleField.is(field)) {
      const itemOpen = XmlScanner.textEncoder.encode('<item>')
      const itemClose = XmlScanner.textEncoder.encode('</item>')
      const boundSteps: string[] = [
        `if (!Array.isArray(${value}) || ${value}.length !== ${String(field.items.length)}) return -1`,
      ]
      const writeSteps: string[] = [
        `if (!Array.isArray(${value}) || ${value}.length !== ${String(field.items.length)}) throw new Failure('Tuple is invalid')`,
      ]
      let tupleFixed = 0
      for (let index = 0; index < field.items.length; index++) {
        const itemField = field.items[index]
        if (itemField === undefined || itemField instanceof OptionalField) {
          return null
        }

        const itemVar = `ti_${tag}_${String(index)}`
        const inner = emitChild(
          itemField,
          itemVar,
          `${tag}_t${String(index)}`,
          sizeVar,
          failReturn,
          state,
        )
        if (inner === null) return null

        tupleFixed += itemOpen.length + itemClose.length + inner.fixed
        if (inner.bound.length > 0) {
          boundSteps.push(
            `const ${itemVar} = ${value}[${String(index)}]`,
            ...inner.bound,
          )
        }

        writeSteps.push(
          `const ${itemVar} = ${value}[${String(index)}]`,
          ...state.emitStaticLiteral(itemOpen),
          ...inner.write,
          ...state.emitStaticLiteral(itemClose),
        )
      }

      return {
        fixed: tupleFixed,
        bound: boundSteps,
        write: writeSteps,
      }
    }

    if (field instanceof MapField) {
      if (field.key.rules.length > 0 || field.value instanceof OptionalField) {
        return null
      }

      const keyVar = `mk_${tag}`
      const valVar = `mv_${tag}`
      const keyPlan = emitChild(
        field.key,
        keyVar,
        `${tag}_mk`,
        sizeVar,
        failReturn,
        state,
      )
      const valPlan = emitChild(
        field.value,
        valVar,
        `${tag}_mv`,
        sizeVar,
        failReturn,
        state,
      )
      if (keyPlan === null || valPlan === null) return null

      state.bindWrite(fieldName, field)
      const mapChecks = [`!(${value} instanceof Map)`]
      if (field.min > 0) mapChecks.push(`${value}.size < ${String(field.min)}`)
      if (field.max !== null) {
        mapChecks.push(`${value}.size > ${String(field.max)}`)
      }

      const entryOpen = XmlScanner.textEncoder.encode('<item><item>')
      const entryMid = XmlScanner.textEncoder.encode('</item><item>')
      const entryClose = XmlScanner.textEncoder.encode('</item></item>')
      const entryFixed =
        entryOpen.length +
        entryMid.length +
        entryClose.length +
        keyPlan.fixed +
        valPlan.fixed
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
      return {
        fixed: 0,
        bound: [`if (!(${value} instanceof Map)) return -1`, ...entryBound],
        write: [
          `if (${mapChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Map is invalid')`,
          `for (const [${keyVar}, ${valVar}] of ${value}) {`,
          `if (${keyVar} === '__proto__') throw new Failure('Key is invalid')`,
          ...state.emitStaticLiteral(entryOpen),
          ...keyPlan.write,
          ...state.emitStaticLiteral(entryMid),
          ...valPlan.write,
          ...state.emitStaticLiteral(entryClose),
          '}',
        ],
      }
    }

    return null
  }
}
