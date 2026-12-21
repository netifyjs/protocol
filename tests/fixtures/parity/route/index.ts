/**
 * One way of turning a packet into bytes and back
 */
export type ParityRoute = {
  /**
   * What to call it in a failure
   */
  readonly name: string

  /**
   * Packet to bytes
   * @param packet anything of the type under test
   */
  readonly encode: (packet: object) => Uint8Array

  /**
   * Bytes to packet
   * @param bytes output of any route in the same encoding
   */
  readonly decode: (bytes: Uint8Array) => unknown
}
