import type { Command } from '../command/index.ts'

/**
 * A reliable command that hasn't been acked yet
 * @class
 */
export class Flight {
  /**
   * What was sent
   */
  public readonly command: Command

  /**
   * What an ack is matched on
   */
  public readonly key: number

  /**
   * Time of the first send in ms
   */
  public readonly first: number

  /**
   * Longest resend wait before the peer is given up on, in ms
   */
  public readonly limit: number

  /**
   * Time of the latest send in ms
   */
  public last: number

  /**
   * Wait before the next resend in ms
   */
  public wait: number

  /**
   * @param command what was sent
   * @param now time of the first send in ms
   * @param wait wait before the first resend in ms
   * @param limit longest resend wait in ms
   */
  private constructor(
    command: Command,
    now: number,
    wait: number,
    limit: number,
  ) {
    this.command = command
    this.key = Flight.key(
      command.channel,
      command.unsequenced,
      command.sequence,
    )
    this.first = now
    this.limit = limit
    this.last = now
    this.wait = wait
  }

  /**
   * A command that was just sent for the first time
   * @param command what was sent
   * @param now time of the send in ms
   * @param wait wait before the first resend in ms
   * @param limit longest resend wait in ms
   */
  public static of(
    command: Command,
    now: number,
    wait: number,
    limit: number,
  ): Flight {
    return new Flight(command, now, wait, limit)
  }

  /**
   * One number for a channel, an ordering and a sequence number
   * @param channel channel of the command
   * @param unsequenced whether it has no place in an order
   * @param sequence its reliable sequence number
   */
  public static key(
    channel: number,
    unsequenced: boolean,
    sequence: number,
  ): number {
    return (
      (channel * 2 + (unsequenced ? 1 : 0)) * 0x1_0000_0000 + (sequence >>> 0)
    )
  }
}
