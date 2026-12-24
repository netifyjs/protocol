/**
 * A packet class, the thing handlers register under
 */
export type PacketType<P> = {
  /**
   * Shape of its instances
   */
  readonly prototype: P
}
