import type { Move } from '../../../control/index.ts'
import type { Handoff } from '../../../shards/handoff/terms/index.ts'
import { News } from '../../../news/index.ts'
import type { Handshake } from '../../handshake/terms/index.ts'
import { OwnFeatures } from '../../handshake/own/index.ts'
import type { Session } from '../session/index.ts'

/**
 * Tracks handshake agreement and cross-shard handoff state for a session
 * @class
 */
export class SessionGate {
  /**
   * Shared empty feature set before handshake agreement
   */
  public static readonly noExtras: ReadonlySet<string> = new Set<string>()

  /**
   * Handshake terms attached to the session, or null
   */
  private readonly handshake: Handshake | null

  /**
   * Handoff terms attached to the session, or null
   */
  private readonly handoff: Handoff | null

  /**
   * Version both ends agreed on, or null
   */
  private agreed: number | null

  /**
   * Features both ends agreed on
   */
  private extras: ReadonlySet<string>

  /**
   * Whether the handshake turned this session away
   */
  private turned: boolean

  /**
   * Whether the player is heading to another shard
   */
  private leaving: boolean

  /**
   * Whether a handoff arrival claim is in flight
   */
  private claiming: boolean

  /**
   * @param handshake terms to agree on first, or null
   * @param handoff how players move between shards, or null
   */
  public constructor(handshake: Handshake | null, handoff: Handoff | null) {
    this.handshake = handshake
    this.handoff = handoff
    this.agreed = null
    this.extras = SessionGate.noExtras
    this.turned = false
    this.leaving = false
    this.claiming = false
  }

  /**
   * Version both ends agreed on, or null
   */
  public get version(): number | null {
    return this.agreed
  }

  /**
   * Features both ends agreed on
   */
  public get features(): ReadonlySet<string> {
    return this.extras
  }

  /**
   * Whether both ends agreed on a feature
   * @param feature feature name to check
   */
  public has(feature: string): boolean {
    return this.extras.has(feature)
  }

  /**
   * Whether the handshake still has to finish
   */
  public get waiting(): boolean {
    return this.handshake !== null && this.agreed === null
  }

  /**
   * Whether the handshake turned this session away
   */
  public get refused(): boolean {
    return this.turned
  }

  /**
   * Whether the player is heading to another shard
   */
  public get moving(): boolean {
    return this.leaving
  }

  /**
   * Whether a handoff arrival claim is in flight
   */
  public get arriving(): boolean {
    return this.claiming
  }

  /**
   * Whether normal packet dispatch is currently gated
   */
  public get gated(): boolean {
    return this.waiting || this.claiming || this.leaving
  }

  /**
   * Records handshake agreement and returns the updated gate flag
   * @param version what both ends speak
   * @param features extras both ends support
   */
  public agree(version: number, features: readonly string[]): boolean {
    this.agreed = version
    this.extras = new Set<string>(OwnFeatures.without(features))
    return this.claiming || this.leaving
  }

  /**
   * Marks a handoff arrival claim as running
   */
  public beginArrival(): boolean {
    this.claiming = true
    return true
  }

  /**
   * Clears the in-flight handoff arrival flag and returns the updated gate flag
   */
  public finishArrival(): boolean {
    this.claiming = false
    return this.waiting || this.leaving
  }

  /**
   * Marks the handshake as failed
   */
  public refuse(): void {
    this.turned = true
  }

  /**
   * Marks the player as heading to another shard
   */
  public leave(): boolean {
    this.leaving = true
    return true
  }

  /**
   * Builds a shard departure move packet and marks the session as leaving
   * @param session session being moved
   * @param shard target shard identifier
   */
  public depart<U>(session: Session<U>, shard: number): Move {
    const handoff = this.handoff
    if (handoff === null) throw new Error('Protocol is not sharded')
    if (this.leaving) throw new Error('Session is already moving')
    if (session.user === null) throw new Error('Session has no user')

    const move = handoff.depart(shard, session.user)
    this.leaving = true
    News.left<U>(session, shard, move.token)
    return move
  }
}
