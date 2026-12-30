import {
  ConsoleLogger,
  Runtime,
  SendQueueFullError,
  type Logger,
  type RuntimeBytes,
} from '@netifyjs/netify'

import { PacketCodec } from '../../../protocol/codec/index.ts'
import type { Session } from '../../client/index.ts'
import type { Protocol } from '../../../protocol/index.ts'
import { ReliableCodec } from '../../../protocol/reliable/index.ts'
import { ByteCopy } from '../../../format/bytes/copy/index.ts'

/**
 * Packs, decodes and delivers length-prefixed cross-shard direct packet frames
 * @class
 */
export class RegistryFrame {
  /**
   * Turns user ids into UTF-8 bytes for cross-shard frames
   */
  private static readonly encoder: TextEncoder = new TextEncoder()

  /**
   * Cached runtime byte helpers
   */
  private static readonly runtimeBytes: RuntimeBytes = Runtime.current.bytes

  /**
   * Shared scratch buffer for small cross-shard frames copied synchronously by ShardLink
   */
  private static readonly frameScratch: Uint8Array = new Uint8Array(4096)

  /**
   * Maximum cached encoded user id headers
   */
  private static readonly headerCacheLimit: number = 512

  /**
   * Maximum user id length in UTF-16 code units, 0 for unlimited
   */
  private readonly maxIdLength: number

  /**
   * Hears about sessions closed on full send queues
   */
  private readonly logger: Logger

  /**
   * Last outbound user id packed into a cross-shard frame
   */
  private lastPackId: string

  /**
   * Cached 4-byte length prefix plus UTF-8 bytes for lastPackId, or null
   */
  private lastPackHeader: Uint8Array | null

  /**
   * Cached 4-byte length prefix plus UTF-8 user id headers keyed by id
   */
  private readonly idHeaders: Map<string, Uint8Array>

  /**
   * Last inbound user id decoded from a remote frame
   */
  private lastRemoteId: string

  /**
   * Raw UTF-8 user id bytes for lastRemoteId, or null
   */
  private lastRemoteBytes: Uint8Array | null

  /**
   * @param maxIdLength maximum user id length, 0 for unlimited
   * @param logger hears about sessions closed on full send queues
   */
  public constructor(
    maxIdLength: number,
    logger: Logger = new ConsoleLogger(),
  ) {
    this.maxIdLength = maxIdLength
    this.logger = logger
    this.lastPackId = ''
    this.lastPackHeader = null
    this.idHeaders = new Map<string, Uint8Array>()
    this.lastRemoteId = ''
    this.lastRemoteBytes = null
  }

  /**
   * Delivers pre-encoded wire bytes onto a stream, WebSocket or reliable UDP session
   * @param session target live session
   * @param bytes pre-encoded wire bytes
   * @param protocol fallback protocol for reliable lane lookup, or null
   * @param id registered user identifier
   */
  public deliverBytes<U>(
    session: Session<U>,
    bytes: Uint8Array,
    protocol: Protocol | null,
    id: string,
  ): void {
    if (!session.active) return

    if (session.internals.carrier !== null) {
      this.carry<U>(session, bytes, id)
      return
    }

    const peer = session.peer
    if (peer !== null) {
      const reliable = ReliableCodec.on(session.channel)
      if (reliable === null) return

      let lane = reliable.defaultLane
      const activeProtocol = protocol ?? session.protocol
      if (reliable.hasLanes && activeProtocol !== null) {
        const type = activeProtocol.packetType(bytes)
        if (type !== null) lane = reliable.laneForType(type)
      }

      try {
        peer.send(lane, bytes)
      } catch (error) {
        if (!(error instanceof SendQueueFullError)) throw error

        this.logger.warn({ err: error, lane, id }, 'Session send queue is full')
        void session.close()
      }

      return
    }

    const codec = PacketCodec.on(session.channel)
    if (codec?.framed() === true) {
      if (session.internals.directOutbound === codec) {
        const raw = codec.rawFrame(bytes)
        if (raw !== null) {
          session.channel.queueOutbound(raw)
          session.channel.flushDirect()
          return
        }
      }

      session.channel.writeAndFlush(codec.frame(bytes))
      return
    }

    if (codec !== null && session.internals.directOutbound === codec) {
      session.channel.send(bytes)
      return
    }

    session.channel.writeAndFlush(bytes)
  }

  /**
   * Hands bytes to a session that can outlive its connection
   * @param session who they're for
   * @param bytes encoded packet
   * @param id who that is in the registry
   */
  private carry<U>(session: Session<U>, bytes: Uint8Array, id: string): void {
    try {
      session.internals.sendEncoded(null, bytes)
    } catch (error) {
      if (!(error instanceof SendQueueFullError)) throw error

      this.logger.warn({ err: error, id }, 'Session send queue is full')
      void session.close()
    }
  }

  /**
   * Packs a user id and encoded packet into one cross-shard bytes frame
   * @param id target user identifier
   * @param bytes pre-encoded packet bytes
   */
  public pack(id: string, bytes: Uint8Array): Uint8Array {
    const header = this.headerFor(id)
    const total = header.length + bytes.length
    if (total <= RegistryFrame.frameScratch.length) {
      const scratch = RegistryFrame.frameScratch
      scratch.set(header, 0)
      scratch.set(bytes, header.length)
      return scratch.subarray(0, total)
    }

    const frame = new Uint8Array(total)
    frame.set(header, 0)
    frame.set(bytes, header.length)
    return frame
  }

  /**
   * Reads and validates the UTF-8 user id length prefix, or 0 if invalid
   * @param payload incoming cross-shard frame
   */
  public readIdLength(payload: Uint8Array): number {
    if (payload.length < 5) return 0

    const idLength =
      (((payload[0] ?? 0) << 24) |
        ((payload[1] ?? 0) << 16) |
        ((payload[2] ?? 0) << 8) |
        (payload[3] ?? 0)) >>>
      0
    const bodyStart = 4 + idLength
    if (
      idLength === 0 ||
      (this.maxIdLength > 0 && idLength > 3 * this.maxIdLength) ||
      bodyStart >= payload.length
    ) {
      return 0
    }

    return idLength
  }

  /**
   * Decodes a user id from a cross-shard frame, reusing the last match
   * @param payload incoming cross-shard frame
   * @param idLength byte length of the UTF-8 user id
   */
  public decodeId(payload: Uint8Array, idLength: number): string {
    const cached = this.lastRemoteBytes
    if (cached !== null && cached.length === idLength) {
      let same = true
      for (let index = 0; index < idLength; index++) {
        if (payload[4 + index] !== cached[index]) {
          same = false
          break
        }
      }

      if (same) return this.lastRemoteId
    }

    return RegistryFrame.runtimeBytes.utf8Slice(payload, 4, 4 + idLength)
  }

  /**
   * Caches the last matched remote user id bytes for fast repeat comparison
   * @param id matched user identifier
   * @param payload incoming cross-shard frame
   * @param bodyStart byte offset after the user id
   */
  public cacheRemote(id: string, payload: Uint8Array, bodyStart: number): void {
    if (id === this.lastRemoteId && this.lastRemoteBytes !== null) return

    this.lastRemoteId = id
    this.lastRemoteBytes = ByteCopy.of(payload, 4, bodyStart)
  }

  /**
   * Clears cached outbound headers and inbound user id bytes
   */
  public clear(): void {
    this.idHeaders.clear()
    this.lastPackId = ''
    this.lastPackHeader = null
    this.lastRemoteId = ''
    this.lastRemoteBytes = null
  }

  /**
   * Returns a cached 4-byte length prefix plus UTF-8 user id header
   * @param id target user identifier
   */
  private headerFor(id: string): Uint8Array {
    if (id === this.lastPackId && this.lastPackHeader !== null) {
      return this.lastPackHeader
    }

    let header = this.idHeaders.get(id)
    if (header === undefined) {
      const encoded = RegistryFrame.encoder.encode(id)
      header = new Uint8Array(4 + encoded.length)
      header[0] = encoded.length >>> 24
      header[1] = (encoded.length >>> 16) & 0xff
      header[2] = (encoded.length >>> 8) & 0xff
      header[3] = encoded.length & 0xff
      header.set(encoded, 4)
      if (this.idHeaders.size >= RegistryFrame.headerCacheLimit) {
        this.idHeaders.clear()
      }

      this.idHeaders.set(id, header)
    }

    this.lastPackId = id
    this.lastPackHeader = header
    return header
  }
}
