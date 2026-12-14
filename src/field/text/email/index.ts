/**
 * Linear-time email address validation without regex backtracking
 * @class
 */
export class EmailCheck {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Whether a string is a valid unquoted email address
   * @param value candidate string
   */
  public static isValid(value: string): boolean {
    if (value.length < 3 || value.length > 254) return false

    const at = value.indexOf('@')
    if (at <= 0 || at > 64 || at !== value.lastIndexOf('@')) return false

    const domainStart = at + 1
    const domainLength = value.length - domainStart
    if (domainLength < 3 || domainLength > 253) return false

    if (value.charCodeAt(0) === 0x2e || value.charCodeAt(at - 1) === 0x2e) {
      return false
    }

    let previousDot = false
    for (let index = 0; index < at; index++) {
      const code = value.charCodeAt(index)
      if (code === 0x2e) {
        if (previousDot) return false
        previousDot = true
        continue
      }

      previousDot = false
      if (!EmailCheck.isLocalChar(code)) return false
    }

    let labelLength = 0
    let labels = 1
    let lastCode = 0
    for (let index = domainStart; index < value.length; index++) {
      const code = value.charCodeAt(index)
      if (code === 0x2e) {
        if (labelLength === 0 || lastCode === 0x2d) return false
        labelLength = 0
        labels += 1
        lastCode = code
        continue
      }

      if (labelLength === 0 && code === 0x2d) return false
      if (!EmailCheck.isDomainChar(code)) return false

      labelLength += 1
      if (labelLength > 63) return false
      lastCode = code
    }

    return labels >= 2 && labelLength >= 2 && lastCode !== 0x2d
  }

  /**
   * Whether an ASCII code is valid in an unquoted email local part
   * @param code UTF-16 code unit
   */
  private static isLocalChar(code: number): boolean {
    if (
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122)
    ) {
      return true
    }

    return (
      code === 0x21 ||
      (code >= 0x23 && code <= 0x27) ||
      code === 0x2a ||
      code === 0x2b ||
      code === 0x2d ||
      code === 0x2f ||
      code === 0x3d ||
      code === 0x3f ||
      (code >= 0x5e && code <= 0x60) ||
      (code >= 0x7b && code <= 0x7e)
    )
  }

  /**
   * Whether an ASCII code is valid in a DNS hostname label
   * @param code UTF-16 code unit
   */
  private static isDomainChar(code: number): boolean {
    return (
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      code === 0x2d
    )
  }
}
