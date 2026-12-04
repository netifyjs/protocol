import { Kind } from '../kind/index.ts'
import type { Shape } from '../shape/index.ts'
import { type PhotonData, PhotonValue } from '../value/index.ts'

/**
 * A key and its value as the declared types hold them
 */
export type DictionaryEntry = readonly [key: PhotonData, value: PhotonData]

/**
 * Photon's Dictionary, with one declared key type and one declared value type
 * @class
 */
export class PhotonDictionary {
  /**
   * What every key is
   */
  public readonly key: Shape

  /**
   * What every value is
   */
  public readonly value: Shape

  /**
   * Entries in the order they were set
   */
  private readonly values: Map<PhotonData, DictionaryEntry>

  /**
   * @param key what every key is
   * @param value what every value is
   */
  private constructor(key: Shape, value: Shape) {
    this.key = key
    this.value = value
    this.values = new Map<PhotonData, DictionaryEntry>()
  }

  /**
   * An empty dictionary
   * @param key what every key is
   * @param value what every value is
   */
  public static of(key: Shape, value: Shape): PhotonDictionary {
    return new PhotonDictionary(key, value)
  }

  /**
   * How many entries it holds
   */
  public get size(): number {
    return this.values.size
  }

  /**
   * Sets a key, replacing the entry an equal key had
   * @param key bare key, or a typed value on an untyped side
   * @param value bare value, or a typed value on an untyped side
   */
  public set(key: PhotonData, value: PhotonData): this {
    this.values.set(this.token(key), [key, value])

    return this
  }

  /**
   * The value under a key, or null
   * @param key bare key, or a typed value on an untyped side
   */
  public get(key: PhotonData): PhotonData {
    return this.values.get(this.token(key))?.[1] ?? null
  }

  /**
   * Whether a key is set
   * @param key bare key, or a typed value on an untyped side
   */
  public has(key: PhotonData): boolean {
    return this.values.has(this.token(key))
  }

  /**
   * Removes a key and says whether it was there
   * @param key bare key, or a typed value on an untyped side
   */
  public delete(key: PhotonData): boolean {
    return this.values.delete(this.token(key))
  }

  /**
   * Every key with its value, in order
   */
  public entries(): IterableIterator<DictionaryEntry> {
    return this.values.values()
  }

  /**
   * What equal keys share
   * @param key bare key, or a typed value on an untyped side
   */
  private token(key: PhotonData): PhotonData {
    const typed =
      this.key.kind === Kind.ANY
        ? (key as PhotonValue)
        : PhotonValue.of(this.key, key)

    return typed.identity ?? key
  }
}
