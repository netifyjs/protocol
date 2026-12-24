import type { Session } from '../../../session/client/session/index.ts'
import type { LimitStore } from '../store/index.ts'

/**
 * What a rate limit counts and where
 */
export type LimitOptions<P, U = unknown> = {
  /**
   * What's counted, each session by default
   */
  readonly key?: (session: Session<U>, packet: P) => string

  /**
   * Where counts live, this process by default
   */
  readonly store?: LimitStore

  /**
   * Units consumed by one packet, 1 by default
   */
  readonly weight?: (packet: P, session: Session<U>) => number
}
