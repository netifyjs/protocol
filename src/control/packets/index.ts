import type { Role } from '../../protocol/role/index.ts'
import type { SchemaType } from '../../schema/index.ts'
import { Ack } from '../ack/index.ts'
import { Arrive } from '../arrive/index.ts'
import { Hello } from '../hello/index.ts'
import { Kept } from '../kept/index.ts'
import { Leave } from '../leave/index.ts'
import { Move } from '../move/index.ts'
import { Refused } from '../refused/index.ts'
import { RpcReply } from '../reply/index.ts'
import { RpcRequest } from '../request/index.ts'
import { Resume } from '../resume/index.ts'
import { Resumed } from '../resumed/index.ts'
import { Seen } from '../seen/index.ts'
import { State } from '../state/index.ts'
import { Welcome } from '../welcome/index.ts'

/**
 * Where a built-in packet sits on the wire
 */
export type ControlPacket = {
  /**
   * Its name in the text formats and MessagePack
   */
  readonly name: string

  /**
   * How far below the highest opcode it sits in binary
   */
  readonly below: number

  /**
   * The packet class
   */
  readonly type: SchemaType<object>

  /**
   * The end that sends it, or null for both
   */
  readonly sender: Role | null
}

/**
 * Every packet the library sends for itself
 * @class
 */
export class ControlPackets {
  /**
   * Packets that agree on a version
   */
  public static readonly handshake: readonly ControlPacket[] = [
    { name: '_hello', below: 2, type: Hello, sender: 'client' },
    { name: '_welcome', below: 1, type: Welcome, sender: 'server' },
    { name: '_refused', below: 0, type: Refused, sender: 'server' },
  ]

  /**
   * Packets that move a player between shards
   */
  public static readonly moves: readonly ControlPacket[] = [
    { name: '_move', below: 4, type: Move, sender: 'server' },
    { name: '_arrive', below: 3, type: Arrive, sender: 'client' },
  ]

  /**
   * Packets that carry RPC calls
   */
  public static readonly rpc: readonly ControlPacket[] = [
    { name: '_req', below: 6, type: RpcRequest, sender: null },
    { name: '_res', below: 5, type: RpcReply, sender: null },
  ]

  /**
   * Packets that bring a dropped session back
   */
  public static readonly resumes: readonly ControlPacket[] = [
    { name: '_ack', below: 7, type: Ack, sender: null },
    { name: '_kept', below: 8, type: Kept, sender: null },
    { name: '_resumed', below: 9, type: Resumed, sender: 'server' },
    { name: '_resume', below: 10, type: Resume, sender: 'client' },
    { name: '_leave', below: 11, type: Leave, sender: 'client' },
  ]

  /**
   * Packets that keep entities the same on both ends
   */
  public static readonly syncs: readonly ControlPacket[] = [
    { name: '_state', below: 12, type: State, sender: 'server' },
    { name: '_seen', below: 13, type: Seen, sender: 'client' },
  ]

  /**
   * Classes a session's log leaves alone
   */
  private static readonly local: ReadonlySet<unknown> = new Set<unknown>([
    Hello,
    Welcome,
    Refused,
    Move,
    Ack,
    Kept,
    Resumed,
    Resume,
    Leave,
  ])

  /**
   * Classes of every built-in packet
   */
  private static readonly types: ReadonlySet<unknown> = new Set<unknown>(
    [
      ...ControlPackets.handshake,
      ...ControlPackets.moves,
      ...ControlPackets.rpc,
      ...ControlPackets.resumes,
      ...ControlPackets.syncs,
    ].map((packet: ControlPacket): unknown => packet.type),
  )

  /**
   * Prevents instantiation
   */
  private constructor() {
    return
  }

  /**
   * Whether a packet is one of these
   * @param packet anything decoded
   */
  public static has(packet: object): boolean {
    return ControlPackets.types.has(packet.constructor)
  }

  /**
   * Whether a packet belongs to the connection rather than the session
   * @param packet packet to look at
   */
  public static isLocal(packet: object): boolean {
    return ControlPackets.local.has(packet.constructor)
  }
}
