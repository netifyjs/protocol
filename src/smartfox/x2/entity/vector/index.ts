import type { SfsArray } from '../../data/array/index.ts'
import type { SfsEntry } from '../../data/entry/index.ts'
import type { SfsObject } from '../../data/object/index.ts'
import { DataType } from '../../data/type/index.ts'

/**
 * A position or a size in an MMO room
 * @class
 */
export class Vec3D {
  /**
   * Left to right
   */
  public readonly x: number

  /**
   * Bottom to top
   */
  public readonly y: number

  /**
   * Front to back
   */
  public readonly z: number

  /**
   * Whether it travels as floats
   */
  public readonly float: boolean

  /**
   * @param x left to right
   * @param y bottom to top
   * @param z front to back
   * @param float whether it travels as floats
   */
  private constructor(x: number, y: number, z: number, float: boolean) {
    this.x = x
    this.y = y
    this.z = z
    this.float = float
  }

  /**
   * A vector of whole numbers
   * @param x left to right
   * @param y bottom to top
   * @param z front to back
   */
  public static ints(x: number, y: number, z = 0): Vec3D {
    return new Vec3D(Math.trunc(x), Math.trunc(y), Math.trunc(z), false)
  }

  /**
   * A vector of floats
   * @param x left to right
   * @param y bottom to top
   * @param z front to back
   */
  public static floats(x: number, y: number, z = 0): Vec3D {
    return new Vec3D(x, y, z, true)
  }

  /**
   * The three coordinates in order
   */
  public toArray(): number[] {
    return [this.x, this.y, this.z]
  }

  /**
   * The vector a wire value holds, or null
   * @param entry an int or float array of three
   */
  public static fromEntry(entry: SfsEntry | null): Vec3D | null {
    if (entry === null || !Array.isArray(entry.value)) return null
    if (
      entry.type !== DataType.INT_ARRAY &&
      entry.type !== DataType.FLOAT_ARRAY
    ) {
      return null
    }

    const [x, y, z] = entry.value as readonly number[]
    if (x === undefined || y === undefined || z === undefined) return null

    return new Vec3D(x, y, z, entry.type === DataType.FLOAT_ARRAY)
  }

  /**
   * Stores the vector in an object
   * @param params where it goes
   * @param key name it goes under
   * @param float whether it travels as floats
   */
  public put(
    params: SfsObject,
    key: string,
    float: boolean = this.float,
  ): void {
    if (float) params.putFloatArray(key, this.toArray())
    else params.putIntArray(key, this.toArray())
  }

  /**
   * Appends the vector to an array
   * @param array where it goes
   * @param float whether it travels as floats
   */
  public add(array: SfsArray, float: boolean = this.float): void {
    if (float) array.addFloatArray(this.toArray())
    else array.addIntArray(this.toArray())
  }

  /**
   * Whether another position is inside a box around this one
   * @param other the other position
   * @param range half the box's size on each axis
   */
  public within(other: Vec3D, range: Vec3D): boolean {
    return (
      Math.abs(this.x - other.x) <= range.x &&
      Math.abs(this.y - other.y) <= range.y &&
      Math.abs(this.z - other.z) <= range.z
    )
  }
}
