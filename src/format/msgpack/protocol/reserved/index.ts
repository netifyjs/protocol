import { Arrive, Move } from '../../../../shards/handoff/packets/index.ts'
import {
  Hello,
  Refused,
  Welcome,
} from '../../../../session/handshake/packets/index.ts'
import type { Role } from '../../../../protocol/index.ts'
import { RpcReply, RpcRequest } from '../../../../session/rpc/packets/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'

/**
 * Callback registering one packet on a MessagePack protocol
 */
type PacketAdder = <P extends object>(
  name: string,
  type: SchemaType<P>,
  sender?: Role | null,
) => unknown

/**
 * Registers reserved handshake, handoff and RPC packets under internal names
 * @class
 */
export class MessagePackReserved {
  /**
   * Adds the handshake packets under names of their own
   * @param add registration callback
   */
  public static handshake(add: PacketAdder): void {
    add<Hello>('_hello', Hello, 'client')
    add<Welcome>('_welcome', Welcome, 'server')
    add<Refused>('_refused', Refused, 'server')
  }

  /**
   * Adds the move and arrive packets under names of their own
   * @param add registration callback
   */
  public static moves(add: PacketAdder): void {
    add<Move>('_move', Move, 'server')
    add<Arrive>('_arrive', Arrive, 'client')
  }

  /**
   * Adds the RPC envelope packets under names of their own
   * @param add registration callback
   */
  public static rpc(add: PacketAdder): void {
    add<RpcRequest>('_req', RpcRequest)
    add<RpcReply>('_res', RpcReply)
  }
}
