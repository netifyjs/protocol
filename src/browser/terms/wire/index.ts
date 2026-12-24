import type { ResumeLimits } from '../../../session/resume/limits/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import type { EntityKinds } from '../../../sync/kinds/index.ts'
import type { BrowserHandshakeOptions } from '../handshake/index.ts'
import type { BrowserRole } from '../role/index.ts'
import type { BrowserRpcOptions } from '../rpc/index.ts'

/**
 * Wire format spoken by a browser protocol
 */
export type BrowserFormat = 'json' | 'binary' | 'msgpack'

/**
 * Wire protocol contract used by ProtocolClient
 */
export type BrowserWire = {
  /**
   * Wire format identifier
   */
  readonly format: BrowserFormat

  /**
   * Whether WebSocket messages are binary frames
   */
  readonly binary: boolean

  /**
   * Handshake terms configured on the protocol, or null
   */
  readonly handshakeOptions?: BrowserHandshakeOptions | null

  /**
   * RPC terms configured on the protocol, or null
   */
  readonly rpcOptions?: BrowserRpcOptions | null

  /**
   * Encodes an outbound packet for a WebSocket message
   * @param packet outbound packet instance
   */
  encode(packet: object): string | Uint8Array

  /**
   * Decodes an inbound WebSocket message into a packet
   * @param data inbound text or binary frame payload
   */
  decode(data: string | Uint8Array): object

  /**
   * Encodes an inner packet for an RPC envelope body
   * @param packet outbound request packet
   */
  encodeInner?(packet: object): Uint8Array

  /**
   * Decodes an inner packet from an RPC reply body
   * @param bytes raw inner envelope bytes
   */
  decodeInner?(bytes: Uint8Array): object

  /**
   * Registers a packet schema under its wire identifier
   * @param id wire name or opcode
   * @param type packet class
   * @param sender endpoint that sends it, or null for both
   */
  add<P extends object>(
    id: never,
    type: SchemaType<P>,
    sender?: BrowserRole | null,
  ): BrowserWire

  /**
   * Registers reserved handshake packets
   * @param options optional handshake terms
   */
  enableHandshake(options?: BrowserHandshakeOptions): BrowserWire

  /**
   * Registers reserved RPC envelope packets
   * @param options optional RPC settings
   */
  enableRpc(options?: BrowserRpcOptions): BrowserWire

  /**
   * Registers reserved shard handoff packets
   */
  enableHandoff(): BrowserWire

  /**
   * How much to keep for a dropped connection, or null
   */
  readonly resumeLimits?: ResumeLimits | null

  /**
   * Entity classes both ends know, or null
   */
  readonly entityKinds?: EntityKinds | null
}
