import type { FieldType } from '../../../../../field/base/index.ts'
import { FallbackField } from '../../../../../field/fallback/index.ts'
import { OptionalField } from '../../../../../field/optional/index.ts'
import { TransformField } from '../../../../../field/transform/index.ts'
import type { TreeWrite } from '../../../../../tree/index.ts'
import { XmlShape } from '../../../../shape/index.ts'
import { XmlFrame } from '../../frame/index.ts'
import type { XmlWriteEmitter } from '../emitter/index.ts'
import type { XmlWritePlan } from '../plan/index.ts'
import type { XmlWriteState } from '../state/index.ts'

/**
 * Emits byte sizers and writers for whole elements, tags included
 * @class
 */
export class XmlWriteElement {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Plan for a value and the tags around it
   * @param frame the tags
   * @param field what it holds
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param sizeVar running size in the bound
   * @param failReturn what a failed write returns
   * @param state compilation state
   * @param emitContent writes what goes between the tags
   */
  public static emit(
    frame: XmlFrame,
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    state: XmlWriteState,
    emitContent: XmlWriteEmitter,
  ): XmlWritePlan {
    if (!XmlFrame.nullable(field)) {
      const inner = emitContent(field, value, tag, sizeVar, failReturn, state)
      return {
        fixed: frame.open.length + frame.close.length + inner.fixed,
        bound: inner.bound,
        write: [
          ...state.emitStaticLiteral(frame.open),
          ...inner.write,
          ...state.emitStaticLiteral(frame.close),
        ],
      }
    }

    const element = (
      next: FieldType<unknown>,
      variable: string,
    ): XmlWritePlan =>
      XmlWriteElement.emit(
        frame,
        next,
        variable,
        `${tag}_e`,
        sizeVar,
        failReturn,
        state,
        emitContent,
      )
    if (FallbackField.is(field)) {
      return state.ruled(field, value, tag, element(field.inner, value))
    }

    if (TransformField.is(field)) {
      return state.ruled(
        field,
        value,
        tag,
        state.encoded(field, value, tag, (wire: string): XmlWritePlan =>
          element(field.inner, wire),
        ),
      )
    }

    if (field instanceof OptionalField) {
      const inner = element(field.inner, value)
      return state.ruled(field, value, tag, {
        fixed: 0,
        bound: [
          `if (${value} === null) ${sizeVar} += ${String(frame.nothing.length)}`,
          'else {',
          `${sizeVar} += ${String(inner.fixed)}`,
          ...inner.bound,
          '}',
        ],
        write: [
          `if (${value} === null) {`,
          ...state.emitStaticLiteral(frame.nothing),
          '} else {',
          ...inner.write,
          '}',
        ],
      })
    }

    const plan = state.text(
      XmlWriteElement.writer(frame.name, state.fields.writer(field)),
      value,
      tag,
      sizeVar,
    )
    return {
      fixed: frame.before.length + frame.after.length + plan.fixed,
      bound: plan.bound,
      write: [
        ...state.emitStaticLiteral(frame.before),
        ...plan.write,
        ...state.emitStaticLiteral(frame.after),
      ],
    }
  }

  /**
   * Turns a value into its element's text
   * @param name element name
   * @param write turns what the packet holds into a plain value
   */
  private static writer(
    name: string,
    write: TreeWrite,
  ): (value: unknown, depth: number) => string {
    return (value: unknown, depth: number): string =>
      XmlShape.write(name, write(value), depth + 1)
  }
}
