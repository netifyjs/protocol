import type { FieldType } from '../../field/base/index.ts'

/**
 * A packet's fields by name, in wire order
 */
export type Fields = Readonly<Record<string, FieldType<unknown>>>
