import { Escalation, type EscalationOptions } from '../escalation/index.ts'

/**
 * What happens to a line with a listed word
 */
export type FilterMode = 'mask' | 'remove'

/**
 * Which words are unwanted and what to do about them
 */
export type FilterOptions = EscalationOptions & {
  /**
   * What to look for, in any case
   */
  readonly words: readonly string[]

  /**
   * Cover the word or drop the whole line, mask by default
   */
  readonly mode?: FilterMode

  /**
   * Character that covers each hidden letter
   */
  readonly mask?: string

  /**
   * Whether user and room names are checked too, on by default
   */
  readonly names?: boolean

  /**
   * Whether offenders are warned, kicked and banned, on by default
   */
  readonly punish?: boolean

  /**
   * Characters ignored inside a word, common punctuation by default
   */
  readonly strip?: string
}

/**
 * Finds and hides unwanted words
 * @class
 */
export class WordFilter {
  /**
   * Characters ignored inside a word unless the options say otherwise
   */
  public static readonly strip: string = ',.;:_!$%&/#*-+'

  /**
   * What swearing earns unless the options say otherwise
   */
  public static readonly defaults: EscalationOptions = {
    warnings: 3,
    banAfter: 1,
  }

  /**
   * What a listed word earns, or null
   */
  public readonly escalation: Escalation | null

  /**
   * Whether user and room names are checked too
   */
  public readonly names: boolean

  /**
   * Cover the word or drop the whole line
   */
  private readonly mode: FilterMode

  /**
   * Words to look for, lowercase
   */
  private readonly words: readonly string[]

  /**
   * Character that covers each hidden letter
   */
  private readonly mask: string

  /**
   * Finds any listed word through ignored characters, or null
   */
  private readonly anywhere: RegExp | null

  /**
   * Finds each listed word through ignored characters
   */
  private readonly patterns: readonly RegExp[]

  /**
   * @param options which words and what to do about them
   */
  public constructor(options: FilterOptions) {
    this.escalation =
      options.punish === false
        ? null
        : new Escalation(options, 'Swearing', WordFilter.defaults)
    this.names = options.names ?? true
    this.mode = options.mode ?? 'mask'
    this.words = options.words
      .map<string>((word: string): string => this.lowered(word))
      .filter((word: string): boolean => word.length > 0)
    this.mask = options.mask ?? '*'

    const strip = options.strip ?? WordFilter.strip
    const gap = `[${RegExp.escape(strip)}]*`
    const sources =
      strip.length === 0
        ? []
        : this.words.map<string>((word: string): string =>
            word.split('').map<string>(RegExp.escape).join(gap),
          )
    this.patterns = sources.map<RegExp>(
      (source: string): RegExp => new RegExp(source, 'g'),
    )
    this.anywhere = sources.length === 0 ? null : new RegExp(sources.join('|'))
  }

  /**
   * Whether a text has a listed word in it
   * @param text a chat line or a name
   */
  public has(text: string): boolean {
    const lower = this.lowered(text)
    if (this.anywhere !== null) return this.anywhere.test(lower)

    return this.words.some((word: string): boolean => lower.includes(word))
  }

  /**
   * The line as others should see it, or null
   * @param text one chat line
   */
  public clean(text: string): string | null {
    const lower = this.lowered(text)
    if (this.anywhere !== null) return this.covered(text, lower, this.anywhere)

    let letters: string[] | null = null
    for (const word of this.words) {
      let at = lower.indexOf(word)
      while (at !== -1) {
        if (this.mode === 'remove') return null

        letters ??= text.split('')
        letters.fill(this.mask, at, at + word.length)
        at = lower.indexOf(word, at + word.length)
      }
    }

    return letters === null ? text : letters.join('')
  }

  /**
   * The line with listed words hidden through ignored characters, or null
   * @param text one chat line
   * @param lower the same line in lowercase
   * @param anywhere finds any listed word
   */
  private covered(
    text: string,
    lower: string,
    anywhere: RegExp,
  ): string | null {
    const first = anywhere.exec(lower)
    if (first === null) return text
    if (this.mode === 'remove') return null

    const spans: number[] = []
    for (const pattern of this.patterns) {
      pattern.lastIndex = first.index

      let match = pattern.exec(lower)
      while (match !== null) {
        spans.push(match.index, pattern.lastIndex)
        match = pattern.exec(lower)
      }
    }

    return this.hidden(text, spans)
  }

  /**
   * The line with some stretches covered
   * @param text one chat line
   * @param spans where each stretch starts and ends, in turn
   */
  private hidden(text: string, spans: readonly number[]): string {
    const [start, end] = spans
    if (spans.length === 2 && start !== undefined && end !== undefined) {
      return (
        text.slice(0, start) + this.mask.repeat(end - start) + text.slice(end)
      )
    }

    const letters = text.split('')
    for (let at = 0; at < spans.length; at += 2) {
      letters.fill(this.mask, spans[at], spans[at + 1])
    }

    return letters.join('')
  }

  /**
   * Lowercase text of the same length
   * @param text anything
   */
  private lowered(text: string): string {
    const lower = text.toLowerCase()
    if (lower.length === text.length) return lower

    let result = ''
    for (let index = 0; index < text.length; index++) {
      const letter = text.charAt(index)
      const small = letter.toLowerCase()
      result += small.length === 1 ? small : letter
    }

    return result
  }
}
