import type { BrowserSocket } from '../socket/index.ts'

/**
 * Active socket, handshake agreement and move token state
 * @class
 */
export class ClientSession {
  /**
   * Standard WebSocket OPEN readyState value
   */
  private static readonly openState: number = 1

  /**
   * Active WebSocket instance, or null
   */
  private socket: BrowserSocket | null

  /**
   * Whether handshake has succeeded or none is configured
   */
  private greeted: boolean

  /**
   * Negotiated handshake version, or null
   */
  private agreedVersion: number | null

  /**
   * Negotiated handshake features
   */
  private agreedFeatures: ReadonlySet<string>

  /**
   * Pending shard handoff token to present after connecting, or null
   */
  private pendingMoveToken: string | null

  /**
   * Whether the client has been permanently closed
   */
  private closed: boolean

  /**
   * Starts disconnected with no agreed handshake
   */
  public constructor() {
    this.socket = null
    this.greeted = false
    this.agreedVersion = null
    this.agreedFeatures = new Set<string>()
    this.pendingMoveToken = null
    this.closed = false
  }

  /**
   * Whether the socket is open and any configured handshake has succeeded
   */
  public get connected(): boolean {
    return (
      !this.closed &&
      this.socket !== null &&
      this.socket.readyState === ClientSession.openState &&
      this.greeted
    )
  }

  /**
   * Active WebSocket instance, or null
   */
  public get active(): BrowserSocket | null {
    return this.socket
  }

  /**
   * Negotiated handshake version, or null
   */
  public get version(): number | null {
    return this.agreedVersion
  }

  /**
   * Negotiated handshake features
   */
  public get features(): ReadonlySet<string> {
    return this.agreedFeatures
  }

  /**
   * Whether the client has been permanently closed
   */
  public isClosed(): boolean {
    return this.closed
  }

  /**
   * Whether a socket is currently attached
   */
  public hasSocket(): boolean {
    return this.socket !== null
  }

  /**
   * Whether handshake has succeeded or none is configured
   */
  public get isGreeted(): boolean {
    return this.greeted
  }

  /**
   * Whether a handshake feature was agreed with the server
   * @param feature feature name to check
   */
  public has(feature: string): boolean {
    return this.agreedFeatures.has(feature)
  }

  /**
   * Whether the given socket is still active on an open client
   * @param socket socket to test
   */
  public isCurrent(socket: BrowserSocket): boolean {
    return !this.closed && this.socket === socket
  }

  /**
   * Attaches a fresh socket and resets handshake state
   * @param socket newly opened WebSocket
   */
  public attach(socket: BrowserSocket): void {
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    this.greeted = false
    this.agreedVersion = null
    this.agreedFeatures = new Set<string>()
  }

  /**
   * Clears per-connection socket and handshake state
   */
  public reset(): void {
    this.socket = null
    this.greeted = false
    this.agreedVersion = null
    this.agreedFeatures = new Set<string>()
  }

  /**
   * Clears socket attachment and greeted state after an open failure
   */
  public clearOpenFailure(): void {
    this.socket = null
    this.greeted = false
  }

  /**
   * Records negotiated handshake version and features
   * @param version negotiated protocol version
   * @param features negotiated feature names
   */
  public agree(version: number, features: readonly string[]): void {
    this.agreedVersion = version
    this.agreedFeatures = new Set<string>(features)
  }

  /**
   * Marks the current connection as ready for traffic
   */
  public markGreeted(): void {
    this.greeted = true
  }

  /**
   * Stores a shard handoff token for the next connection
   * @param token handoff arrival token
   */
  public queueMove(token: string): void {
    this.pendingMoveToken = token
  }

  /**
   * Consumes the pending shard handoff token, or null
   */
  public takeMoveToken(): string | null {
    const token = this.pendingMoveToken
    this.pendingMoveToken = null
    return token
  }

  /**
   * Marks the client permanently closed and detaches a socket
   * @param socket socket to detach
   */
  public failPermanently(socket: BrowserSocket): void {
    this.closed = true
    ClientSession.detach(socket)
    this.socket = null
  }

  /**
   * Marks the client permanently closed without detaching a socket
   */
  public markClosed(): void {
    this.closed = true
  }

  /**
   * Permanently closes state and returns any active socket to close
   */
  public close(): BrowserSocket | null {
    const active = this.socket
    this.reset()
    this.pendingMoveToken = null
    if (active !== null) ClientSession.detach(active)

    return active
  }

  /**
   * Detaches all event callbacks from a socket before discarding it
   * @param socket socket to clear
   */
  public static detach(socket: BrowserSocket): void {
    socket.onopen = null
    socket.onmessage = null
    socket.onerror = null
    socket.onclose = null
  }

  /**
   * Closes a socket with optional status code and reason
   * @param socket socket to close
   * @param code optional WebSocket close status code
   * @param reason optional close reason text
   */
  public static closeSocket(
    socket: BrowserSocket,
    code?: number,
    reason?: string,
  ): void {
    if (reason !== undefined && code !== undefined) socket.close(code, reason)
    else if (code !== undefined) socket.close(code)
    else socket.close()
  }
}
