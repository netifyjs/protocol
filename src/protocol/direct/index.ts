/**
 * Writes packets into bytes someone else made room in
 */
export type DirectWriter = {
  /**
   * Most bytes a packet takes written straight in, or -1
   * @param packet what's being sent
   */
  measure(packet: unknown): number

  /**
   * Writes a measured packet and says how many bytes it took, or -1
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  write(packet: unknown, target: Uint8Array, offset: number): number
}
