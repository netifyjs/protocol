import { Kind } from '../kind/index.ts'
import type { PhotonValue } from '../value/index.ts'

/**
 * A key and its value, both typed
 */
export type HashtableEntry = readonly [key: PhotonValue, value: PhotonValue]

/**
 * Photon's Hashtable, where every key and value carries its own type
 * @class
 */
export class PhotonHashtable {
  /**
   * Entries in the order they were set
   */
  private readonly values: Map<string | PhotonValue, HashtableEntry>

  /**
   * Starts empty
   */
  private constructor() {
    this.values = new Map<string | PhotonValue, HashtableEntry>()
  }

  /**
   * An empty table
   */
  public static of(): PhotonHashtable {
    return new PhotonHashtable()
  }

  /**
   * How many entries it holds
   */
  public get size(): number {
    return this.values.size
  }

  /**
   * Sets a key, replacing the entry an equal key had
   * @param key typed key
   * @param value typed value
   */
  public set(key: PhotonValue, value: PhotonValue): this {
    if (key.kind === Kind.NULL) throw new TypeError('Key is null')

    this.values.set(key.slot ?? key, [key, value])

    return this
  }

  /**
   * The value under a key, or null
   * @param key typed key
   */
  public get(key: PhotonValue): PhotonValue | null {
    return this.values.get(key.slot ?? key)?.[1] ?? null
  }

  /**
   * Whether a key is set
   * @param key typed key
   */
  public has(key: PhotonValue): boolean {
    return this.values.has(key.slot ?? key)
  }

  /**
   * Removes a key and says whether it was there
   * @param key typed key
   */
  public delete(key: PhotonValue): boolean {
    return this.values.delete(key.slot ?? key)
  }

  /**
   * Every key with its value, in order
   */
  public entries(): IterableIterator<HashtableEntry> {
    return this.values.values()
  }
}
