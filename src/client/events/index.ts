import type { SchemaType } from '../../schema/index.ts'
import type { CloseListener } from '../closed/index.ts'
import type { HandshakeListener } from '../greeted/index.ts'

/**
 * Packet listener callback
 */
export type PacketListener = (packet: object) => void

/**
 * Listener sets for packet and lifecycle callbacks
 * @class
 */
export class ClientEvents {
  /**
   * Packet listeners keyed by packet constructor
   */
  private readonly packets: Map<unknown, Set<PacketListener>>

  /**
   * Open lifecycle listeners
   */
  private readonly opens: Set<() => void>

  /**
   * Close lifecycle listeners
   */
  private readonly closes: Set<CloseListener>

  /**
   * Error listeners
   */
  private readonly errors: Set<(error: Error) => void>

  /**
   * Handshake completion listeners
   */
  private readonly handshakes: Set<HandshakeListener>

  /**
   * Called on each drop
   */
  private readonly drops: Set<CloseListener>

  /**
   * Called on each return
   */
  private readonly returns: Set<() => void>

  /**
   * Starts with empty listener registries
   */
  public constructor() {
    this.drops = new Set<CloseListener>()
    this.returns = new Set<() => void>()
    this.packets = new Map<unknown, Set<PacketListener>>()
    this.opens = new Set<() => void>()
    this.closes = new Set<CloseListener>()
    this.errors = new Set<(error: Error) => void>()
    this.handshakes = new Set<HandshakeListener>()
  }

  /**
   * Subscribes to inbound packets of one class
   * @param type packet class to listen for
   * @param listener callback invoked with each decoded packet
   */
  public on<P extends object>(
    type: SchemaType<P>,
    listener: (packet: P) => void,
  ): () => void {
    let set = this.packets.get(type)
    if (set === undefined) {
      set = new Set<PacketListener>()
      this.packets.set(type, set)
    }

    const wrapped = listener as PacketListener
    set.add(wrapped)

    return (): void => {
      set.delete(wrapped)
      if (set.size === 0 && this.packets.get(type) === set) {
        this.packets.delete(type)
      }
    }
  }

  /**
   * Subscribes to connection open events
   * @param listener callback invoked once ready
   */
  public onOpen(listener: () => void): () => void {
    this.opens.add(listener)

    return (): void => {
      this.opens.delete(listener)
    }
  }

  /**
   * Subscribes to socket close events
   * @param listener callback invoked with close code and reason
   */
  public onClose(listener: CloseListener): () => void {
    this.closes.add(listener)

    return (): void => {
      this.closes.delete(listener)
    }
  }

  /**
   * Listens for dropped connections with a session to go back to
   * @param listener gets the close code and reason
   */
  public onDrop(listener: CloseListener): () => void {
    this.drops.add(listener)

    return (): void => {
      this.drops.delete(listener)
    }
  }

  /**
   * Listens for sessions picked up again
   * @param listener called once packets flow again
   */
  public onReturn(listener: () => void): () => void {
    this.returns.add(listener)

    return (): void => {
      this.returns.delete(listener)
    }
  }

  /**
   * Subscribes to protocol and socket errors
   * @param listener callback invoked with each error
   */
  public onError(listener: (error: Error) => void): () => void {
    this.errors.add(listener)

    return (): void => {
      this.errors.delete(listener)
    }
  }

  /**
   * Subscribes to handshake completion events
   * @param listener callback invoked with agreed version and features
   */
  public onHandshake(listener: HandshakeListener): () => void {
    this.handshakes.add(listener)

    return (): void => {
      this.handshakes.delete(listener)
    }
  }

  /**
   * Dispatches a decoded packet to registered class listeners
   * @param packet decoded inbound packet
   */
  public emitPacket(packet: object): void {
    const listeners = this.packets.get(packet.constructor)
    if (listeners === undefined) return

    if (listeners.size === 1) {
      for (const listener of listeners) {
        listener(packet)
        return
      }
    }

    for (const listener of [...listeners]) listener(packet)
  }

  /**
   * Notifies registered error listeners
   * @param error failure to report
   */
  public emitError(error: Error): void {
    for (const listener of [...this.errors]) listener(error)
  }

  /**
   * Notifies registered close listeners
   * @param code WebSocket close status code
   * @param reason close reason text
   */
  public emitClose(code: number, reason: string): void {
    for (const listener of [...this.closes]) listener(code, reason)
  }

  /**
   * Tells everyone the connection dropped
   * @param code close code
   * @param reason text from the other side
   */
  public emitDrop(code: number, reason: string): void {
    for (const listener of [...this.drops]) listener(code, reason)
  }

  /**
   * Tells everyone the session is back
   * @param active whether the connection is still current
   */
  public emitReturn(active: () => boolean): boolean {
    for (const listener of [...this.returns]) {
      if (!active()) return false
      listener()
    }

    return active()
  }

  /**
   * Notifies open listeners while the socket stays active
   * @param active returns whether the socket is still current
   */
  public emitOpen(active: () => boolean): boolean {
    for (const listener of [...this.opens]) {
      if (!active()) return false
      listener()
    }

    return active()
  }

  /**
   * Notifies handshake listeners while the socket stays active
   * @param version negotiated protocol version
   * @param features negotiated feature names
   * @param active returns whether the socket is still current
   */
  public emitHandshake(
    version: number,
    features: readonly string[],
    active: () => boolean,
  ): void {
    for (const listener of [...this.handshakes]) {
      if (!active()) return
      listener(version, features)
    }
  }
}
