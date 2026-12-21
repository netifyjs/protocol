import type { FieldType } from '../../../../field/base/index.ts'
import type { XmlWritePlan, XmlWriteState } from '../state/index.ts'

/**
 * Emits a plan for the content of a field's element
 */
export type XmlWriteEmitter = (
  field: FieldType<unknown>,
  value: string,
  tag: string,
  sizeVar: string,
  failReturn: string,
  state: XmlWriteState,
) => XmlWritePlan
