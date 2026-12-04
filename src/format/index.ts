import type { PacketType } from '../dispatch/route/index.ts'

/**
 * How one kind of packet is read from the wire and written back
 */
export type PacketFormat<P, R, W> = {
  /**
   * Builds the packet from what arrived
   * @param reader positioned at the packet's content
   */
  read(reader: R): P

  /**
   * Puts the packet on the wire
   * @param packet what to send
   * @param writer where its content goes
   */
  write(packet: P, writer: W): void
}

/**
 * Formats by wire key for reading and by packet class for writing
 * @class
 */
export class FormatRegistry<K, F> {
  /**
   * Formats by what identifies them on the wire
   */
  private readonly keys: Map<K, F>

  /**
   * Formats by the packet class they write
   */
  private readonly types: Map<unknown, F>

  /**
   * Starts empty
   */
  public constructor() {
    this.keys = new Map<K, F>()
    this.types = new Map<unknown, F>()
  }

  /**
   * Adds a format, replacing any that shares its key or class
   * @param key what identifies the packet on the wire
   * @param type packet class it reads and writes
   * @param format how the packet is read and written
   */
  public add(key: K, type: PacketType<unknown>, format: F): this {
    this.keys.set(key, format)
    this.types.set(type, format)

    return this
  }

  /**
   * The format for a wire key, or null
   * @param key what identified the packet on the wire
   */
  public keyed(key: K): F | null {
    return this.keys.get(key) ?? null
  }

  /**
   * The format for a packet, or null
   * @param packet what's being sent
   */
  public typed(packet: object): F | null {
    return this.types.get(packet.constructor) ?? null
  }
}
