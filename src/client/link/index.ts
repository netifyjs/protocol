import type { ResumePort } from '../../session/resume/port/index.ts'

/**
 * One connection a protocol client talks over
 */
export type ClientLink = ResumePort & {
  /**
   * Lane that never waits for a lost packet, or null
   */
  readonly loose: number | null

  /**
   * Encodes a packet and sends it
   * @param packet outbound packet
   */
  send(packet: object): void

  /**
   * Lane a packet goes out on
   * @param packet outbound packet
   */
  laneOf(packet: object): number

  /**
   * Marks the handshake as done
   * @param version what both ends speak
   * @param features extras both ends support
   */
  settle(version: number, features: readonly string[]): void

  /**
   * Starts closing
   * @param code WebSocket close code
   * @param reason text for the other side
   */
  close(code?: number, reason?: string): void

  /**
   * Closes without reporting anything back
   * @param code WebSocket close code
   * @param reason text for the other side
   */
  abandon(code?: number, reason?: string): void
}

/**
 * What a link reports to its client
 */
export type LinkEvents = {
  /**
   * The connection is up
   * @param link connection it happened on
   */
  opened(link: ClientLink): void

  /**
   * A packet came in
   * @param link connection it happened on
   * @param packet decoded packet
   * @param lane lane it came in on
   */
  received(link: ClientLink, packet: object, lane: number): void

  /**
   * Something came in that couldn't be read
   * @param link connection it happened on
   * @param error what was wrong with it
   * @param lane lane it came in on
   */
  garbled(link: ClientLink, error: Error, lane: number): void

  /**
   * A bad packet was left out
   * @param link connection it happened on
   * @param lane lane it came in on
   */
  skipped(link: ClientLink, lane: number): void

  /**
   * The connection hit trouble
   * @param link connection it happened on
   * @param error what went wrong
   */
  failed(link: ClientLink, error: Error): void

  /**
   * The connection is gone
   * @param link connection it happened on
   * @param code WebSocket close code
   * @param reason text from the other side
   */
  closed(link: ClientLink, code: number, reason: string): void
}
