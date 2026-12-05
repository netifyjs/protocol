import type { PhotonDictionary } from '../dictionary/index.ts'
import type { EventData } from '../event/index.ts'
import type { PhotonHashtable } from '../hashtable/index.ts'
import { Kind, type KindId } from '../kind/index.ts'
import type { OperationRequest } from '../request/index.ts'
import type { OperationResponse } from '../response/index.ts'
import { Shape } from '../shape/index.ts'

/**
 * What a value holds once its type is known from elsewhere
 */
export type PhotonData =
  | null
  | boolean
  | number
  | bigint
  | string
  | Uint8Array
  | readonly PhotonData[]
  | PhotonValue
  | PhotonHashtable
  | PhotonDictionary
  | OperationRequest
  | OperationResponse
  | EventData

/**
 * A value together with its exact Photon type
 * @class
 */
export class PhotonValue {
  /**
   * The one null there is
   */
  private static readonly empty: PhotonValue = new PhotonValue(
    Shape.nothing(),
    null,
  )

  /**
   * Lowest whole number with a kept label
   */
  private static readonly lowest: number = -128

  /**
   * Highest whole number with a kept label
   */
  private static readonly highest: number = 255

  /**
   * Labels of small whole numbers, by kind and then value
   */
  private static readonly labels: Map<KindId, (string | undefined)[]> = new Map<
    KindId,
    (string | undefined)[]
  >()

  /**
   * Its exact type
   */
  public readonly shape: Shape

  /**
   * What it holds
   */
  public readonly data: PhotonData

  /**
   * What tables file it under once it's been worked out, or null
   */
  private label: string | null

  /**
   * Whether its place in tables has been worked out
   */
  private labelled: boolean

  /**
   * @param shape its exact type
   * @param data what it holds
   */
  private constructor(shape: Shape, data: PhotonData) {
    this.shape = shape
    this.data = data
    this.label = null
    this.labelled = false
  }

  /**
   * A value of any shape
   * @param shape its exact type
   * @param data what it holds
   */
  public static of(shape: Shape, data: PhotonData): PhotonValue {
    return new PhotonValue(shape, data)
  }

  /**
   * Null
   */
  public static null(): PhotonValue {
    return PhotonValue.empty
  }

  /**
   * A boolean
   * @param value what to hold
   */
  public static bool(value: boolean): PhotonValue {
    return new PhotonValue(Shape.bool(), value)
  }

  /**
   * An unsigned 8 bit integer
   * @param value what to hold
   */
  public static byte(value: number): PhotonValue {
    return new PhotonValue(Shape.byte(), PhotonValue.whole(value, 0, 255))
  }

  /**
   * A signed 16 bit integer
   * @param value what to hold
   */
  public static short(value: number): PhotonValue {
    return new PhotonValue(
      Shape.short(),
      PhotonValue.whole(value, -32_768, 32_767),
    )
  }

  /**
   * A signed 32 bit integer
   * @param value what to hold
   */
  public static int(value: number): PhotonValue {
    return new PhotonValue(
      Shape.int(),
      PhotonValue.whole(value, -2_147_483_648, 2_147_483_647),
    )
  }

  /**
   * A signed 64 bit integer
   * @param value what to hold
   */
  public static long(value: bigint | number): PhotonValue {
    const wide = BigInt(value)
    if (BigInt.asIntN(64, wide) !== wide) {
      throw new RangeError('Number is out of range')
    }

    return new PhotonValue(Shape.long(), wide)
  }

  /**
   * A 32 bit floating point number
   * @param value what to hold
   */
  public static float(value: number): PhotonValue {
    return new PhotonValue(Shape.float(), value)
  }

  /**
   * A 64 bit floating point number
   * @param value what to hold
   */
  public static double(value: number): PhotonValue {
    return new PhotonValue(Shape.double(), value)
  }

  /**
   * A text
   * @param value what to hold
   */
  public static string(value: string): PhotonValue {
    return new PhotonValue(Shape.string(), value)
  }

  /**
   * Raw bytes
   * @param value what to hold
   */
  public static bytes(value: Uint8Array): PhotonValue {
    return new PhotonValue(Shape.bytes(), value)
  }

  /**
   * A list of one element type
   * @param element what every item is
   * @param items the items without their types
   */
  public static array(
    element: Shape,
    items: readonly PhotonData[],
  ): PhotonValue {
    return new PhotonValue(Shape.array(element), items)
  }

  /**
   * A list of values that each carry their own type
   * @param items the values in order
   */
  public static objects(items: readonly PhotonValue[]): PhotonValue {
    return new PhotonValue(Shape.array(Shape.any()), items)
  }

  /**
   * A table of typed keys and typed values
   * @param table what to hold
   */
  public static hashtable(table: PhotonHashtable): PhotonValue {
    return new PhotonValue(Shape.hashtable(), table)
  }

  /**
   * A table with declared key and value types
   * @param dictionary what to hold
   */
  public static dictionary(dictionary: PhotonDictionary): PhotonValue {
    return new PhotonValue(
      Shape.dictionary(dictionary.key, dictionary.value),
      dictionary,
    )
  }

  /**
   * Bytes of a type the game registered
   * @param code what the type was registered under
   * @param payload bytes its serialiser produced
   */
  public static custom(code: number, payload: Uint8Array): PhotonValue {
    return new PhotonValue(
      Shape.custom(PhotonValue.whole(code, 0, 255)),
      payload,
    )
  }

  /**
   * A nested operation request
   * @param request what to hold
   */
  public static request(request: OperationRequest): PhotonValue {
    return new PhotonValue(Shape.request(), request)
  }

  /**
   * A nested operation response
   * @param response what to hold
   */
  public static response(response: OperationResponse): PhotonValue {
    return new PhotonValue(Shape.response(), response)
  }

  /**
   * A nested event
   * @param event what to hold
   */
  public static event(event: EventData): PhotonValue {
    return new PhotonValue(Shape.event(), event)
  }

  /**
   * Which type it is
   */
  public get kind(): KindId {
    return this.shape.kind
  }

  /**
   * Text that's equal for equal table keys, or null
   */
  public get identity(): string | null {
    const data = this.data
    if (typeof data === 'object') return null

    return `${String(this.shape.kind)}:${String(data)}`
  }

  /**
   * What tables file it under, or null
   */
  public get slot(): string | null {
    const data = this.data
    if (typeof data === 'string') {
      return data.charCodeAt(0) === 0 ? `\0\0${data}` : data
    }

    if (this.labelled) return this.label

    this.labelled = true
    if (typeof data === 'number') {
      this.label = PhotonValue.numbered(this.shape.kind, data)
    } else {
      this.label =
        typeof data === 'object'
          ? null
          : `\0${String(this.shape.kind)}:${String(data)}`
    }

    return this.label
  }

  /**
   * The label of a number, kept for small whole ones
   * @param kind its type
   * @param data the number
   */
  private static numbered(kind: KindId, data: number): string {
    const small =
      Number.isInteger(data) &&
      data >= PhotonValue.lowest &&
      data <= PhotonValue.highest
    if (!small) return `\0${String(kind)}:${String(data)}`

    let labels = PhotonValue.labels.get(kind)
    if (labels === undefined) {
      labels = new Array<string | undefined>(
        PhotonValue.highest - PhotonValue.lowest + 1,
      ).fill(undefined)
      PhotonValue.labels.set(kind, labels)
    }

    const at = data - PhotonValue.lowest
    const known = labels[at]
    if (known !== undefined) return known

    const label = `\0${String(kind)}:${String(data)}`
    labels[at] = label

    return label
  }

  /**
   * A byte, short, int or long as a number, or null
   */
  public integer(): number | null {
    switch (this.shape.kind) {
      case Kind.BYTE:
      case Kind.SHORT:
      case Kind.INT:
        return this.data as number
      case Kind.LONG:
        return PhotonValue.narrow(this.data as bigint)
      default:
        return null
    }
  }

  /**
   * A long as a number, or null
   * @param wide the 64 bit value
   */
  private static narrow(wide: bigint): number | null {
    const value = Number(wide)

    return Number.isSafeInteger(value) ? value : null
  }

  /**
   * A string's text, or null
   */
  public text(): string | null {
    return typeof this.data === 'string' ? this.data : null
  }

  /**
   * A boolean's value, or null
   */
  public flag(): boolean | null {
    return typeof this.data === 'boolean' ? this.data : null
  }

  /**
   * A byte array's bytes, or null
   */
  public raw(): Uint8Array | null {
    if (this.shape.kind !== Kind.BYTES) return null

    return this.data as Uint8Array
  }

  /**
   * An array's items, or null
   */
  public items(): readonly PhotonData[] | null {
    if (this.shape.kind !== Kind.ARRAY) return null

    return this.data as readonly PhotonData[]
  }

  /**
   * The hashtable it holds, or null
   */
  public table(): PhotonHashtable | null {
    if (this.shape.kind !== Kind.HASHTABLE) return null

    return this.data as PhotonHashtable
  }

  /**
   * A whole number inside a range
   * @param value number to check
   * @param least smallest allowed
   * @param most largest allowed
   */
  private static whole(value: number, least: number, most: number): number {
    if (!Number.isInteger(value) || value < least || value > most) {
      throw new RangeError('Number is out of range')
    }

    return value
  }
}
