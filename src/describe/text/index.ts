import type { TextFormat } from '../../field/text/index.ts'
import type { JsonSchema } from '../json/index.ts'

/**
 * Maps built-in string formats to JSON Schema constraints
 * @class
 */
export class TextFormatSchema {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Standard JSON Schema format or pattern for a built-in string format
   * @param format built-in text format name
   */
  public static of(format: TextFormat): Partial<JsonSchema> {
    switch (format) {
      case 'uuid':
        return {
          /**
           * UUID format
           */
          format: 'uuid',
        }
      case 'email':
        return {
          /**
           * Email format
           */
          format: 'email',
        }
      case 'url':
        return {
          /**
           * URI format
           */
          format: 'uri',
        }
      case 'ip':
        return {
          /**
           * IP address format
           */
          format: 'ip',
        }
      case 'hex':
        return {
          /**
           * Hexadecimal characters pattern
           */
          pattern: '^[0-9a-fA-F]+$',
        }
      case 'alphanumeric':
        return {
          /**
           * ASCII letters and digits pattern
           */
          pattern: '^[0-9a-zA-Z]+$',
        }
    }
  }
}
