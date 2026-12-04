import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Tells a room that somebody left or went inactive
 * @class
 */
export class LeaveEvent extends PacketAdapter {
  /**
   * Actor number of whoever left
   */
  public readonly actorNumber: number

  /**
   * Actor numbers still there, or null
   */
  public readonly actors: readonly number[] | null

  /**
   * Whether the actor keeps its seat
   */
  public readonly isInactive: boolean

  /**
   * Actor number of the new master client, or null
   */
  public readonly masterClientId: number | null

  /**
   * @param actorNumber actor number of whoever left
   * @param actors actor numbers still there, or null
   * @param isInactive whether the actor keeps its seat
   * @param masterClientId actor number of the new master client, or null
   */
  private constructor(
    actorNumber: number,
    actors: readonly number[] | null,
    isInactive: boolean,
    masterClientId: number | null,
  ) {
    super()

    this.actorNumber = actorNumber
    this.actors = actors
    this.isInactive = isInactive
    this.masterClientId = masterClientId
  }

  /**
   * An event about one actor leaving
   * @param actorNumber actor number of whoever left
   * @param actors actor numbers still there, or null
   * @param isInactive whether the actor keeps its seat
   * @param masterClientId actor number of the new master client, or null
   */
  public static of(
    actorNumber: number,
    actors: readonly number[] | null,
    isInactive = false,
    masterClientId: number | null = null,
  ): LeaveEvent {
    return new LeaveEvent(actorNumber, actors, isInactive, masterClientId)
  }
}
