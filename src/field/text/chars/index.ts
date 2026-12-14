/**
 * Linear-time character class and URL checks for text fields
 * @class
 */
export class TextChars {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Whether every code unit is ASCII
   * @param value candidate string
   */
  public static isAscii(value: string): boolean {
    for (let index = 0; index < value.length; index++) {
      if (value.charCodeAt(index) > 0x7f) return false
    }

    return true
  }

  /**
   * Whether no C0, DEL or C1 control character appears in value
   * @param value candidate string
   */
  public static hasNoControl(value: string): boolean {
    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index)
      if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
        return false
      }
    }

    return true
  }

  /**
   * Whether a non-empty string holds only ASCII hex digits
   * @param value candidate string
   */
  public static isHex(value: string): boolean {
    if (value.length === 0) return false

    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index)
      const digit = code >= 48 && code <= 57
      const upper = code >= 65 && code <= 70
      const lower = code >= 97 && code <= 102
      if (!digit && !upper && !lower) return false
    }

    return true
  }

  /**
   * Whether a non-empty string holds only ASCII letters and digits
   * @param value candidate string
   */
  public static isAlphanumeric(value: string): boolean {
    if (value.length === 0) return false

    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index)
      const digit = code >= 48 && code <= 57
      const upper = code >= 65 && code <= 90
      const lower = code >= 97 && code <= 122
      if (!digit && !upper && !lower) return false
    }

    return true
  }

  /**
   * Linear-time HTTP or HTTPS URL validation
   * @param value candidate string
   */
  public static isUrl(value: string): boolean {
    if (value.length < 10) return false
    if (!value.startsWith('http://') && !value.startsWith('https://')) {
      return false
    }

    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index)
      if (code <= 0x20 || code === 0x7f) return false
    }

    return URL.canParse(value)
  }
}
