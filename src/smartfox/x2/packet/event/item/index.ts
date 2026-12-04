import type { ItemVariable } from '../../../entity/variable/item/index.ts'

/**
 * Variables that changed on an item in an MMO room
 * @class
 */
export class SetMMOItemVariablesEvent {
  /**
   * Id of the MMO room
   */
  public readonly room: number

  /**
   * Id of the item
   */
  public readonly item: number

  /**
   * The ones that changed
   */
  public readonly variables: readonly ItemVariable[]

  /**
   * @param room id of the MMO room
   * @param item id of the item
   * @param variables the ones that changed
   */
  private constructor(
    room: number,
    item: number,
    variables: readonly ItemVariable[],
  ) {
    this.room = room
    this.item = item
    this.variables = variables
  }

  /**
   * An item variable update
   * @param room id of the MMO room
   * @param item id of the item
   * @param variables the ones that changed
   */
  public static of(
    room: number,
    item: number,
    variables: readonly ItemVariable[],
  ): SetMMOItemVariablesEvent {
    return new SetMMOItemVariablesEvent(room, item, variables)
  }
}
