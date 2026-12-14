import type { ByteBuf } from '@netifyjs/netify'

import type { Protocol } from '../../../protocol/index.ts'

/**
 * A protocol that pulls whole packets off a stream
 */
export type FrameReader = Protocol & {
  /**
   * The next whole packet in the buffer, or null
   * @param input bytes so far
   */
  decode(input: ByteBuf): object | null

  /**
   * Total byte size of the next frame across prefix and incoming, or -1
   * @param prefix leftover bytes from earlier reads
   * @param incoming newly arrived bytes
   */
  frameLength?(prefix: ByteBuf, incoming: ByteBuf): number
}
