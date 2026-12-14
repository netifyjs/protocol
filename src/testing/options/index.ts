import type { PacketDispatcher } from '../../dispatch/dispatcher/index.ts'
import type { Protocol } from '../../protocol/index.ts'
import type { ProtocolTestTransport } from '../transport/index.ts'

/**
 * Configuration for opening an embedded protocol test harness
 */
export type ProtocolTestOptions<U = unknown> = {
  /**
   * Wire protocol under test
   */
  readonly protocol: Protocol

  /**
   * Dispatcher handling decoded packets
   */
  readonly dispatcher: PacketDispatcher<U>

  /**
   * Transport framing mode, stream by default
   */
  readonly transport?: ProtocolTestTransport
}
