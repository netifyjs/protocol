/**
 * Structural equality helpers for binary, temporal and dynamic values
 * @class
 */
export class DeepEqual {
  /**
   * Maximum nesting depth inspected during fallback equality checks
   */
  private static readonly maxDepth: number = 64

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Compares two byte arrays element by element
   * @param left first byte array
   * @param right second byte array
   */
  public static bytes(left: unknown, right: unknown): boolean {
    if (left === right) return true
    if (
      !(left instanceof Uint8Array) ||
      !(right instanceof Uint8Array) ||
      left.length !== right.length
    ) {
      return false
    }

    for (let index = 0; index < left.length; index++) {
      if (left[index] !== right[index]) return false
    }

    return true
  }

  /**
   * Compares two Date values by epoch millisecond timestamp
   * @param left first date
   * @param right second date
   */
  public static date(left: unknown, right: unknown): boolean {
    if (left === right) return true
    if (!(left instanceof Date) || !(right instanceof Date)) return false

    return Object.is(left.getTime(), right.getTime())
  }

  /**
   * Deep equality fallback for dynamic containers and custom fields
   * @param left first value
   * @param right second value
   */
  public static values(left: unknown, right: unknown): boolean {
    return DeepEqual.check(left, right, 0)
  }

  /**
   * Bounded recursive structural equality check
   * @param left first value
   * @param right second value
   * @param depth current recursion level
   */
  private static check(left: unknown, right: unknown, depth: number): boolean {
    if (Object.is(left, right)) return true
    if (
      depth >= DeepEqual.maxDepth ||
      typeof left !== 'object' ||
      typeof right !== 'object' ||
      left === null ||
      right === null
    ) {
      return false
    }

    if (left instanceof Uint8Array || right instanceof Uint8Array) {
      return DeepEqual.bytes(left, right)
    }

    if (left instanceof Date || right instanceof Date) {
      return DeepEqual.date(left, right)
    }

    if (Array.isArray(left) || Array.isArray(right)) {
      if (
        !Array.isArray(left) ||
        !Array.isArray(right) ||
        left.length !== right.length
      ) {
        return false
      }

      for (let index = 0; index < left.length; index++) {
        if (!DeepEqual.check(left[index], right[index], depth + 1)) {
          return false
        }
      }

      return true
    }

    if (left instanceof Set || right instanceof Set) {
      if (
        !(left instanceof Set) ||
        !(right instanceof Set) ||
        left.size !== right.size
      ) {
        return false
      }

      const matched = new Uint8Array(right.size)
      for (const item of left) {
        let found = false
        let index = 0
        for (const candidate of right) {
          if (
            matched[index] === 0 &&
            DeepEqual.check(item, candidate, depth + 1)
          ) {
            matched[index] = 1
            found = true
            break
          }

          index += 1
        }

        if (!found) return false
      }

      return true
    }

    if (left instanceof Map || right instanceof Map) {
      if (
        !(left instanceof Map) ||
        !(right instanceof Map) ||
        left.size !== right.size
      ) {
        return false
      }

      for (const [key, value] of left) {
        if (!right.has(key)) return false
        if (!DeepEqual.check(value, right.get(key), depth + 1)) {
          return false
        }
      }

      return true
    }

    const leftPrototype: unknown = Object.getPrototypeOf(left)
    const rightPrototype: unknown = Object.getPrototypeOf(right)
    if (
      leftPrototype !== rightPrototype ||
      (leftPrototype !== Object.prototype && leftPrototype !== null)
    ) {
      return false
    }

    const leftRecord = left as Readonly<Record<string, unknown>>
    const rightRecord = right as Readonly<Record<string, unknown>>
    const keys = Object.keys(leftRecord)
    if (keys.length !== Object.keys(rightRecord).length) return false

    for (const key of keys) {
      if (!Object.hasOwn(rightRecord, key)) return false
      if (!DeepEqual.check(leftRecord[key], rightRecord[key], depth + 1)) {
        return false
      }
    }

    return true
  }
}
