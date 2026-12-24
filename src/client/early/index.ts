/**
 * Packet that overtook the handshake
 */
export type EarlyPacket = {
  /**
   * Lane it came in on
   */
  readonly lane: number

  /**
   * Decoded packet
   */
  readonly packet: object
}
