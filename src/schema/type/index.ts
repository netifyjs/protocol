import type { Schema } from '../layout/index.ts'

/**
 * A packet class that carries its schema
 */
export type SchemaType<P> = {
  /**
   * Shape of its instances
   */
  readonly prototype: P

  /**
   * Its fields in wire order
   */
  readonly schema: Schema

  /**
   * Builds one from values that already passed the schema
   * @param values each field's value by name
   */
  from(values: Readonly<Record<string, unknown>>): NoInfer<P>
}
