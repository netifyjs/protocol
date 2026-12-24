import type { Session } from '../../../session/client/index.ts'

/**
 * What a native link hears from its pipeline
 */
export type LinkSink = {
  /**
   * Packets can go both ways now
   * @param session session on the other end, or null
   */
  opened(session: Session | null): void

  /**
   * A packet came in
   * @param packet decoded packet
   * @param lane lane it came in on
   */
  received(packet: object, lane: number): void

  /**
   * Something came in that couldn't be read
   * @param error what was wrong with it
   * @param lane lane it came in on
   */
  garbled(error: Error, lane: number): void

  /**
   * A bad packet was left out
   * @param lane lane it came in on
   */
  skipped(lane: number): void

  /**
   * The connection hit trouble
   * @param error what went wrong
   */
  failed(error: Error): void

  /**
   * The connection is gone
   */
  closed(): void
}
