/**
 * What one codec class made of a group's packet
 */
export type Framing = {
  /**
   * Codec class it belongs to
   */
  readonly owner: unknown

  /**
   * Raw WebSocket payload, or null
   */
  raw: Uint8Array | string | null | undefined

  /**
   * Pipeline frame its members share
   */
  frame: unknown
}
