/* eslint-disable @typescript-eslint/no-extraneous-class */
import { PhotonDictionary } from '../../binary/dictionary/index.ts'
import { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { type PhotonData, PhotonValue } from '../../binary/value/index.ts'

/**
 * Compares room properties by content
 * @class
 */
export class PropertyEquality {
  /**
   * Whether two values have the same type and content
   * @param first one value
   * @param second the other
   */
  public static same(first: PhotonData, second: PhotonData): boolean {
    if (first instanceof PhotonValue && second instanceof PhotonValue) {
      return (
        first.shape.equals(second.shape) &&
        PropertyEquality.same(first.data, second.data)
      )
    }

    if (first instanceof Uint8Array && second instanceof Uint8Array) {
      return Buffer.compare(first, second) === 0
    }

    if (Array.isArray(first) && Array.isArray(second)) {
      return PropertyEquality.listed(
        first as readonly PhotonData[],
        second as readonly PhotonData[],
      )
    }

    if (first instanceof PhotonHashtable && second instanceof PhotonHashtable) {
      return PropertyEquality.tabled(first, second)
    }

    if (
      first instanceof PhotonDictionary &&
      second instanceof PhotonDictionary
    ) {
      return PropertyEquality.keyed(first, second)
    }

    return first === second
  }

  /**
   * Whether two lists hold the same items in the same order
   * @param first one list
   * @param second the other
   */
  private static listed(
    first: readonly PhotonData[],
    second: readonly PhotonData[],
  ): boolean {
    return (
      first.length === second.length &&
      first.every((item: PhotonData, index: number): boolean =>
        PropertyEquality.same(item, second[index] ?? null),
      )
    )
  }

  /**
   * Whether two hashtables hold the same entries
   * @param first one table
   * @param second the other
   */
  private static tabled(
    first: PhotonHashtable,
    second: PhotonHashtable,
  ): boolean {
    if (first.size !== second.size) return false

    for (const [key, value] of first.entries()) {
      const other = second.get(key)
      if (other === null || !PropertyEquality.same(value, other)) return false
    }

    return true
  }

  /**
   * Whether two dictionaries hold the same entries
   * @param first one dictionary
   * @param second the other
   */
  private static keyed(
    first: PhotonDictionary,
    second: PhotonDictionary,
  ): boolean {
    if (first.size !== second.size) return false

    for (const [key, value] of first.entries()) {
      if (!second.has(key) || !PropertyEquality.same(value, second.get(key))) {
        return false
      }
    }

    return true
  }
}
