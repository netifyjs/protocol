import type { SfsArray } from '../array/index.ts'
import type { SfsData, SfsEntry } from '../entry/index.ts'
import { DataType, type DataTypeId } from '../type/index.ts'

/**
 * Typed values by name, the unit every message is made of
 * @class
 */
export class SfsObject {
  /**
   * Most keys it looks through one by one
   */
  private static readonly scanned: number = 12

  /**
   * Keys in the order they were first set
   */
  private readonly names: string[]

  /**
   * The value of each key, in step with the keys
   */
  private readonly held: SfsEntry[]

  /**
   * Where each key sits once there are many, or null
   */
  private index: Map<string, number> | null

  /**
   * Starts empty
   */
  private constructor() {
    this.names = []
    this.held = []
    this.index = null
  }

  /**
   * An empty object
   */
  public static of(): SfsObject {
    return new SfsObject()
  }

  /**
   * How many keys it holds
   */
  public get size(): number {
    return this.names.length
  }

  /**
   * Whether a key is set
   * @param key name to look for
   */
  public has(key: string): boolean {
    return this.find(key) >= 0
  }

  /**
   * Whether a key is missing or holds null
   * @param key name to look for
   */
  public isNull(key: string): boolean {
    const entry = this.lookup(key)

    return entry === undefined || entry.type === DataType.NULL
  }

  /**
   * Takes a key out, false if it wasn't set
   * @param key name to remove
   */
  public remove(key: string): boolean {
    const at = this.find(key)
    if (at < 0) return false

    this.names.splice(at, 1)
    this.held.splice(at, 1)
    this.index = null

    return true
  }

  /**
   * Every key that's set
   */
  public keys(): string[] {
    return [...this.names]
  }

  /**
   * Every key with its typed value
   */
  public *entries(): IterableIterator<[string, SfsEntry]> {
    for (const [at, key] of this.names.entries()) {
      const entry = this.held[at]
      if (entry !== undefined) yield [key, entry]
    }
  }

  /**
   * The key at a position, or null
   * @param position how many keys were set before it
   */
  public keyAt(position: number): string | null {
    return this.names[position] ?? null
  }

  /**
   * The typed value at a position, or null
   * @param position how many keys were set before it
   */
  public entryAt(position: number): SfsEntry | null {
    return this.held[position] ?? null
  }

  /**
   * A value with its wire type, or null
   * @param key name to look for
   */
  public entry(key: string): SfsEntry | null {
    return this.lookup(key) ?? null
  }

  /**
   * Sets a value under an explicit wire type
   * @param key name to set
   * @param type wire id of the value's kind
   * @param value what to store
   */
  public put(key: string, type: DataTypeId, value: SfsData): this {
    const at = this.find(key)
    if (at >= 0) {
      this.held[at] = { type, value }
      return this
    }

    this.index?.set(key, this.names.length)
    this.names.push(key)
    this.held.push({ type, value })

    return this
  }

  /**
   * Sets a key to null
   * @param key name to set
   */
  public putNull(key: string): this {
    return this.put(key, DataType.NULL, null)
  }

  /**
   * Stores a boolean
   * @param key name to set
   * @param value what to store
   */
  public putBool(key: string, value: boolean): this {
    return this.put(key, DataType.BOOL, value)
  }

  /**
   * Stores a signed 8 bit integer
   * @param key name to set
   * @param value what to store
   */
  public putByte(key: string, value: number): this {
    return this.put(key, DataType.BYTE, value)
  }

  /**
   * Stores a signed 16 bit integer
   * @param key name to set
   * @param value what to store
   */
  public putShort(key: string, value: number): this {
    return this.put(key, DataType.SHORT, value)
  }

  /**
   * Stores a signed 32 bit integer
   * @param key name to set
   * @param value what to store
   */
  public putInt(key: string, value: number): this {
    return this.put(key, DataType.INT, value)
  }

  /**
   * Stores a signed 64 bit integer
   * @param key name to set
   * @param value what to store
   */
  public putLong(key: string, value: bigint | number): this {
    return this.put(key, DataType.LONG, BigInt(value))
  }

  /**
   * Stores a 32 bit floating point number
   * @param key name to set
   * @param value what to store
   */
  public putFloat(key: string, value: number): this {
    return this.put(key, DataType.FLOAT, value)
  }

  /**
   * Stores a 64 bit floating point number
   * @param key name to set
   * @param value what to store
   */
  public putDouble(key: string, value: number): this {
    return this.put(key, DataType.DOUBLE, value)
  }

  /**
   * Stores a text of up to 32767 bytes
   * @param key name to set
   * @param value what to store
   */
  public putUtfString(key: string, value: string): this {
    return this.put(key, DataType.UTF_STRING, value)
  }

  /**
   * Stores a long text
   * @param key name to set
   * @param value what to store
   */
  public putText(key: string, value: string): this {
    return this.put(key, DataType.TEXT, value)
  }

  /**
   * Stores a list of booleans
   * @param key name to set
   * @param value what to store
   */
  public putBoolArray(key: string, value: readonly boolean[]): this {
    return this.put(key, DataType.BOOL_ARRAY, value)
  }

  /**
   * Stores raw bytes
   * @param key name to set
   * @param value what to store
   */
  public putByteArray(key: string, value: Uint8Array): this {
    return this.put(key, DataType.BYTE_ARRAY, value)
  }

  /**
   * Stores a list of 16 bit integers
   * @param key name to set
   * @param value what to store
   */
  public putShortArray(key: string, value: readonly number[]): this {
    return this.put(key, DataType.SHORT_ARRAY, value)
  }

  /**
   * Stores a list of 32 bit integers
   * @param key name to set
   * @param value what to store
   */
  public putIntArray(key: string, value: readonly number[]): this {
    return this.put(key, DataType.INT_ARRAY, value)
  }

  /**
   * Stores a list of 64 bit integers
   * @param key name to set
   * @param value what to store
   */
  public putLongArray(key: string, value: readonly bigint[]): this {
    return this.put(key, DataType.LONG_ARRAY, value)
  }

  /**
   * Stores a list of 32 bit floating point numbers
   * @param key name to set
   * @param value what to store
   */
  public putFloatArray(key: string, value: readonly number[]): this {
    return this.put(key, DataType.FLOAT_ARRAY, value)
  }

  /**
   * Stores a list of 64 bit floating point numbers
   * @param key name to set
   * @param value what to store
   */
  public putDoubleArray(key: string, value: readonly number[]): this {
    return this.put(key, DataType.DOUBLE_ARRAY, value)
  }

  /**
   * Stores a list of texts
   * @param key name to set
   * @param value what to store
   */
  public putUtfStringArray(key: string, value: readonly string[]): this {
    return this.put(key, DataType.UTF_STRING_ARRAY, value)
  }

  /**
   * Stores a nested array
   * @param key name to set
   * @param value what to store
   */
  public putSfsArray(key: string, value: SfsArray): this {
    return this.put(key, DataType.SFS_ARRAY, value)
  }

  /**
   * Stores a nested object
   * @param key name to set
   * @param value what to store
   */
  public putSfsObject(key: string, value: SfsObject): this {
    return this.put(key, DataType.SFS_OBJECT, value)
  }

  /**
   * Stores a class instance
   * @param key name to set
   * @param value what to store
   */
  public putClass(key: string, value: SfsObject): this {
    return this.put(key, DataType.CLASS, value)
  }

  /**
   * A boolean, or null
   * @param key name to look for
   */
  public getBool(key: string): boolean | null {
    const value = this.lookup(key)?.value

    return typeof value === 'boolean' ? value : null
  }

  /**
   * A number of any width as a JavaScript number, or null
   * @param key name to look for
   */
  public getNumber(key: string): number | null {
    const value = this.lookup(key)?.value
    if (typeof value === 'number') return value

    return typeof value === 'bigint' ? Number(value) : null
  }

  /**
   * A signed 8 bit integer, or null
   * @param key name to look for
   */
  public getByte(key: string): number | null {
    return this.getNumber(key)
  }

  /**
   * A byte read as 0 to 255, or null
   * @param key name to look for
   */
  public getUnsignedByte(key: string): number | null {
    const value = this.getNumber(key)

    return value === null ? null : value & 0xff
  }

  /**
   * A signed 16 bit integer, or null
   * @param key name to look for
   */
  public getShort(key: string): number | null {
    return this.getNumber(key)
  }

  /**
   * A signed 32 bit integer, or null
   * @param key name to look for
   */
  public getInt(key: string): number | null {
    return this.getNumber(key)
  }

  /**
   * A signed 64 bit integer, or null
   * @param key name to look for
   */
  public getLong(key: string): bigint | null {
    const value = this.lookup(key)?.value
    if (typeof value === 'bigint') return value

    return typeof value === 'number' && Number.isInteger(value)
      ? BigInt(value)
      : null
  }

  /**
   * A 32 bit floating point number, or null
   * @param key name to look for
   */
  public getFloat(key: string): number | null {
    return this.getNumber(key)
  }

  /**
   * A 64 bit floating point number, or null
   * @param key name to look for
   */
  public getDouble(key: string): number | null {
    return this.getNumber(key)
  }

  /**
   * A text of either length, or null
   * @param key name to look for
   */
  public getUtfString(key: string): string | null {
    const value = this.lookup(key)?.value

    return typeof value === 'string' ? value : null
  }

  /**
   * A text of either length, or null
   * @param key name to look for
   */
  public getText(key: string): string | null {
    return this.getUtfString(key)
  }

  /**
   * List of booleans, or null
   * @param key name to look for
   */
  public getBoolArray(key: string): readonly boolean[] | null {
    const entry = this.lookup(key)

    return entry?.type === DataType.BOOL_ARRAY
      ? (entry.value as readonly boolean[])
      : null
  }

  /**
   * Raw bytes, or null
   * @param key name to look for
   */
  public getByteArray(key: string): Uint8Array | null {
    const entry = this.lookup(key)

    return entry?.type === DataType.BYTE_ARRAY
      ? (entry.value as Uint8Array)
      : null
  }

  /**
   * List of 16 bit integers, or null
   * @param key name to look for
   */
  public getShortArray(key: string): readonly number[] | null {
    const entry = this.lookup(key)

    return entry?.type === DataType.SHORT_ARRAY
      ? (entry.value as readonly number[])
      : null
  }

  /**
   * List of 32 bit integers, or null
   * @param key name to look for
   */
  public getIntArray(key: string): readonly number[] | null {
    const entry = this.lookup(key)

    return entry?.type === DataType.INT_ARRAY
      ? (entry.value as readonly number[])
      : null
  }

  /**
   * List of 64 bit integers, or null
   * @param key name to look for
   */
  public getLongArray(key: string): readonly bigint[] | null {
    const entry = this.lookup(key)

    return entry?.type === DataType.LONG_ARRAY
      ? (entry.value as readonly bigint[])
      : null
  }

  /**
   * List of 32 bit floating point numbers, or null
   * @param key name to look for
   */
  public getFloatArray(key: string): readonly number[] | null {
    const entry = this.lookup(key)

    return entry?.type === DataType.FLOAT_ARRAY
      ? (entry.value as readonly number[])
      : null
  }

  /**
   * List of 64 bit floating point numbers, or null
   * @param key name to look for
   */
  public getDoubleArray(key: string): readonly number[] | null {
    const entry = this.lookup(key)

    return entry?.type === DataType.DOUBLE_ARRAY
      ? (entry.value as readonly number[])
      : null
  }

  /**
   * List of texts, or null
   * @param key name to look for
   */
  public getUtfStringArray(key: string): readonly string[] | null {
    const entry = this.lookup(key)

    return entry?.type === DataType.UTF_STRING_ARRAY
      ? (entry.value as readonly string[])
      : null
  }

  /**
   * Nested array, or null
   * @param key name to look for
   */
  public getSfsArray(key: string): SfsArray | null {
    const entry = this.lookup(key)

    return entry?.type === DataType.SFS_ARRAY ? (entry.value as SfsArray) : null
  }

  /**
   * A nested object or class instance, or null
   * @param key name to look for
   */
  public getSfsObject(key: string): SfsObject | null {
    const entry = this.lookup(key)
    if (entry === undefined) return null

    return entry.type === DataType.SFS_OBJECT || entry.type === DataType.CLASS
      ? (entry.value as SfsObject)
      : null
  }

  /**
   * A class instance, or null
   * @param key name to look for
   */
  public getClass(key: string): SfsObject | null {
    return this.getSfsObject(key)
  }

  /**
   * The typed value under a key, or nothing
   * @param key name to look for
   */
  private lookup(key: string): SfsEntry | undefined {
    return this.held[this.find(key)]
  }

  /**
   * Where a key sits, or -1
   * @param key name to look for
   */
  private find(key: string): number {
    const names = this.names
    if (names.length <= SfsObject.scanned) return names.indexOf(key)

    return this.indexed().get(key) ?? -1
  }

  /**
   * Where every key sits
   */
  private indexed(): Map<string, number> {
    if (this.index !== null) return this.index

    const index = new Map<string, number>()
    for (const [at, key] of this.names.entries()) {
      index.set(key, at)
    }

    this.index = index
    return index
  }
}
