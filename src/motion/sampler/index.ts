import type { SchemaEntry } from '../../schema/index.ts'
import type { AnyEntity } from '../../sync/any/index.ts'
import type { EntityType } from '../../sync/entity/index.ts'

/**
 * Reads the numbers that move on an entity
 * @class
 */
export class MotionSampler {
  /**
   * Names of the numbers
   */
  private readonly fields: readonly string[]

  /**
   * Place of each one in the record, or -1
   */
  private readonly places: readonly number[]

  /**
   * @param type class the entities have
   * @param fields names of the numbers
   */
  public constructor(type: EntityType<AnyEntity>, fields: readonly string[]) {
    this.fields = fields
    this.places = fields.map((field: string): number =>
      type.schema.entries.findIndex(
        (entry: SchemaEntry): boolean => entry.name === field,
      ),
    )
  }

  /**
   * Copies the numbers out
   * @param entity entity to look at
   * @param sample where they go
   */
  public read(entity: AnyEntity, sample: number[]): void {
    const { fields, places } = this
    const { values } = entity.sync
    const own = entity as unknown as Readonly<Record<string, number>>
    for (let index = 0; index < places.length; index++) {
      const place = places[index] ?? -1
      const value = place < 0 ? own[fields[index] ?? ''] : values[place]
      sample[index] = typeof value === 'number' ? value : 0
    }
  }
}
