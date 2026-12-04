import type { PhotonDictionary } from '../../../binary/dictionary/index.ts'
import type { PhotonHashtable } from '../../../binary/hashtable/index.ts'
import { ParameterTable } from '../../../binary/parameters/index.ts'
import { Shape } from '../../../binary/shape/index.ts'
import { PhotonValue } from '../../../binary/value/index.ts'

/**
 * Writes typed parameters, leaving out the ones that are null
 * @class
 */
export class ParameterWriter {
  /**
   * What the message carries so far
   */
  public readonly parameters: ParameterTable

  /**
   * Operation or event code the message goes out with
   */
  private target: number

  /**
   * @param code operation or event code the message goes out with
   */
  private constructor(code: number) {
    this.target = code
    this.parameters = ParameterTable.of()
  }

  /**
   * A writer with no parameters yet
   * @param code operation or event code the message goes out with
   */
  public static of(code: number): ParameterWriter {
    return new ParameterWriter(code)
  }

  /**
   * Operation or event code the message goes out with
   */
  public get code(): number {
    return this.target
  }

  /**
   * Swaps the code the message goes out with
   * @param code operation or event code
   */
  public as(code: number): this {
    this.target = code

    return this
  }

  /**
   * Sets a parameter of any type
   * @param code parameter code
   * @param value typed value, or null
   */
  public value(code: number, value: PhotonValue | null): this {
    if (value !== null) this.parameters.set(code, value)

    return this
  }

  /**
   * Sets a string parameter
   * @param code parameter code
   * @param value the text, or null
   */
  public text(code: number, value: string | null): this {
    return this.value(code, value === null ? null : PhotonValue.string(value))
  }

  /**
   * Sets a bool parameter
   * @param code parameter code
   * @param value the flag, or null
   */
  public flag(code: number, value: boolean | null): this {
    return this.value(code, value === null ? null : PhotonValue.bool(value))
  }

  /**
   * Sets a byte parameter
   * @param code parameter code
   * @param value the number, or null
   */
  public byte(code: number, value: number | null): this {
    return this.value(code, value === null ? null : PhotonValue.byte(value))
  }

  /**
   * Sets an int parameter
   * @param code parameter code
   * @param value the number, or null
   */
  public int(code: number, value: number | null): this {
    return this.value(code, value === null ? null : PhotonValue.int(value))
  }

  /**
   * Sets a byte array parameter
   * @param code parameter code
   * @param value the bytes, or null
   */
  public bytes(code: number, value: Uint8Array | null): this {
    return this.value(code, value === null ? null : PhotonValue.bytes(value))
  }

  /**
   * Sets a Hashtable parameter
   * @param code parameter code
   * @param value the table, or null
   */
  public table(code: number, value: PhotonHashtable | null): this {
    return this.value(
      code,
      value === null ? null : PhotonValue.hashtable(value),
    )
  }

  /**
   * Sets a Dictionary parameter
   * @param code parameter code
   * @param value the dictionary, or null
   */
  public dictionary(code: number, value: PhotonDictionary | null): this {
    return this.value(
      code,
      value === null ? null : PhotonValue.dictionary(value),
    )
  }

  /**
   * Sets a string array parameter
   * @param code parameter code
   * @param value the texts, or null
   */
  public texts(code: number, value: readonly string[] | null): this {
    return this.list(code, Shape.string(), value)
  }

  /**
   * Sets an int array parameter
   * @param code parameter code
   * @param value the numbers, or null
   */
  public ints(code: number, value: readonly number[] | null): this {
    return this.list(code, Shape.int(), value)
  }

  /**
   * Sets a bool array parameter
   * @param code parameter code
   * @param value the flags, or null
   */
  public flags(code: number, value: readonly boolean[] | null): this {
    return this.list(code, Shape.bool(), value)
  }

  /**
   * Sets an object array parameter
   * @param code parameter code
   * @param value the typed values, or null
   */
  public values(code: number, value: readonly PhotonValue[] | null): this {
    return this.value(code, value === null ? null : PhotonValue.objects(value))
  }

  /**
   * Sets an array parameter of one element type
   * @param code parameter code
   * @param element what every item is
   * @param value the items, or null
   */
  private list(
    code: number,
    element: Shape,
    value: readonly (string | number | boolean)[] | null,
  ): this {
    return this.value(
      code,
      value === null ? null : PhotonValue.array(element, value),
    )
  }
}
