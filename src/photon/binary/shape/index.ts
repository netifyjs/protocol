import { Kind, type KindId } from '../kind/index.ts'

/**
 * The declared type of a value, an array element or a dictionary side
 * @class
 */
export class Shape {
  /**
   * Shapes that need nothing beyond their kind
   */
  private static readonly plain: Map<KindId, Shape> = new Map<KindId, Shape>()

  /**
   * Which type it is
   */
  public readonly kind: KindId

  /**
   * Element type of an array, or null
   */
  public readonly element: Shape | null

  /**
   * Key type of a dictionary, or null
   */
  public readonly key: Shape | null

  /**
   * Value type of a dictionary, or null
   */
  public readonly value: Shape | null

  /**
   * Code a custom type was registered under, or null
   */
  public readonly code: number | null

  /**
   * @param kind which type it is
   * @param element element type of an array, or null
   * @param key key type of a dictionary, or null
   * @param value value type of a dictionary, or null
   * @param code custom type code, or null
   */
  private constructor(
    kind: KindId,
    element: Shape | null,
    key: Shape | null,
    value: Shape | null,
    code: number | null,
  ) {
    this.kind = kind
    this.element = element
    this.key = key
    this.value = value
    this.code = code
  }

  /**
   * A shape that's fully described by its kind
   * @param kind which type it is
   */
  public static of(kind: KindId): Shape {
    const known = Shape.plain.get(kind)
    if (known !== undefined) return known

    const shape = new Shape(kind, null, null, null, null)
    Shape.plain.set(kind, shape)

    return shape
  }

  /**
   * An element type nobody stated
   */
  public static unknown(): Shape {
    return Shape.of(Kind.UNKNOWN)
  }

  /**
   * Any value, each one carrying its own type
   */
  public static any(): Shape {
    return Shape.of(Kind.ANY)
  }

  /**
   * Null
   */
  public static nothing(): Shape {
    return Shape.of(Kind.NULL)
  }

  /**
   * True or false
   */
  public static bool(): Shape {
    return Shape.of(Kind.BOOL)
  }

  /**
   * Unsigned 8 bit integer
   */
  public static byte(): Shape {
    return Shape.of(Kind.BYTE)
  }

  /**
   * Signed 16 bit integer
   */
  public static short(): Shape {
    return Shape.of(Kind.SHORT)
  }

  /**
   * Signed 32 bit integer
   */
  public static int(): Shape {
    return Shape.of(Kind.INT)
  }

  /**
   * Signed 64 bit integer
   */
  public static long(): Shape {
    return Shape.of(Kind.LONG)
  }

  /**
   * 32 bit floating point number
   */
  public static float(): Shape {
    return Shape.of(Kind.FLOAT)
  }

  /**
   * 64 bit floating point number
   */
  public static double(): Shape {
    return Shape.of(Kind.DOUBLE)
  }

  /**
   * Text
   */
  public static string(): Shape {
    return Shape.of(Kind.STRING)
  }

  /**
   * Raw bytes
   */
  public static bytes(): Shape {
    return Shape.of(Kind.BYTES)
  }

  /**
   * Table of typed keys and typed values
   */
  public static hashtable(): Shape {
    return Shape.of(Kind.HASHTABLE)
  }

  /**
   * Nested operation request
   */
  public static request(): Shape {
    return Shape.of(Kind.REQUEST)
  }

  /**
   * Nested operation response
   */
  public static response(): Shape {
    return Shape.of(Kind.RESPONSE)
  }

  /**
   * Nested event
   */
  public static event(): Shape {
    return Shape.of(Kind.EVENT)
  }

  /**
   * A list of one element type
   * @param element what every item is
   */
  public static array(element: Shape): Shape {
    return new Shape(Kind.ARRAY, element, null, null, null)
  }

  /**
   * A table with declared key and value types
   * @param key what every key is
   * @param value what every value is
   */
  public static dictionary(key: Shape, value: Shape): Shape {
    return new Shape(Kind.DICTIONARY, null, key, value, null)
  }

  /**
   * A type the game registered
   * @param code what it was registered under
   */
  public static custom(code: number): Shape {
    return new Shape(Kind.CUSTOM, null, null, null, code)
  }

  /**
   * Whether both describe the same type
   * @param other shape to compare with
   */
  public equals(other: Shape): boolean {
    if (this === other) return true
    if (this.kind !== other.kind || this.code !== other.code) return false

    return (
      Shape.alike(this.element, other.element) &&
      Shape.alike(this.key, other.key) &&
      Shape.alike(this.value, other.value)
    )
  }

  /**
   * One shape that fits both with unknown parts filled in, or null
   * @param other shape to combine with
   */
  public merge(other: Shape): Shape | null {
    if (this.kind === Kind.UNKNOWN) return other
    if (other.kind === Kind.UNKNOWN || this === other) return this
    if (this.kind !== other.kind || this.code !== other.code) return null

    if (this.element !== null && other.element !== null) {
      const element = this.element.merge(other.element)

      return element === null ? null : Shape.array(element)
    }

    if (this.key === null || other.key === null) return this
    if (this.value === null || other.value === null) return this

    const key = this.key.merge(other.key)
    const value = this.value.merge(other.value)
    if (key === null || value === null) return null

    return Shape.dictionary(key, value)
  }

  /**
   * Whether two optional parts describe the same type
   * @param left one part
   * @param right the other part
   */
  private static alike(left: Shape | null, right: Shape | null): boolean {
    if (left === null || right === null) return left === right

    return left.equals(right)
  }
}
