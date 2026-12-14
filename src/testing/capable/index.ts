import type { PacketCodec } from '../../codec/index.ts'
import type { Protocol } from '../../protocol/index.ts'

/**
 * Protocol capable of creating a WebSocket frame codec
 */
export type WebSocketCapable = Protocol & {
  /**
   * Builds a WebSocket frame codec for one connection
   */
  readonly websocket?: () => PacketCodec
}
