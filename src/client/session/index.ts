import type { ClientLink } from '../link/index.ts'

/**
 * Active link, handshake agreement and move token state
 * @class
 */
export class ClientSession {
  /**
   * Active connection, or null
   */
  private link: ClientLink | null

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
    this.link = null
    this.greeted = false
    this.agreedVersion = null
    this.agreedFeatures = new Set<string>()
    this.pendingMoveToken = null
    this.closed = false
  }

  /**
   * Whether the link is open and any configured handshake has succeeded
   */
  public get connected(): boolean {
    return (
      !this.closed && this.link !== null && this.link.isOpen && this.greeted
    )
  }

  /**
   * Active connection, or null
   */
  public get active(): ClientLink | null {
    return this.link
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
   * Whether a link is attached
   */
  public hasLink(): boolean {
    return this.link !== null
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
   * Whether the given link is still active on an open client
   * @param link link to test
   */
  public isCurrent(link: ClientLink): boolean {
    return !this.closed && this.link === link
  }

  /**
   * Attaches a fresh link and resets handshake state
   * @param link newly opened connection
   */
  public attach(link: ClientLink): void {
    this.link = link
    this.greeted = false
    this.agreedVersion = null
    this.agreedFeatures = new Set<string>()
  }

  /**
   * Clears per-connection link and handshake state
   */
  public reset(): void {
    this.link = null
    this.greeted = false
    this.agreedVersion = null
    this.agreedFeatures = new Set<string>()
  }

  /**
   * Clears the link and greeted state after an open failure
   */
  public clearOpenFailure(): void {
    this.link = null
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
   * Gives up on connecting for good
   */
  public failPermanently(): void {
    this.closed = true
    this.link = null
  }

  /**
   * Marks the client permanently closed and keeps its link
   */
  public markClosed(): void {
    this.closed = true
  }

  /**
   * Permanently closes state and returns any active link to close
   */
  public close(): ClientLink | null {
    const active = this.link
    this.reset()
    this.pendingMoveToken = null
    return active
  }
}
