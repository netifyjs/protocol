/**
 * Packets at the front of a batch that fit in one piece
 */
export type DirectBatch = {
  /**
   * How many there are
   */
  readonly count: number

  /**
   * Most bytes they take
   */
  readonly room: number
}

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

  /**
   * Finds the packets at the front that can go in one piece
   * @param packets what's being sent
   */
  measureMany?(packets: readonly object[]): DirectBatch

  /**
   * Writes measured packets one after another, or -1
   * @param packets what's being sent
   * @param count how many to write
   * @param target where they go
   * @param offset where the first one starts
   */
  writeMany?(
    packets: readonly object[],
    count: number,
    target: Uint8Array,
    offset: number,
  ): number
}
