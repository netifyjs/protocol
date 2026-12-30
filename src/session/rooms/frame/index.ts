import { Runtime, type RuntimeBytes } from '@netifyjs/netify'
import { ByteCopy } from '../../../format/bytes/copy/index.ts'

/**
 * Packs and decodes length-prefixed cross-shard room broadcast frames
 * @class
 */
export class RoomFrame {
  /**
   * Turns room names into UTF-8 bytes for cross-shard frames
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
   * Maximum cached encoded room headers
   */
  private static readonly headerCacheLimit: number = 512

  /**
   * Maximum room name length in UTF-16 code units, 0 for unlimited
   */
  private readonly maxNameLength: number

  /**
   * Last outbound room name packed into a cross-shard frame
   */
  private lastPackRoom: string

  /**
   * Cached 4-byte length prefix plus UTF-8 bytes for lastPackRoom, or null
   */
  private lastPackHeader: Uint8Array | null

  /**
   * Cached 4-byte length prefix plus UTF-8 room headers keyed by room name
   */
  private readonly roomHeaders: Map<string, Uint8Array>

  /**
   * Last inbound room name decoded from a remote frame
   */
  private lastRemoteRoom: string

  /**
   * Raw UTF-8 room bytes for lastRemoteRoom, or null
   */
  private lastRemoteBytes: Uint8Array | null

  /**
   * @param maxNameLength maximum room name length, 0 for unlimited
   */
  public constructor(maxNameLength: number) {
    this.maxNameLength = maxNameLength
    this.lastPackRoom = ''
    this.lastPackHeader = null
    this.roomHeaders = new Map<string, Uint8Array>()
    this.lastRemoteRoom = ''
    this.lastRemoteBytes = null
  }

  /**
   * Packs a room name and encoded packet into one cross-shard bytes frame
   * @param room target room name
   * @param bytes pre-encoded packet bytes
   */
  public pack(room: string, bytes: Uint8Array): Uint8Array {
    const header = this.headerFor(room)
    const total = header.length + bytes.length
    if (total <= RoomFrame.frameScratch.length) {
      const scratch = RoomFrame.frameScratch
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
   * Reads and validates the UTF-8 room name length prefix, or 0 if invalid
   * @param payload incoming cross-shard frame
   */
  public readNameLength(payload: Uint8Array): number {
    if (payload.length < 5) return 0

    const nameLength =
      (((payload[0] ?? 0) << 24) |
        ((payload[1] ?? 0) << 16) |
        ((payload[2] ?? 0) << 8) |
        (payload[3] ?? 0)) >>>
      0
    const bodyStart = 4 + nameLength
    if (
      nameLength === 0 ||
      (this.maxNameLength > 0 && nameLength > 3 * this.maxNameLength) ||
      bodyStart >= payload.length
    ) {
      return 0
    }

    return nameLength
  }

  /**
   * Decodes a room name from a cross-shard payload, reusing the last match
   * @param payload incoming cross-shard frame
   * @param nameLength byte length of the UTF-8 room name
   */
  public decodeName(payload: Uint8Array, nameLength: number): string {
    const cached = this.lastRemoteBytes
    if (cached !== null && cached.length === nameLength) {
      let same = true
      for (let index = 0; index < nameLength; index++) {
        if (payload[4 + index] !== cached[index]) {
          same = false
          break
        }
      }

      if (same) return this.lastRemoteRoom
    }

    return RoomFrame.runtimeBytes.utf8Slice(payload, 4, 4 + nameLength)
  }

  /**
   * Caches the last matched remote room bytes for fast repeat comparison
   * @param room matched room name
   * @param payload incoming cross-shard frame
   * @param bodyStart byte offset after the room name
   */
  public cacheRemote(
    room: string,
    payload: Uint8Array,
    bodyStart: number,
  ): void {
    if (room === this.lastRemoteRoom && this.lastRemoteBytes !== null) return

    this.lastRemoteRoom = room
    this.lastRemoteBytes = ByteCopy.of(payload, 4, bodyStart)
  }

  /**
   * Clears cached outbound room name headers
   */
  public clearOutbound(): void {
    this.roomHeaders.clear()
    this.lastPackRoom = ''
    this.lastPackHeader = null
  }

  /**
   * Clears cached inbound room name state
   */
  public clearInbound(): void {
    this.lastRemoteRoom = ''
    this.lastRemoteBytes = null
  }

  /**
   * Returns a cached 4-byte length prefix plus UTF-8 room name header
   * @param room target room name
   */
  private headerFor(room: string): Uint8Array {
    if (room === this.lastPackRoom && this.lastPackHeader !== null) {
      return this.lastPackHeader
    }

    let header = this.roomHeaders.get(room)
    if (header === undefined) {
      const name = RoomFrame.encoder.encode(room)
      header = new Uint8Array(4 + name.length)
      header[0] = name.length >>> 24
      header[1] = (name.length >>> 16) & 0xff
      header[2] = (name.length >>> 8) & 0xff
      header[3] = name.length & 0xff
      header.set(name, 4)
      if (this.roomHeaders.size >= RoomFrame.headerCacheLimit) {
        this.roomHeaders.clear()
      }

      this.roomHeaders.set(room, header)
    }

    this.lastPackRoom = room
    this.lastPackHeader = header
    return header
  }
}
