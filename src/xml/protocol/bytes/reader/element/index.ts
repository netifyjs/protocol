import type { FieldType } from '../../../../../field/base/index.ts'
import { FallbackField } from '../../../../../field/fallback/index.ts'
import { OptionalField } from '../../../../../field/optional/index.ts'
import { TransformField } from '../../../../../field/transform/index.ts'
import { XmlFrame } from '../../frame/index.ts'
import type { XmlReadEmitter } from '../emitter/index.ts'
import { XmlReadScalars } from '../scalars/index.ts'
import type { XmlReadState } from '../state/index.ts'

/**
 * Emits byte readers for whole elements, tags included
 * @class
 */
export class XmlReadElement {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Condition that an element of this field starts here
   * @param frame the tags
   * @param field what it holds
   */
  public static starts(frame: XmlFrame, field: FieldType<unknown>): string {
    const open = XmlReadScalars.emitByteCondition(frame.open)
    if (!XmlFrame.nullable(field)) return open

    return `${open} || ${XmlReadScalars.emitByteCondition(frame.nothing)}`
  }

  /**
   * Statements reading a value and the tags around it
   * @param frame the tags
   * @param field what it holds
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param state compilation state
   * @param emitContent reads what's between the tags
   */
  public static emit(
    frame: XmlFrame,
    field: FieldType<unknown>,
    value: string,
    tag: string,
    state: XmlReadState,
    emitContent: XmlReadEmitter,
  ): string {
    if (!XmlFrame.nullable(field)) {
      return [
        XmlReadScalars.emitByteMatch(frame.open),
        XmlReadElement.rest(frame, field, value, tag, state, emitContent),
      ].join('\n')
    }

    const element = (next: FieldType<unknown>, variable: string): string =>
      XmlReadElement.emit(frame, next, variable, `${tag}_e`, state, emitContent)
    if (FallbackField.is(field)) {
      return state.ruled(field, value, tag, element(field.inner, value))
    }

    if (TransformField.is(field)) {
      return state.ruled(
        field,
        value,
        tag,
        state.decoded(field, value, tag, (wire: string): string =>
          element(field.inner, wire),
        ),
      )
    }

    const optional = field instanceof OptionalField
    const code = [
      `if (${XmlReadScalars.emitByteCondition(frame.nothing)}) {`,
      `at += ${String(frame.nothing.length)}`,
      optional ? `${value} = null` : state.plain(field, value, tag, 'null'),
      '} else {',
      optional
        ? element(field.inner, value)
        : [
            XmlReadScalars.emitByteMatch(frame.open),
            emitContent(field, value, `${tag}_c`, state),
            XmlReadScalars.emitByteMatch(frame.close),
          ].join('\n'),
      '}',
    ].join('\n')
    return optional ? state.ruled(field, value, tag, code) : code
  }

  /**
   * Statements for everything behind the opening tag
   * @param frame the tags
   * @param field what it holds
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param state compilation state
   * @param emitContent reads what's between the tags
   */
  public static rest(
    frame: XmlFrame,
    field: FieldType<unknown>,
    value: string,
    tag: string,
    state: XmlReadState,
    emitContent: XmlReadEmitter,
  ): string {
    return [
      emitContent(field, value, tag, state),
      XmlReadScalars.emitByteMatch(frame.close),
    ].join('\n')
  }
}
