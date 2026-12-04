import type { BanModeId } from '../ban/record/index.ts'
import { BanMode } from '../packet/moderation/ban/request/index.ts'

/**
 * How bad words are dealt with
 */
export type WordsFilterConfig = {
  /**
   * Words or patterns to look for
   */
  readonly words: readonly (string | RegExp)[]

  /**
   * Whether the list names the only words allowed, false by default
   */
  readonly whitelist?: boolean

  /**
   * Character that covers a bad word, null to drop the whole message
   */
  readonly mask?: string | null

  /**
   * Whether user and room names are checked too, true by default
   */
  readonly names?: boolean

  /**
   * Whether offenders are warned, kicked and banned, true by default
   */
  readonly useWarnings?: boolean

  /**
   * Bad words one message may hold before it's dropped, 0 for any number
   */
  readonly maxBadWordsPerMessage?: number

  /**
   * How far back kicks count in minutes, for good by default
   */
  readonly kicksBeforeBanMinutes?: number

  /**
   * Whether the ban is on the name or the address, the name by default
   */
  readonly banMode?: BanModeId

  /**
   * Warnings a user gets before a kick, 3 by default
   */
  readonly warningsBeforeKick?: number

  /**
   * Kicks a user gets before a ban, 2 by default
   */
  readonly kicksBeforeBan?: number

  /**
   * How long a ban lasts in minutes, 1440 by default
   */
  readonly banMinutes?: number

  /**
   * Seconds between the notice and the kick or ban, 5 by default
   */
  readonly delaySeconds?: number

  /**
   * What a warned user is told
   */
  readonly warningMessage?: string

  /**
   * What a kicked user is told
   */
  readonly kickMessage?: string

  /**
   * What a banned user is told
   */
  readonly banMessage?: string
}

/**
 * What the filter made of a text
 */
export type FilterResult = {
  /**
   * The text to pass on, null to drop it
   */
  readonly text: string | null

  /**
   * Bad words that were found
   */
  readonly found: readonly string[]
}

/**
 * Finds and covers words a zone doesn't allow
 * @class
 */
export class WordsFilter {
  /**
   * Character that covers a bad word, or null
   */
  public readonly mask: string | null

  /**
   * Whether user and room names are checked too
   */
  public readonly names: boolean

  /**
   * Whether offenders are warned, kicked and banned
   */
  public readonly useWarnings: boolean

  /**
   * Bad words one message may hold before it's dropped, 0 for any number
   */
  public readonly maxBadWordsPerMessage: number

  /**
   * How far back kicks count in minutes, or null
   */
  public readonly kicksBeforeBanMinutes: number | null

  /**
   * Whether the ban is on the name or the address
   */
  public readonly banMode: BanModeId

  /**
   * Warnings a user gets before a kick
   */
  public readonly warningsBeforeKick: number

  /**
   * Kicks a user gets before a ban
   */
  public readonly kicksBeforeBan: number

  /**
   * How long a ban lasts in minutes
   */
  public readonly banMinutes: number

  /**
   * Seconds between the notice and the kick or ban
   */
  public readonly delaySeconds: number

  /**
   * What a warned user is told
   */
  public readonly warningMessage: string

  /**
   * What a kicked user is told
   */
  public readonly kickMessage: string

  /**
   * What a banned user is told
   */
  public readonly banMessage: string

  /**
   * Whether the list names the only words allowed
   */
  private readonly whitelist: boolean

  /**
   * One pattern per listed word
   */
  private readonly patterns: readonly RegExp[]

  /**
   * @param config how bad words are dealt with
   */
  public constructor(config: WordsFilterConfig) {
    this.mask = config.mask === undefined ? '*' : config.mask
    this.names = config.names ?? true
    this.useWarnings = config.useWarnings ?? true
    this.maxBadWordsPerMessage = config.maxBadWordsPerMessage ?? 0
    this.kicksBeforeBanMinutes = config.kicksBeforeBanMinutes ?? null
    this.banMode = config.banMode ?? BanMode.BY_NAME
    this.warningsBeforeKick = config.warningsBeforeKick ?? 3
    this.kicksBeforeBan = config.kicksBeforeBan ?? 2
    this.banMinutes = config.banMinutes ?? 1440
    this.delaySeconds = config.delaySeconds ?? 5
    this.warningMessage =
      config.warningMessage ?? 'Stop swearing or you will be banned'
    this.kickMessage =
      config.kickMessage ?? 'Swearing not allowed: you are being kicked'
    this.banMessage = config.banMessage ?? 'Too much swearing: you are banned'
    this.whitelist = config.whitelist ?? false
    this.patterns = config.words.map((word: string | RegExp): RegExp =>
      typeof word === 'string'
        ? new RegExp(
            `(?<![\\p{L}\\p{N}])${RegExp.escape(word)}(?![\\p{L}\\p{N}])`,
            'giu',
          )
        : new RegExp(
            word.source,
            word.flags.includes('g') ? word.flags : `${word.flags}g`,
          ),
    )
  }

  /**
   * Checks a text and covers what isn't allowed
   * @param text what a user wrote
   */
  public apply(text: string): FilterResult {
    return this.whitelist ? this.keep(text) : this.strike(text)
  }

  /**
   * Covers every listed word
   * @param text what a user wrote
   */
  private strike(text: string): FilterResult {
    const found: string[] = []
    let clean = text

    for (const pattern of this.patterns) {
      clean = clean.replace(pattern, (match: string): string => {
        found.push(match)

        return (this.mask ?? '').repeat(match.length)
      })
    }

    return {
      text: found.length > 0 && this.mask === null ? null : clean,
      found,
    }
  }

  /**
   * Covers every word that isn't listed
   * @param text what a user wrote
   */
  private keep(text: string): FilterResult {
    const found: string[] = []
    const clean = text.replace(/[\p{L}\p{N}]+/gu, (word: string): string => {
      const allowed = this.patterns.some((pattern: RegExp): boolean => {
        pattern.lastIndex = 0

        return pattern.test(word)
      })
      if (allowed) return word

      found.push(word)
      return (this.mask ?? '').repeat(word.length)
    })

    return {
      text: found.length > 0 && this.mask === null ? null : clean,
      found,
    }
  }
}
