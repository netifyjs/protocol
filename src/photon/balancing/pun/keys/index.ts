/* eslint-disable @typescript-eslint/no-extraneous-class */
import { PhotonHashtable } from '../../../binary/hashtable/index.ts'
import { Kind } from '../../../binary/kind/index.ts'
import { type PhotonData, PhotonValue } from '../../../binary/value/index.ts'

/**
 * A byte key with the value under it, or null
 */
export type ByteEntry = readonly [key: number, value: PhotonValue | null]

/**
 * Reads and builds the byte keyed Hashtables PUN sends
 * @class
 */
export class ByteKeys {
  /**
   * A Hashtable of the entries that have a value
   * @param entries byte keys with their values
   */
  public static table(entries: readonly ByteEntry[]): PhotonHashtable {
    const table = PhotonHashtable.of()
    for (const [key, value] of entries) {
      if (value !== null) table.set(PhotonValue.byte(key), value)
    }

    return table
  }

  /**
   * The value under a byte key, or null
   * @param table what an event carried
   * @param key byte key
   */
  public static get(table: PhotonHashtable, key: number): PhotonValue | null {
    const value = table.get(PhotonValue.byte(key))

    return value === null || value.kind === Kind.NULL ? null : value
  }

  /**
   * An int under a byte key, or null
   * @param table what an event carried
   * @param key byte key
   */
  public static int(table: PhotonHashtable, key: number): number | null {
    const value = ByteKeys.get(table, key)

    return value?.kind === Kind.INT ? (value.data as number) : null
  }

  /**
   * An object array as typed values, or null
   * @param value what an event carried, or null
   */
  public static objects(
    value: PhotonValue | null,
  ): readonly PhotonValue[] | null {
    const items = value?.items() ?? null
    const element = value?.shape.element ?? null
    if (items === null || element === null) return null
    if (element.kind === Kind.ANY) return items as readonly PhotonValue[]

    return items.map<PhotonValue>((item: PhotonData): PhotonValue =>
      PhotonValue.of(element, item),
    )
  }

  /**
   * An int array's numbers, or null
   * @param value what an event carried, or null
   */
  public static ints(value: PhotonValue | null): readonly number[] | null {
    const items = value?.items() ?? null
    if (items === null || value?.shape.element?.kind !== Kind.INT) return null

    return items as readonly number[]
  }
}
