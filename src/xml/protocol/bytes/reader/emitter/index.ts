import type { FieldType } from '../../../../../field/base/index.ts'
import type { XmlReadState } from '../state/index.ts'

/**
 * Emits statements reading the content of a field's element
 */
export type XmlReadEmitter = (
  field: FieldType<unknown>,
  value: string,
  tag: string,
  state: XmlReadState,
) => string
