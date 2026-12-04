import type { PhotonPeer } from '../peer/index.ts'
import type { WireMessage } from '../wire/index.ts'

/**
 * Turns what a transport carries into messages and back
 */
export type MessageFormat = {
  /**
   * The message a transport delivered, or null
   * @param unit a frame, JSON text, or anything else
   * @param peer the connection it came in on
   */
  decode(unit: unknown, peer: PhotonPeer): WireMessage | null

  /**
   * What the transport sends for a message, or null
   * @param message what to send
   * @param peer the connection it leaves on
   */
  encode(message: WireMessage, peer: PhotonPeer): unknown
}
