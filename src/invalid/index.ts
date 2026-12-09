/**
 * Action taken for a framed inbound packet that fails decoding
 */
export type InvalidAction = 'close' | 'drop' | 'emit'

/**
 * Policy for handling invalid framed inbound packets
 */
export type InvalidOptions = {
  /**
   * How to respond to an invalid packet, close by default
   */
  readonly action?: InvalidAction

  /**
   * Maximum invalid packets per session before disconnecting, 0 for unlimited
   */
  readonly maxPerSession?: number
}

/**
 * Validated inbound invalid-packet policy
 * @class
 */
export class InvalidPolicy {
  /**
   * Default policy that closes on the first invalid packet
   */
  public static readonly default: InvalidPolicy = new InvalidPolicy('close', 0)

  /**
   * Action taken for an invalid packet
   */
  public readonly action: InvalidAction

  /**
   * Maximum invalid packets per session before closing, 0 for unlimited
   */
  public readonly maxPerSession: number

  /**
   * @param action action taken for an invalid packet
   * @param maxPerSession strike limit per session, 0 for unlimited
   */
  private constructor(action: InvalidAction, maxPerSession: number) {
    this.action = action
    this.maxPerSession = maxPerSession
  }

  /**
   * Builds a validated policy from caller options
   * @param options invalid packet handling settings
   */
  public static of(options?: InvalidOptions): InvalidPolicy {
    if (options === undefined) return InvalidPolicy.default

    const reason = InvalidPolicy.refusal(options)
    if (reason !== null) throw new Error(reason)

    const action = options.action ?? 'close'
    const maxPerSession = options.maxPerSession ?? 0
    if (action === 'close' && maxPerSession === 0) return InvalidPolicy.default

    return new InvalidPolicy(action, maxPerSession)
  }

  /**
   * Validates partial packet-level invalid options without filling defaults
   * @param options packet override settings
   */
  public static validate(options: InvalidOptions): InvalidOptions {
    const reason = InvalidPolicy.refusal(options)
    if (reason !== null) throw new Error(reason)

    return options
  }

  /**
   * Merges a packet-level override onto a protocol's base policy
   * @param override packet-level settings
   */
  public merge(override: InvalidOptions): InvalidPolicy {
    const action = override.action ?? this.action
    const maxPerSession = override.maxPerSession ?? this.maxPerSession
    if (action === this.action && maxPerSession === this.maxPerSession) {
      return this
    }

    return new InvalidPolicy(action, maxPerSession)
  }

  /**
   * Why invalid packet options cannot be used, or null
   * @param options settings to validate
   */
  private static refusal(options: InvalidOptions): string | null {
    if (
      options.action !== undefined &&
      !['close', 'drop', 'emit'].includes(options.action)
    ) {
      return 'Invalid action is unsupported'
    }

    if (
      options.maxPerSession !== undefined &&
      (!Number.isInteger(options.maxPerSession) || options.maxPerSession < 0)
    ) {
      return 'Invalid packet limit is invalid'
    }

    return null
  }
}
