/**
 * The entity escaping SmartFoxServer uses in attributes, chat and objects
 * @class
 */
export class Entities {
  /**
   * Swaps the five XML characters for their entities
   * @param value plain text
   */
  public encode(value: string): string {
    let out = ''
    let from = 0

    for (let index = 0; index < value.length; index++) {
      const entity = this.entityOf(value.charCodeAt(index))
      if (entity === null) continue

      out += value.substring(from, index) + entity
      from = index + 1
    }

    return from === 0 ? value : out + value.substring(from)
  }

  /**
   * Turns entities back into characters
   * @param value text that may hold entities
   */
  public decode(value: string): string {
    let at = value.indexOf('&')
    if (at === -1) return value

    let out = ''
    let from = 0
    while (at !== -1) {
      const end = value.indexOf(';', at)
      if (end === -1) break

      const character = this.characterOf(value.substring(at + 1, end))
      if (character === null) {
        at = value.indexOf('&', at + 1)
        continue
      }

      out += value.substring(from, at) + character
      from = end + 1
      at = value.indexOf('&', from)
    }

    return out + value.substring(from)
  }

  /**
   * The entity for a character code, or null
   * @param code one UTF-16 code unit
   */
  private entityOf(code: number): string | null {
    switch (code) {
      case 38:
        return '&amp;'
      case 60:
        return '&lt;'
      case 62:
        return '&gt;'
      case 39:
        return '&apos;'
      case 34:
        return '&quot;'
      default:
        return null
    }
  }

  /**
   * The character an entity name stands for, or null
   * @param name what sits between the ampersand and the semicolon
   */
  private characterOf(name: string): string | null {
    switch (name) {
      case 'amp':
        return '&'
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'apos':
        return "'"
      case 'quot':
        return '"'
      default:
        return this.numbered(name)
    }
  }

  /**
   * The character a numeric entity stands for, or null
   * @param name a hash, then decimal digits or an x and hex digits
   */
  private numbered(name: string): string | null {
    if (name.charCodeAt(0) !== 35 || name.length < 2) return null

    const hex = name.charCodeAt(1) === 120 || name.charCodeAt(1) === 88
    const code = hex
      ? Number.parseInt(name.substring(2), 16)
      : Number.parseInt(name.substring(1), 10)

    return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : null
  }
}
