import type { Session } from '../../session/client/session/index.ts'

/**
 * Sees every packet a protocol sends
 */
export type PacketWatcher = {
  /**
   * Takes note of a packet on its way out
   * @param packet what was sent, or null
   * @param bytes the packet already encoded, or null
   * @param count how many sessions got it
   * @param includes whether a session is among them
   */
  sent(
    packet: unknown,
    bytes: Uint8Array | null,
    count: number,
    includes: (session: Session) => boolean,
  ): void
}
