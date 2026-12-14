/**
 * One buffered outbound frame waiting for acknowledgement
 */
export type BufferedFrame = {
  /**
   * Monotonic sequence number starting at 1
   */
  readonly seq: number

  /**
   * Copied wire bytes for the frame
   */
  readonly bytes: Uint8Array
}
