import { UuidField } from '../../uuid/index.ts'
import { AddressCheck } from '../address/index.ts'
import { TextChars } from '../chars/index.ts'
import { EmailCheck } from '../email/index.ts'
import type { TextFormat } from '../format/index.ts'

/**
 * Dispatches built-in linear-time text format checks
 * @class
 */
export class TextMatcher {
  /**
   * Built-in format names accepted by TextOptions.format
   */
  private static readonly formats: ReadonlySet<string> = new Set<string>([
    'uuid',
    'email',
    'url',
    'ip',
    'hex',
    'alphanumeric',
  ])

  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Whether a format name is a recognised built-in format
   * @param format format name
   */
  public static has(format: string): boolean {
    return TextMatcher.formats.has(format)
  }

  /**
   * Runs one built-in linear-time format check
   * @param value candidate string
   * @param format format name
   */
  public static matches(value: string, format: TextFormat): boolean {
    switch (format) {
      case 'uuid':
        return UuidField.isValid(value)
      case 'hex':
        return TextChars.isHex(value)
      case 'alphanumeric':
        return TextChars.isAlphanumeric(value)
      case 'email':
        return EmailCheck.isValid(value)
      case 'url':
        return TextChars.isUrl(value)
      case 'ip':
        return AddressCheck.isValid(value)
    }
  }
}
