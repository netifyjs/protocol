import type { FieldType } from '../../field/base/index.ts'
import type { Fields, Input, Schema, SchemaType } from '../../schema/index.ts'
import type { AnyEntity } from '../any/index.ts'
import { EntityKinds } from '../kinds/index.ts'
import { EntityLayout } from '../layout/index.ts'
import { EntityRecord } from '../record/index.ts'

/**
 * Properties an entity's fields give it
 */
export type EntityValues<F extends Fields> = {
  -readonly [K in keyof F]: F[K] extends FieldType<infer T> ? T : never
}

/**
 * Class made by Entity.of
 */
export type EntityClass<F extends Fields> = {
  /**
   * Its fields in wire order
   */
  readonly schema: Schema

  /**
   * Starts a protocol's list of entity classes
   */
  kinds(): EntityKinds

  /**
   * Starts one from each field's value
   * @param values each field's value by name
   */
  new (values: Input<F>): AnyEntity & EntityValues<F>

  /**
   * Builds the client's copy
   * @param values each field's value by name
   */
  from<E>(
    this: new (values: Input<F>) => E,
    values: Readonly<Record<string, unknown>>,
  ): E
}

/**
 * Any entity class
 */
export type EntityType<E extends AnyEntity> = SchemaType<E> & {
  /**
   * Starts a protocol's list of entity classes
   */
  kinds(): EntityKinds
}

/**
 * Something in a world that players see
 * @class
 */
export abstract class Entity implements AnyEntity {
  /**
   * What's kept about its fields
   */
  public readonly sync: EntityRecord

  /**
   * @param sync what's kept about its fields
   */
  protected constructor(sync: EntityRecord) {
    this.sync = sync
  }

  /**
   * Number the world knows it by, or 0
   */
  public get id(): number {
    return this.sync.id
  }

  /**
   * A class with these fields, for an entity class to extend
   * @param fields each field by name
   */
  public static of<F extends Fields>(fields: F): EntityClass<F> {
    const layout = EntityLayout.of(fields)

    /**
     * Holds the fields
     * @class
     */
    class FieldEntity extends Entity {
      /**
       * Its fields in wire order
       */
      public static readonly schema: Schema = layout.schema

      /**
       * @param values each field's value by name
       */
      public constructor(values: Readonly<Record<string, unknown>>) {
        super(new EntityRecord(layout, values))
      }

      /**
       * Builds the client's copy
       * @param values each field's value by name
       */
      public static from<E>(
        this: new (values: Readonly<Record<string, unknown>>) => E,
        values: Readonly<Record<string, unknown>>,
      ): E {
        return new this(values)
      }
    }

    for (const [index, slot] of layout.slots.entries()) {
      Object.defineProperty(
        FieldEntity.prototype,
        slot.name,
        Entity.accessor(index),
      )
    }

    return FieldEntity as unknown as EntityClass<F>
  }

  /**
   * Starts a protocol's list of entity classes
   */
  public static kinds(): EntityKinds {
    return new EntityKinds()
  }

  /**
   * Its id and fields, for logs
   */
  public toJSON(): Record<string, unknown> {
    const values: Record<string, unknown> = { id: this.id }
    for (const [index, slot] of this.sync.layout.slots.entries()) {
      values[slot.name] = this.sync.values[index]
    }

    return values
  }

  /**
   * Property that reads and changes one field
   * @param index place in wire order
   */
  private static accessor(index: number): PropertyDescriptor {
    return {
      get(this: Entity): unknown {
        return this.sync.values[index]
      },
      set(this: Entity, value: unknown): void {
        this.sync.set(index, value)
      },
    }
  }
}
