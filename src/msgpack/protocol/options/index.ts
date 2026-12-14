import type { Endian } from '@netifyjs/netify'

import type { InvalidOptions } from '../../../invalid/index.ts'
import type { Role } from '../../../protocol/index.ts'
import type { UnknownFields } from '../../../tree/index.ts'

/**
 * How a MessagePack protocol frames and tags its packets
 */
export type MessagePackOptions = {
  /**
   * Bytes in the length at the front of each packet on a stream, 4 by default
   */
  readonly length?: 1 | 2 | 4

  /**
   * Most bytes a packet takes, 64 KiB by default
   */
  readonly maxFrameLength?: number

  /**
   * Byte order of the length, big by default
   */
  readonly endian?: Endian

  /**
   * Key naming each packet's type, type by default
   */
  readonly key?: string

  /**
   * Which end this is, the server by default
   */
  readonly role?: Role

  /**
   * Policy for undeclared fields during decode, reject by default
   */
  readonly unknownFields?: UnknownFields

  /**
   * Policy for invalid framed inbound packets
   */
  readonly invalid?: InvalidOptions
}
