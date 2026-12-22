import type { FieldType } from '../../../../field/base/index.ts'
import { ListField } from '../../../../field/list/index.ts'
import { MapField } from '../../../../field/map/index.ts'
import { SetField } from '../../../../field/set/index.ts'
import { TupleField } from '../../../../field/tuple/index.ts'
import { XmlScanner } from '../../scanner/index.ts'
import { XmlFrame } from '../../frame/index.ts'
import { XmlWriteElement } from '../element/index.ts'
import type { XmlWriteEmitter } from '../emitter/index.ts'
import type { XmlWritePlan, XmlWriteState } from '../state/index.ts'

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
   * @param state compilation state
   * @param emitContent recursive value emitter
   */
  public static emit(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    state: XmlWriteState,
    emitContent: XmlWriteEmitter,
  ): XmlWritePlan | null {
    const fieldName = `f_${tag}`

    if (field instanceof ListField) {
      const itemVar = `li_${tag}`
      const inner = XmlWriteElement.emit(
        XmlFrame.item,
        field.item,
        itemVar,
        `${tag}_l`,
        sizeVar,
        state,
        emitContent,
      )

      state.bindWrite(fieldName, field)
      const listChecks = [`!Array.isArray(${value})`]
      if (field.min > 0) {
        listChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        listChecks.push(`${value}.length > ${String(field.max)}`)
      }

      const boundLoop =
        inner.bound.length === 0
          ? [`${sizeVar} += ${value}.length * ${String(inner.fixed)}`]
          : [
              `${sizeVar} += ${value}.length * ${String(inner.fixed)}`,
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
          ...inner.write,
          '}',
        ],
      }
    }

    if (field instanceof SetField) {
      const itemVar = `si_${tag}`
      const inner = XmlWriteElement.emit(
        XmlFrame.item,
        field.item,
        itemVar,
        `${tag}_s`,
        sizeVar,
        state,
        emitContent,
      )

      state.bindWrite(fieldName, field)
      const setChecks = [`!(${value} instanceof Set)`]
      if (field.min > 0) {
        setChecks.push(`${value}.size < ${String(field.min)}`)
      }

      if (field.max !== null) {
        setChecks.push(`${value}.size > ${String(field.max)}`)
      }

      const boundLoop =
        inner.bound.length === 0
          ? [`${sizeVar} += ${value}.size * ${String(inner.fixed)}`]
          : [
              `${sizeVar} += ${value}.size * ${String(inner.fixed)}`,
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
          ...inner.write,
          '}',
        ],
      }
    }

    if (TupleField.is(field)) {
      const boundSteps: string[] = [
        `if (!Array.isArray(${value}) || ${value}.length !== ${String(field.items.length)}) return -1`,
      ]
      const writeSteps: string[] = [
        `if (!Array.isArray(${value}) || ${value}.length !== ${String(field.items.length)}) throw new Failure('Tuple is invalid')`,
      ]
      let tupleFixed = 0
      for (let index = 0; index < field.items.length; index++) {
        const itemField = field.items[index]
        if (itemField === undefined) continue

        const itemVar = `ti_${tag}_${String(index)}`
        const inner = XmlWriteElement.emit(
          XmlFrame.item,
          itemField,
          itemVar,
          `${tag}_t${String(index)}`,
          sizeVar,
          state,
          emitContent,
        )

        tupleFixed += inner.fixed
        if (inner.bound.length > 0) {
          boundSteps.push(
            `const ${itemVar} = ${value}[${String(index)}]`,
            ...inner.bound,
          )
        }

        writeSteps.push(
          `const ${itemVar} = ${value}[${String(index)}]`,
          ...inner.write,
        )
      }

      return {
        fixed: tupleFixed,
        bound: boundSteps,
        write: writeSteps,
      }
    }

    if (field instanceof MapField) {
      const keyVar = `mk_${tag}`
      const valVar = `mv_${tag}`
      const keyPlan = emitContent(
        field.key,
        keyVar,
        `${tag}_mk`,
        sizeVar,
        state,
      )
      const valPlan = XmlWriteElement.emit(
        XmlFrame.pair,
        field.value,
        valVar,
        `${tag}_mv`,
        sizeVar,
        state,
        emitContent,
      )

      state.bindWrite(fieldName, field)
      const mapChecks = [`!(${value} instanceof Map)`]
      if (field.min > 0) mapChecks.push(`${value}.size < ${String(field.min)}`)
      if (field.max !== null) {
        mapChecks.push(`${value}.size > ${String(field.max)}`)
      }

      const entryOpen = XmlScanner.textEncoder.encode('<item><item>')
      const entryFixed = entryOpen.length + keyPlan.fixed + valPlan.fixed
      const entryBound =
        keyPlan.bound.length === 0 && valPlan.bound.length === 0
          ? [`${sizeVar} += ${value}.size * ${String(entryFixed)}`]
          : keyPlan.bound.length === 0
            ? [
                `${sizeVar} += ${value}.size * ${String(entryFixed)}`,
                `for (const ${valVar} of ${value}.values()) {`,
                ...valPlan.bound,
                '}',
              ]
            : valPlan.bound.length === 0
              ? [
                  `${sizeVar} += ${value}.size * ${String(entryFixed)}`,
                  `for (const ${keyVar} of ${value}.keys()) {`,
                  ...keyPlan.bound,
                  '}',
                ]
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
          ...valPlan.write,
          '}',
        ],
      }
    }

    return null
  }
}
