import type { LogFields, Logger } from '@netifyjs/netify'

/**
 * A logger that keeps what it's told
 * @class
 */
export class Notes implements Logger {
  /**
   * Every warning with the message of its error
   */
  public readonly warnings: string[]

  /**
   * Starts with nothing heard
   */
  public constructor() {
    this.warnings = []
  }

  /**
   * Ignores the noise
   */
  public debug(): void {
    return undefined
  }

  /**
   * Keeps one warning
   * @param fields context with the error
   * @param message what went wrong
   */
  public warn(fields: LogFields, message: string): void {
    const err = fields['err']

    this.warnings.push(
      `${message}: ${err instanceof Error ? err.message : 'unknown'}`,
    )
  }
}
