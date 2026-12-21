import type { PacketWriter } from '../../format/binary/writer/index.ts'

/**
 * Compiled unrolled diff encoder writing changed fields and returning their bitmask
 */
export type DeltaDiffer<P> = (
  previous: P,
  next: P,
  trustedPrevious: boolean,
  writer: PacketWriter,
) => number
