/* eslint-disable @typescript-eslint/no-extraneous-class */
import {
  type DictionaryEntry,
  PhotonDictionary,
} from '../../binary/dictionary/index.ts'
import { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { Kind } from '../../binary/kind/index.ts'
import type { Shape } from '../../binary/shape/index.ts'
import { type PhotonData, PhotonValue } from '../../binary/value/index.ts'

/**
 * Compares property values the way a room does for check and swap
 * @class
 */
export class PropertyComparer {
  /**
   * Whether two property values count as equal
   * @param left one value, or null
   * @param right the other value, or null
   */
  public static same(
    left: PhotonValue | null,
    right: PhotonValue | null,
  ): boolean {
    const first = left === null || left.kind === Kind.NULL ? null : left
    const second = right === null || right.kind === Kind.NULL ? null : right
    if (first === null || second === null) return first === second

    const tables = PropertyComparer.pairs(first)
    const others = PropertyComparer.pairs(second)
    if (tables !== null || others !== null) {
      return (
        tables !== null &&
        others !== null &&
        PropertyComparer.paired(tables, others)
      )
    }

    const items = PropertyComparer.list(first)
    const rest = PropertyComparer.list(second)
    if (items !== null || rest !== null) {
      return (
        items !== null && rest !== null && PropertyComparer.listed(items, rest)
      )
    }

    return first.kind === second.kind && Object.is(first.data, second.data)
  }

  /**
   * A property value as readable text
   * @param value what to print, or null
   */
  public static print(value: PhotonValue | null): string {
    if (value === null || value.kind === Kind.NULL) return ''

    const items = PropertyComparer.list(value)
    if (items !== null) {
      return items
        .map<string>((item: PhotonValue): string =>
          PropertyComparer.print(item),
        )
        .join(', ')
    }

    const data = value.data
    if (typeof data === 'boolean') return data ? 'True' : 'False'
    if (typeof data === 'object') return ''

    return String(data)
  }

  /**
   * Keys and values of a table or dictionary in order, or null
   * @param value what to open
   */
  private static pairs(
    value: PhotonValue,
  ): readonly (readonly [PhotonValue, PhotonValue])[] | null {
    const data = value.data
    if (data instanceof PhotonHashtable) return [...data.entries()]
    if (!(data instanceof PhotonDictionary)) return null

    return [...data.entries()].map<readonly [PhotonValue, PhotonValue]>(
      (entry: DictionaryEntry): readonly [PhotonValue, PhotonValue] => [
        PropertyComparer.typed(data.key, entry[0]),
        PropertyComparer.typed(data.value, entry[1]),
      ],
    )
  }

  /**
   * An item of a typed collection as a value of its own
   * @param shape what the collection says its items are
   * @param item the item as the collection holds it
   */
  private static typed(shape: Shape, item: PhotonData): PhotonValue {
    return shape.kind === Kind.ANY || shape.kind === Kind.UNKNOWN
      ? (item as PhotonValue)
      : PhotonValue.of(shape, item)
  }

  /**
   * Items of an array or byte array as values, or null
   * @param value what to open
   */
  private static list(value: PhotonValue): readonly PhotonValue[] | null {
    const raw = value.raw()
    if (raw !== null) {
      return [...raw].map<PhotonValue>((byte: number): PhotonValue =>
        PhotonValue.byte(byte),
      )
    }

    const items = value.items()
    const element = value.shape.element
    if (items === null || element === null) return null

    return items.map<PhotonValue>((item: PhotonData): PhotonValue =>
      PropertyComparer.typed(element, item),
    )
  }

  /**
   * Whether two runs of pairs match one by one
   * @param left one run
   * @param right the other run
   */
  private static paired(
    left: readonly (readonly [PhotonValue, PhotonValue])[],
    right: readonly (readonly [PhotonValue, PhotonValue])[],
  ): boolean {
    if (left.length !== right.length) return false

    return left.every(
      (pair: readonly [PhotonValue, PhotonValue], index: number): boolean => {
        const other = right[index]
        return (
          other !== undefined &&
          PropertyComparer.same(pair[0], other[0]) &&
          PropertyComparer.same(pair[1], other[1])
        )
      },
    )
  }

  /**
   * Whether two lists match item by item
   * @param left one list
   * @param right the other list
   */
  private static listed(
    left: readonly PhotonValue[],
    right: readonly PhotonValue[],
  ): boolean {
    if (left.length !== right.length) return false

    return left.every((item: PhotonValue, index: number): boolean =>
      PropertyComparer.same(item, right[index] ?? null),
    )
  }
}
