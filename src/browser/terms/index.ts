import type { SchemaType } from '../../schema/index.ts'

/**
 * Byte order for multi-byte numbers
 */
export type BrowserEndian = 'big' | 'little'

/**
 * Wire format spoken by a browser protocol
 */
export type BrowserFormat = 'json' | 'binary' | 'msgpack'

/**
 * Endpoint sending a registered packet
 */
export type BrowserRole = 'server' | 'client'

/**
 * Stream delimiter used inside JSON RPC envelopes
 */
export type BrowserDelimiter = 'line' | 'null'

/**
 * Handshake versions and optional features offered by the browser client
 */
export type BrowserHandshakeOptions = {
  /**
   * Protocol versions supported by the client
   */
  readonly versions: readonly number[]

  /**
   * Optional feature flags offered to the server
   */
  readonly features?: readonly string[]
}

/**
 * Optional RPC settings stored on a browser protocol
 */
export type BrowserRpcOptions = {
  /**
   * Default timeout in milliseconds for unanswered requests
   */
  readonly timeout?: number

  /**
   * Maximum concurrent in-flight requests
   */
  readonly maxPending?: number

  /**
   * Largest inner request body allowed in bytes
   */
  readonly maxBody?: number
}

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
}

/**
 * Checks optional browser RPC settings
 * @class
 */
export class BrowserRpcTerms {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Throws on out-of-range RPC options
   * @param options caller RPC settings
   */
  public static check(options: BrowserRpcOptions): void {
    const reason = BrowserRpcTerms.refusal(options)
    if (reason !== null) throw new Error(reason)
  }

  /**
   * Why RPC options cannot be used, or null
   * @param options caller RPC settings
   */
  private static refusal(options: BrowserRpcOptions): string | null {
    if (
      options.timeout !== undefined &&
      (!Number.isFinite(options.timeout) || options.timeout <= 0)
    ) {
      return 'RPC timeout is invalid'
    }

    if (
      options.maxPending !== undefined &&
      (!Number.isSafeInteger(options.maxPending) || options.maxPending < 1)
    ) {
      return 'RPC max pending is invalid'
    }

    if (
      options.maxBody !== undefined &&
      (!Number.isSafeInteger(options.maxBody) || options.maxBody < 1)
    ) {
      return 'RPC body limit is invalid'
    }

    return null
  }
}
