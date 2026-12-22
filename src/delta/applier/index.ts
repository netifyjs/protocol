/**
 * Compiled sparse patch decoder reading straight off wire bytes
 */
export type DeltaApplier<P> = (
  base: P,
  mask: number,
  bytes: Uint8Array,
  start: number,
  end: number,
) => P
