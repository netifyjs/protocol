import type { SchemaType } from '../../schema/index.ts'

/**
 * Resolves a readable name for a packet class constructor
 * @class
 */
export class TypeName {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Readable class name for a packet constructor
   * @param type packet class
   */
  public static of(type: SchemaType<unknown>): string {
    const candidate: unknown = type
    if (typeof candidate === 'function' && candidate.name.length > 0) {
      return candidate.name
    }

    return 'Packet'
  }
}
