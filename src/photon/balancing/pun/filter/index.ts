/* eslint-disable @typescript-eslint/no-extraneous-class */
import { Kind } from '../../../binary/kind/index.ts'
import type { PhotonValue } from '../../../binary/value/index.ts'

/**
 * Decides which cached events a cache removal filter matches
 * @class
 */
export class CacheFilter {
  /**
   * Whether a filter matches the content of a cached event
   * @param filter content of the removal request, or null
   * @param cached content of the cached event, or null
   */
  public static matches(
    filter: PhotonValue | null,
    cached: PhotonValue | null,
  ): boolean {
    if (filter === null || filter.kind === Kind.NULL) return true

    const wanted = filter.table()
    const held = cached?.table() ?? null
    if (wanted === null || held === null) return wanted === held

    for (const [key, value] of wanted.entries()) {
      const other = held.get(key)
      if (other === null || !CacheFilter.same(value, other)) return false
    }

    return true
  }

  /**
   * Whether two values are equal the way the server compares boxed values
   * @param left one value
   * @param right the other value
   */
  public static same(left: PhotonValue, right: PhotonValue): boolean {
    if (left.kind !== right.kind) return false
    if (left.kind === Kind.NULL) return true
    if (typeof left.data === 'object') return false

    return Object.is(left.data, right.data)
  }
}
