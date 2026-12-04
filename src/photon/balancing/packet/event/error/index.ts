import { PacketAdapter } from '../../adapter/index.ts'

/**
 * A warning from the server in words
 * @class
 */
export class ErrorInfoEvent extends PacketAdapter {
  /**
   * The warning in words
   */
  public readonly info: string

  /**
   * @param info the warning in words
   */
  private constructor(info: string) {
    super()

    this.info = info
  }

  /**
   * An event with one warning
   * @param info the warning in words
   */
  public static of(info: string): ErrorInfoEvent {
    return new ErrorInfoEvent(info)
  }
}
