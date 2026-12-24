import { DecoderError } from '@netifyjs/netify/errors'

/**
 * Thrown for a packet that breaks the rules of its lane
 * @class
 */
export class LaneError extends DecoderError {
  /**
   * @param message what's wrong with it
   */
  public constructor(message: string) {
    super(message)

    this.name = 'LaneError'
  }
}
