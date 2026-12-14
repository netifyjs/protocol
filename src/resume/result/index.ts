/**
 * Outcome of attempting to resume a detached session
 */
export type ResumeResult<U = unknown> =
  | {
      /**
       * Resumption succeeded
       */
      readonly ok: true

      /**
       * Rotated reconnection token for future disconnects
       */
      readonly token: string

      /**
       * Restored user state, or null
       */
      readonly user: U | null

      /**
       * Buffered outbound frames replayed onto the new session
       */
      readonly replayed: number
    }
  | {
      /**
       * Resumption failed
       */
      readonly ok: false

      /**
       * Reason the token was turned away
       */
      readonly reason: string
    }
