import type { SyncOperation } from '../../operation/index.ts'
import type { FrameStamp } from '../../stamp/index.ts'
import type { Sight } from '../sight/index.ts'

/**
 * Entity a client has to forget
 */
export type SyncLeave = {
  /**
   * The entity's number
   */
  readonly id: number

  /**
   * Whether it hid or left the world
   */
  readonly operation: SyncOperation

  /**
   * Whether it went out
   */
  sent: boolean
}

/**
 * What a frame tells the client
 */
export type SyncCargo = {
  /**
   * Whether the transport resends it
   */
  readonly reliable: boolean

  /**
   * Entities in it
   */
  readonly sights: readonly Sight[]

  /**
   * Tick each entity was at before
   */
  readonly before: readonly number[]

  /**
   * Entities it told the client to forget
   */
  readonly leaves: readonly SyncLeave[]
}

/**
 * One frame on its way
 */
export type SyncFlight = {
  /**
   * When its values are from
   */
  readonly stamp: FrameStamp

  /**
   * When it was sent
   */
  readonly at: number
} & SyncCargo

/**
 * Frames the client hasn't confirmed
 * @class
 */
export class SyncFlights {
  /**
   * Later frames that have to land before one counts as lost
   */
  private static readonly reorder: number = 3

  /**
   * Longest a reliable frame may go unconfirmed in ms
   */
  private static readonly grace: number = 10_000

  /**
   * Frames in the order they went out
   */
  private readonly frames: Map<number, SyncFlight>

  /**
   * Called for each frame that landed
   */
  private readonly landed: (flight: SyncFlight) => void

  /**
   * Called for each frame that got lost
   */
  private readonly lost: (flight: SyncFlight) => void

  /**
   * Highest frame number so far
   */
  private last: number

  /**
   * @param landed called for each frame that landed
   * @param lost called for each frame that got lost
   */
  public constructor(
    landed: (flight: SyncFlight) => void,
    lost: (flight: SyncFlight) => void,
  ) {
    this.frames = new Map<number, SyncFlight>()
    this.landed = landed
    this.lost = lost
    this.last = 0
  }

  /**
   * Tick of the oldest frame in flight, or null
   */
  public get oldest(): number | null {
    for (const flight of this.frames.values()) return flight.stamp.tick

    return null
  }

  /**
   * Keeps a frame
   * @param flight the frame
   */
  public add(flight: SyncFlight): void {
    this.last = flight.stamp.frame
    this.frames.set(this.last, flight)
  }

  /**
   * Settles the frames a client confirmed
   * @param newest highest frame it has
   * @param before a bit for each frame before that
   */
  public confirm(newest: number, before: Uint8Array): void {
    if (newest > this.last) return

    for (const flight of this.frames.values()) {
      const back = newest - flight.stamp.frame - 1
      if (back < -1) return

      if (back === -1 || SyncFlights.has(before, back)) {
        this.frames.delete(flight.stamp.frame)
        this.landed(flight)
      } else if (!flight.reliable && back + 1 >= SyncFlights.reorder) {
        this.frames.delete(flight.stamp.frame)
        this.lost(flight)
      }
    }
  }

  /**
   * Gives up on frames sent before a time
   * @param time the time
   */
  public expire(time: number): void {
    for (const flight of this.frames.values()) {
      if (flight.at > time) return
      if (flight.reliable && flight.at > time - SyncFlights.grace) continue

      this.frames.delete(flight.stamp.frame)
      this.lost(flight)
    }
  }

  /**
   * Whether a frame's bit is set
   * @param before the bits
   * @param back frames back from the newest
   */
  private static has(before: Uint8Array, back: number): boolean {
    if (back >= before.length * 8) return false

    return (((before[back >> 3] ?? 0) >> (back & 7)) & 1) === 1
  }
}
