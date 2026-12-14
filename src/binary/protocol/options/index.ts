import type { Endian } from '@netifyjs/netify'

import type { InvalidOptions } from '../../../invalid/index.ts'
import type { Role } from '../../../protocol/index.ts'
import type { BinaryCompressionOptions } from '../compression/index.ts'

/**
 * How a binary protocol lays out its frames
 */
export type BinaryOptions = {
  /**
   * Bytes in the length at the front of each frame
   */
  readonly length: 1 | 2 | 4

  /**
   * Bytes in the opcode after the length
   */
  readonly opcode: 1 | 2

  /**
   * Most bytes a frame holds after its length, 64 KiB by default
   */
  readonly maxFrameLength?: number

  /**
   * Most undecoded bytes held for a connection, 1 MiB or two frames by default
   */
  readonly maxCumulation?: number

  /**
   * Byte order of the length, the opcode and every number, big by default
   */
  readonly endian?: Endian

  /**
   * Which end this is, the server by default
   */
  readonly role?: Role

  /**
   * Optional threshold Zstd compression settings
   */
  readonly compression?: BinaryCompressionOptions

  /**
   * Policy for invalid framed inbound packets
   */
  readonly invalid?: InvalidOptions
}
