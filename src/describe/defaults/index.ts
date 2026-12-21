import { TreeShape } from '../../format/tree/index.ts'

/**
 * Converts schema default values into JSON-safe representations
 * @class
 */
export class JsonDefault {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * JSON-safe default value, or undefined
   * @param value field default value
   */
  public static from(value: unknown): unknown {
    if (
      value === null ||
      typeof value === 'boolean' ||
      typeof value === 'number' ||
      typeof value === 'string'
    ) {
      return value
    }

    if (typeof value === 'bigint') return value.toString()
    if (value instanceof Uint8Array) return TreeShape.toBase64(value)
    if (value instanceof Date) return value.toISOString()
    if (value instanceof Set) {
      return Array.from(
        value as ReadonlySet<unknown>,
        (item: unknown): unknown => JsonDefault.from(item),
      )
    }

    if (Array.isArray(value)) {
      return (value as readonly unknown[]).map((item: unknown): unknown =>
        JsonDefault.from(item),
      )
    }

    return undefined
  }
}
