import type { Role } from '../../protocol/index.ts'
import type { EntityDescription } from '../entity/index.ts'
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
   * Whether dropped sessions come back
   */
  readonly resumable: boolean

  /**
   * Entity classes both ends know
   */
  readonly entities: readonly EntityDescription[]

  /**
   * Registered packets in registration order
   */
  readonly packets: readonly PacketDescription[]
}
