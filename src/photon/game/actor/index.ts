import { ActorProperty } from '../../balancing/code/actor/index.ts'
import type { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import type { Alarm } from '../clock/index.ts'
import { PropertyBag } from '../bag/index.ts'
import type { GamePeer } from '../peer/index.ts'

/**
 * One seat in a room
 * @class
 */
export class Actor {
  /**
   * Its number in the room
   */
  public readonly number: number

  /**
   * User id of whoever sits there
   */
  public readonly userId: string

  /**
   * Its own properties
   */
  public readonly properties: PropertyBag

  /**
   * Interest groups it's in, kept while it's away
   */
  public readonly groups: Set<number>

  /**
   * The connection playing it, or null
   */
  public peer: GamePeer | null

  /**
   * Clock time it went away in ms, or null
   */
  public deactivatedAt: number | null

  /**
   * Removes it once its time is up, or null
   */
  public expiry: Alarm | null

  /**
   * @param number its number in the room
   * @param userId user id of whoever sits there
   * @param peer the connection playing it, or null
   */
  private constructor(number: number, userId: string, peer: GamePeer | null) {
    this.number = number
    this.userId = userId
    this.properties = PropertyBag.of()
    this.groups = new Set<number>()
    this.peer = peer
    this.deactivatedAt = null
    this.expiry = null
  }

  /**
   * A fresh seat for a connection
   * @param number its number in the room
   * @param peer the connection playing it
   */
  public static of(number: number, peer: GamePeer): Actor {
    return new Actor(number, peer.userId, peer)
  }

  /**
   * A seat nobody plays, as it was saved
   * @param number its number in the room
   * @param userId user id of whoever sat there
   * @param properties its own properties
   * @param deactivatedAt clock time it went away in ms, or null
   */
  public static away(
    number: number,
    userId: string,
    properties: PhotonHashtable,
    deactivatedAt: number | null,
  ): Actor {
    const actor = new Actor(number, userId, null)
    actor.properties.merge(properties)
    actor.deactivatedAt = deactivatedAt

    return actor
  }

  /**
   * Name the player goes by, or empty
   */
  public get nickname(): string {
    return (
      this.properties
        .get(PhotonValue.byte(ActorProperty.PLAYER_NAME))
        ?.text() ?? ''
    )
  }

  /**
   * Whether a connection is playing it
   */
  public get active(): boolean {
    return this.peer !== null
  }

  /**
   * Sends a packet to whoever plays it
   * @param packet a typed packet
   */
  public send(packet: unknown): void {
    this.peer?.send(packet)
  }
}
