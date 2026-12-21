import type { BinaryUnit } from '../../../bytes/unit/index.ts'

/**
 * Compiled packet shape that can also size its packets
 */
export type SizedUnit<P> = BinaryUnit<P> & {
  /**
   * Most bytes a packet's fields can take
   * @param packet instance to size
   * @param stash collects what sizing works out
   */
  size(packet: object, stash: unknown[]): number
}
