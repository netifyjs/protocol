import { Arrive, Move } from '../../shards/handoff/packets/index.ts'
import {
  Hello,
  Refused,
  Welcome,
} from '../../session/handshake/packets/index.ts'
import { RpcReply, RpcRequest } from '../../session/rpc/packets/index.ts'

/**
 * Packets the protocol keeps for itself
 * @class
 */
export class ReservedPackets {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Whether a packet belongs to the protocol
   * @param packet anything decoded from a call
   */
  public static has(packet: object): boolean {
    return (
      packet instanceof RpcRequest ||
      packet instanceof RpcReply ||
      packet instanceof Hello ||
      packet instanceof Welcome ||
      packet instanceof Refused ||
      packet instanceof Move ||
      packet instanceof Arrive
    )
  }
}
