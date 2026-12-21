import type { InvalidOptions } from '../../../../protocol/invalid/index.ts'
import type { Role } from '../../../../protocol/role/index.ts'
import type { Delimiter } from '../delimiter/index.ts'

/**
 * How a text protocol cuts its stream
 */
export type TextFraming = {
  /**
   * What ends each packet
   */
  readonly delimiter?: Delimiter

  /**
   * Most bytes a packet takes before its delimiter, 64 KiB by default
   */
  readonly maxFrameLength?: number

  /**
   * Which end this is, the server by default
   */
  readonly role?: Role

  /**
   * Policy for invalid framed inbound packets
   */
  readonly invalid?: InvalidOptions
}
