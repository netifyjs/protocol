/**
 * Result of validating raw values and building a packet
 */
export type PacketAttempt<P> =
  | {
      /**
       * Whether validation succeeded
       */
      readonly ok: true

      /**
       * Built packet instance
       */
      readonly packet: P
    }
  | {
      /**
       * Whether validation succeeded
       */
      readonly ok: false

      /**
       * First validation failure message
       */
      readonly reason: string
    }
