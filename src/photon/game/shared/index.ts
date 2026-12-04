import type { Channel } from '@netifyjs/netify'

import { PacketAdapter } from '../../balancing/packet/adapter/index.ts'
import { ServerRole } from '../../balancing/role/index.ts'
import { Carriage } from '../../cluster/carriage/index.ts'
import { PacketPress } from '../../cluster/press/index.ts'
import { ConnectionProtocol } from '../../crypto/protocol/index.ts'
import { PhotonPeer } from '../../message/peer/index.ts'
import { Subprotocol } from '../../websocket/subprotocol/index.ts'

/**
 * Encodes a room event once for every client that reads the same bytes
 * @class
 */
export class SharedFrames {
  /**
   * Turns room events into messages
   */
  private readonly press: PacketPress

  /**
   * Starts with its own encoder
   */
  public constructor() {
    this.press = new PacketPress(ServerRole.GAME)
  }

  /**
   * Whether a connection reads a shared frame as it is
   * @param channel the connection
   */
  public static reads(channel: Channel): boolean {
    const photon = PhotonPeer.of(channel)

    return (
      photon?.transport === ConnectionProtocol.TCP &&
      photon.init?.protocol === Subprotocol.GP_BINARY_V18
    )
  }

  /**
   * A room event as one TCP frame, or null
   * @param packet what's being broadcast
   */
  public frame(packet: unknown): Uint8Array | null {
    if (!(packet instanceof PacketAdapter) || packet.travel.encrypted) {
      return null
    }

    const envelope = this.press.envelope(packet)

    return envelope === null ? null : Carriage.pack(envelope)
  }
}
