import type { PacketReader } from '../../binary/reader/index.ts'
import type { BinaryShape } from '../../binary/shape/index.ts'

/**
 * Compiled sparse patch decoder constructing a packet directly
 */
export type DeltaApplier<P> = (
  base: P,
  mask: number,
  shape: BinaryShape<P>,
  reader: PacketReader,
) => P
