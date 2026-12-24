import type { Session } from '../session/index.ts'

/**
 * Sends packets for sessions that share one datagram channel
 */
export type SessionLink = {
  /**
   * Sends a packet to one session
   * @param session who it's for
   * @param packet what's sent
   * @param bytes the packet already encoded, or null
   */
  deliver(session: Session, packet: unknown, bytes: Uint8Array | null): void
}
