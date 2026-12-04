import type { SfsData, SfsEntry } from '../entry/index.ts'
import type { SfsObject } from '../object/index.ts'
import { DataType, type DataTypeId } from '../type/index.ts'

/**
 * Typed values in order
 * @class
 */
export class SfsArray {
  /**
   * Values by position
   */
  private readonly values: SfsEntry[]

  /**
   * Starts empty
   */
  private constructor() {
    this.values = []
  }

  /**
   * An empty array
   */
  public static of(): SfsArray {
    return new SfsArray()
  }

  /**
   * How many values it holds
   */
  public get size(): number {
    return this.values.length
  }

  /**
   * Whether a position is past the end or holds null
   * @param index position to look at
   */
  public isNull(index: number): boolean {
    const entry = this.values[index]

    return entry === undefined || entry.type === DataType.NULL
  }

  /**
   * Every value with its wire type, in order
   */
  public entries(): IterableIterator<SfsEntry> {
    return this.values.values()
  }

  /**
   * A value with its wire type, or null
   * @param index position to look at
   */
  public entry(index: number): SfsEntry | null {
    return this.values[index] ?? null
  }

  /**
   * Appends a value under an explicit wire type
   * @param type wire id of the value's kind
   * @param value what to store
   */
  public add(type: DataTypeId, value: SfsData): this {
    this.values.push({ type, value })

    return this
  }

  /**
   * Appends a null
   */
  public addNull(): this {
    return this.add(DataType.NULL, null)
  }

  /**
   * Appends a boolean
   * @param value what to store
   */
  public addBool(value: boolean): this {
    return this.add(DataType.BOOL, value)
  }

  /**
   * Appends a signed 8 bit integer
   * @param value what to store
   */
  public addByte(value: number): this {
    return this.add(DataType.BYTE, value)
  }

  /**
   * Appends a signed 16 bit integer
   * @param value what to store
   */
  public addShort(value: number): this {
    return this.add(DataType.SHORT, value)
  }

  /**
   * Appends a signed 32 bit integer
   * @param value what to store
   */
  public addInt(value: number): this {
    return this.add(DataType.INT, value)
  }

  /**
   * Appends a signed 64 bit integer
   * @param value what to store
   */
  public addLong(value: bigint | number): this {
    return this.add(DataType.LONG, BigInt(value))
  }

  /**
   * Appends a 32 bit floating point number
   * @param value what to store
   */
  public addFloat(value: number): this {
    return this.add(DataType.FLOAT, value)
  }

  /**
   * Appends a 64 bit floating point number
   * @param value what to store
   */
  public addDouble(value: number): this {
    return this.add(DataType.DOUBLE, value)
  }

  /**
   * Appends a text of up to 32767 bytes
   * @param value what to store
   */
  public addUtfString(value: string): this {
    return this.add(DataType.UTF_STRING, value)
  }

  /**
   * Appends a long text
   * @param value what to store
   */
  public addText(value: string): this {
    return this.add(DataType.TEXT, value)
  }

  /**
   * Appends a list of booleans
   * @param value what to store
   */
  public addBoolArray(value: readonly boolean[]): this {
    return this.add(DataType.BOOL_ARRAY, value)
  }

  /**
   * Appends raw bytes
   * @param value what to store
   */
  public addByteArray(value: Uint8Array): this {
    return this.add(DataType.BYTE_ARRAY, value)
  }

  /**
   * Appends a list of 16 bit integers
   * @param value what to store
   */
  public addShortArray(value: readonly number[]): this {
    return this.add(DataType.SHORT_ARRAY, value)
  }

  /**
   * Appends a list of 32 bit integers
   * @param value what to store
   */
  public addIntArray(value: readonly number[]): this {
    return this.add(DataType.INT_ARRAY, value)
  }

  /**
   * Appends a list of 64 bit integers
   * @param value what to store
   */
  public addLongArray(value: readonly bigint[]): this {
    return this.add(DataType.LONG_ARRAY, value)
  }

  /**
   * Appends a list of 32 bit floating point numbers
   * @param value what to store
   */
  public addFloatArray(value: readonly number[]): this {
    return this.add(DataType.FLOAT_ARRAY, value)
  }

  /**
   * Appends a list of 64 bit floating point numbers
   * @param value what to store
   */
  public addDoubleArray(value: readonly number[]): this {
    return this.add(DataType.DOUBLE_ARRAY, value)
  }

  /**
   * Appends a list of texts
   * @param value what to store
   */
  public addUtfStringArray(value: readonly string[]): this {
    return this.add(DataType.UTF_STRING_ARRAY, value)
  }

  /**
   * Appends a nested array
   * @param value what to store
   */
  public addSfsArray(value: SfsArray): this {
    return this.add(DataType.SFS_ARRAY, value)
  }

  /**
   * Appends a nested object
   * @param value what to store
   */
  public addSfsObject(value: SfsObject): this {
    return this.add(DataType.SFS_OBJECT, value)
  }

  /**
   * Appends a class instance
   * @param value what to store
   */
  public addClass(value: SfsObject): this {
    return this.add(DataType.CLASS, value)
  }

  /**
   * A boolean, or null
   * @param index position to look at
   */
  public getBool(index: number): boolean | null {
    const value = this.values[index]?.value

    return typeof value === 'boolean' ? value : null
  }

  /**
   * A number of any width as a JavaScript number, or null
   * @param index position to look at
   */
  public getNumber(index: number): number | null {
    const value = this.values[index]?.value
    if (typeof value === 'number') return value

    return typeof value === 'bigint' ? Number(value) : null
  }

  /**
   * A signed 8 bit integer, or null
   * @param index position to look at
   */
  public getByte(index: number): number | null {
    return this.getNumber(index)
  }

  /**
   * A byte read as 0 to 255, or null
   * @param index position to look at
   */
  public getUnsignedByte(index: number): number | null {
    const value = this.getNumber(index)

    return value === null ? null : value & 0xff
  }

  /**
   * A signed 16 bit integer, or null
   * @param index position to look at
   */
  public getShort(index: number): number | null {
    return this.getNumber(index)
  }

  /**
   * A signed 32 bit integer, or null
   * @param index position to look at
   */
  public getInt(index: number): number | null {
    return this.getNumber(index)
  }

  /**
   * A signed 64 bit integer, or null
   * @param index position to look at
   */
  public getLong(index: number): bigint | null {
    const value = this.values[index]?.value
    if (typeof value === 'bigint') return value

    return typeof value === 'number' && Number.isInteger(value)
      ? BigInt(value)
      : null
  }

  /**
   * A 32 bit floating point number, or null
   * @param index position to look at
   */
  public getFloat(index: number): number | null {
    return this.getNumber(index)
  }

  /**
   * A 64 bit floating point number, or null
   * @param index position to look at
   */
  public getDouble(index: number): number | null {
    return this.getNumber(index)
  }

  /**
   * A text of either length, or null
   * @param index position to look at
   */
  public getUtfString(index: number): string | null {
    const value = this.values[index]?.value

    return typeof value === 'string' ? value : null
  }

  /**
   * A text of either length, or null
   * @param index position to look at
   */
  public getText(index: number): string | null {
    return this.getUtfString(index)
  }

  /**
   * List of booleans, or null
   * @param index position to look at
   */
  public getBoolArray(index: number): readonly boolean[] | null {
    const entry = this.values[index]

    return entry?.type === DataType.BOOL_ARRAY
      ? (entry.value as readonly boolean[])
      : null
  }

  /**
   * Raw bytes, or null
   * @param index position to look at
   */
  public getByteArray(index: number): Uint8Array | null {
    const entry = this.values[index]

    return entry?.type === DataType.BYTE_ARRAY
      ? (entry.value as Uint8Array)
      : null
  }

  /**
   * List of 16 bit integers, or null
   * @param index position to look at
   */
  public getShortArray(index: number): readonly number[] | null {
    const entry = this.values[index]

    return entry?.type === DataType.SHORT_ARRAY
      ? (entry.value as readonly number[])
      : null
  }

  /**
   * List of 32 bit integers, or null
   * @param index position to look at
   */
  public getIntArray(index: number): readonly number[] | null {
    const entry = this.values[index]

    return entry?.type === DataType.INT_ARRAY
      ? (entry.value as readonly number[])
      : null
  }

  /**
   * List of 64 bit integers, or null
   * @param index position to look at
   */
  public getLongArray(index: number): readonly bigint[] | null {
    const entry = this.values[index]

    return entry?.type === DataType.LONG_ARRAY
      ? (entry.value as readonly bigint[])
      : null
  }

  /**
   * List of 32 bit floating point numbers, or null
   * @param index position to look at
   */
  public getFloatArray(index: number): readonly number[] | null {
    const entry = this.values[index]

    return entry?.type === DataType.FLOAT_ARRAY
      ? (entry.value as readonly number[])
      : null
  }

  /**
   * List of 64 bit floating point numbers, or null
   * @param index position to look at
   */
  public getDoubleArray(index: number): readonly number[] | null {
    const entry = this.values[index]

    return entry?.type === DataType.DOUBLE_ARRAY
      ? (entry.value as readonly number[])
      : null
  }

  /**
   * List of texts, or null
   * @param index position to look at
   */
  public getUtfStringArray(index: number): readonly string[] | null {
    const entry = this.values[index]

    return entry?.type === DataType.UTF_STRING_ARRAY
      ? (entry.value as readonly string[])
      : null
  }

  /**
   * Nested array, or null
   * @param index position to look at
   */
  public getSfsArray(index: number): SfsArray | null {
    const entry = this.values[index]

    return entry?.type === DataType.SFS_ARRAY ? (entry.value as SfsArray) : null
  }

  /**
   * A nested object or class instance, or null
   * @param index position to look at
   */
  public getSfsObject(index: number): SfsObject | null {
    const entry = this.values[index]
    if (entry === undefined) return null

    return entry.type === DataType.SFS_OBJECT || entry.type === DataType.CLASS
      ? (entry.value as SfsObject)
      : null
  }

  /**
   * A class instance, or null
   * @param index position to look at
   */
  public getClass(index: number): SfsObject | null {
    return this.getSfsObject(index)
  }
}
