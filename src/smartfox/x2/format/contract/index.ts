import type { PacketType } from '../../../../dispatch/route/index.ts'
import type { PacketFormat } from '../../../../format/index.ts'
import type { SfsObject } from '../../data/object/index.ts'

/**
 * Id of the controller a message is for
 */
export const Controller = {
  /**
   * Requests the server handles itself
   */
  SYSTEM: 0,
  /**
   * Requests for the game's own code
   */
  EXTENSION: 1,
} as const

/**
 * How one message turns into its parameter object and back
 */
export type X2Format<P = object> = PacketFormat<P, SfsObject, SfsObject> & {
  /**
   * Controller the message is for
   */
  readonly controller: number

  /**
   * Request, response or event id
   */
  readonly action: number

  /**
   * Packet class it reads and writes
   */
  readonly type: PacketType<P>
}
