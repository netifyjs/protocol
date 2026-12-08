import type { LogFields, Logger } from '@netifyjs/netify'

/**
 * A logger that keeps what it's told
 * @class
 */
export class Notes implements Logger {
  /**
   * Every warning and debug line with the message of its error
   */
  public readonly warnings: string[]

  /**
   * Starts with nothing heard
   */
  public constructor() {
    this.warnings = []
  }

  /**
   * Keeps one debug line the same way
   * @param fields context with the error
   * @param message what happened
   */
  public debug(fields: LogFields, message: string): void {
    this.warn(fields, message)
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
