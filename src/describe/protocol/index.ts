import type { Role } from '../../protocol/index.ts'
import type { ProtocolFormat } from '../format/index.ts'
import type { PacketDescription } from '../packet/index.ts'

/**
 * Introspection summary of a configured protocol
 */
export type ProtocolDescription = {
  /**
   * Wire format name
   */
  readonly format: ProtocolFormat

  /**
   * Role this protocol speaks for
   */
  readonly role: Role

  /**
   * Maximum frame body size in bytes
   */
  readonly maxFrameLength: number

  /**
   * Whether version handshake is enabled
   */
  readonly handshake: boolean

  /**
   * Whether shard handoff is enabled
   */
  readonly sharded: boolean

  /**
   * Whether request and reply RPC is enabled
   */
  readonly rpc: boolean

  /**
   * Registered packets in registration order
   */
  readonly packets: readonly PacketDescription[]
}
