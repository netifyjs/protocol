import { ErrorMessages } from '../../balancing/code/message/index.ts'
import { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { Kind } from '../../binary/kind/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import { PropertyComparer } from '../compare/index.ts'

/**
 * The properties of a room or of one actor
 * @class
 */
export class PropertyBag {
  /**
   * Text of a swap that met another value
   */
  private static readonly DIFFERENT: string =
    "CAS update failed: property='{0}' has value='{1}'"

  /**
   * Text of a swap that met no value
   */
  private static readonly MISSING: string =
    "CAS update failed: there is no property='{0}' on server"

  /**
   * Whether writing null removes a key
   */
  public deleteNull: boolean

  /**
   * Every property in the order it was first set
   */
  private table: PhotonHashtable

  /**
   * Starts empty
   */
  private constructor() {
    this.deleteNull = false
    this.table = PhotonHashtable.of()
  }

  /**
   * An empty bag
   */
  public static of(): PropertyBag {
    return new PropertyBag()
  }

  /**
   * A copy of a table
   * @param table what to copy
   */
  public static copy(table: PhotonHashtable): PhotonHashtable {
    const copy = PhotonHashtable.of()
    for (const [key, value] of table.entries()) {
      copy.set(key, value)
    }

    return copy
  }

  /**
   * How many properties it holds
   */
  public get size(): number {
    return this.table.size
  }

  /**
   * The value under a key, or null
   * @param key typed key
   */
  public get(key: PhotonValue): PhotonValue | null {
    return this.table.get(key)
  }

  /**
   * Writes one property
   * @param key typed key
   * @param value typed value
   */
  public set(key: PhotonValue, value: PhotonValue): void {
    if (this.deleteNull && value.kind === Kind.NULL) {
      this.table.delete(key)
      return
    }

    this.table.set(key, value)
  }

  /**
   * Writes every property of a table
   * @param properties what to write
   */
  public merge(properties: PhotonHashtable): void {
    for (const [key, value] of properties.entries()) {
      this.set(key, value)
    }
  }

  /**
   * Writes a table if the expected values still hold, and says what didn't
   * @param properties what to write
   * @param expected values the bag must hold first, or null
   */
  public swap(
    properties: PhotonHashtable,
    expected: PhotonHashtable | null,
  ): string | null {
    for (const [key, value] of expected?.entries() ?? []) {
      const fault = this.mismatch(key, value)
      if (fault !== null) return fault
    }

    this.merge(properties)
    return null
  }

  /**
   * A copy of every property
   */
  public all(): PhotonHashtable {
    return PropertyBag.copy(this.table)
  }

  /**
   * A copy of some properties, with null for the missing ones
   * @param keys which properties to copy
   */
  public pick(keys: readonly PhotonValue[]): PhotonHashtable {
    const picked = PhotonHashtable.of()
    for (const key of keys) {
      if (key.kind === Kind.NULL) continue
      picked.set(key, this.table.get(key) ?? PhotonValue.null())
    }

    return picked
  }

  /**
   * Puts back an earlier copy
   * @param snapshot what the bag held before
   */
  public restore(snapshot: PhotonHashtable): void {
    this.table = PropertyBag.copy(snapshot)
  }

  /**
   * Why one expected value doesn't hold, or null
   * @param key property to look at
   * @param expected value it must have
   */
  private mismatch(key: PhotonValue, expected: PhotonValue): string | null {
    const held = this.table.get(key)
    if (held === null) {
      return expected.kind === Kind.NULL
        ? null
        : ErrorMessages.format(PropertyBag.MISSING, PropertyComparer.print(key))
    }

    if (PropertyComparer.same(held, expected)) return null

    return ErrorMessages.format(
      PropertyBag.DIFFERENT,
      PropertyComparer.print(key),
      PropertyComparer.print(held),
    )
  }
}
