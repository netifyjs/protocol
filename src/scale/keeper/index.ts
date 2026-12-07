import type { Channel } from '@netifyjs/netify'

/**
 * A protocol's side of moving whole scopes, like zones, between shards
 */
export type ScopeKeeper = {
  /**
   * Scopes this shard serves that fall in a slot
   * @param slot the slot
   */
  scopesIn(slot: number): readonly string[]

  /**
   * Sessions inside a scope
   * @param scope a zone, an application or a room
   */
  sessionsOf(scope: string): readonly Channel[]

  /**
   * Whether a scope is halfway through something and should wait
   * @param scope a zone, an application or a room
   * @param sessions its live sessions, in order
   */
  isBusy?(scope: string, sessions: readonly Channel[]): boolean

  /**
   * Packs a scope's state, throwing to keep it here
   * @param scope a zone, an application or a room
   * @param sessions its live sessions, in order
   */
  pack(scope: string, sessions: readonly Channel[]): Uint8Array

  /**
   * Rebuilds a scope here in one go, throwing to refuse it
   * @param scope a zone, an application or a room
   * @param bytes what pack gave on the old shard
   * @param sessions the same sessions rebuilt here, in order
   */
  unpack(scope: string, bytes: Uint8Array, sessions: readonly Channel[]): void

  /**
   * Lets go of a scope without telling its players
   * @param scope a zone, an application or a room
   */
  forget(scope: string): void
}
