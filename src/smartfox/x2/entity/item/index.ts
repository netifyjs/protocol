import { SfsArray } from '../../data/array/index.ts'
import { ItemVariable } from '../variable/item/index.ts'
import { Vec3D } from '../vector/index.ts'

/**
 * A thing the server places in an MMO room
 * @class
 */
export class MMOItem {
  /**
   * Its id
   */
  public readonly id: number

  /**
   * Its variables by name
   */
  public readonly variables: Map<string, ItemVariable>

  /**
   * Where it is, or null
   */
  public position: Vec3D | null

  /**
   * Where it came into view, or null
   */
  public entry: Vec3D | null

  /**
   * @param id its id
   */
  private constructor(id: number) {
    this.id = id
    this.variables = new Map<string, ItemVariable>()
    this.position = null
    this.entry = null
  }

  /**
   * An item with no variables
   * @param id its id
   */
  public static of(id: number): MMOItem {
    return new MMOItem(id)
  }

  /**
   * The item an array describes
   * @param array one item as it travelled
   */
  public static fromArray(array: SfsArray): MMOItem {
    const item = new MMOItem(array.getInt(0) ?? -1)
    for (const variable of ItemVariable.fromList(array.getSfsArray(1))) {
      item.variables.set(variable.name, variable)
    }

    item.entry = Vec3D.fromEntry(array.entry(2))
    return item
  }

  /**
   * The item as it travels
   * @param entry where it came into view, or null
   */
  public toArray(entry: Vec3D | null = null): SfsArray {
    const array = SfsArray.of()
      .addInt(this.id)
      .addSfsArray(ItemVariable.toList(this.variables.values()))

    if (entry !== null) entry.add(array)
    return array
  }
}
