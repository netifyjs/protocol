import type { SqlValue } from '../value/index.ts'

/**
 * A game as it travels to the filter process
 */
export type SqlRow = readonly [id: string, values: readonly SqlValue[]]

/**
 * What the Master asks of the filter process
 */
export type SqlCommand =
  | {
      /**
       * Adds games in order
       */
      readonly kind: 'insert'

      /**
       * The games to add
       */
      readonly rows: readonly SqlRow[]
    }
  | {
      /**
       * Replaces the columns of a game
       */
      readonly kind: 'update'

      /**
       * The game with its new columns
       */
      readonly row: SqlRow
    }
  | {
      /**
       * Takes a game out
       */
      readonly kind: 'delete'

      /**
       * Name of the game
       */
      readonly id: string
    }
  | {
      /**
       * Runs a filter
       */
      readonly kind: 'find'

      /**
       * What follows SELECT Id FROM Game WHERE
       */
      readonly filter: string

      /**
       * Whether to report back before the filter starts
       */
      readonly settle: boolean
    }

/**
 * What the filter process answers
 */
export type SqlReply =
  | {
      /**
       * Every earlier command is done
       */
      readonly kind: 'settled'
    }
  | {
      /**
       * A filter ran
       */
      readonly kind: 'found'

      /**
       * The first column of every row
       */
      readonly values: SqlValue[]
    }
  | {
      /**
       * SQLite refused a filter
       */
      readonly kind: 'refused'

      /**
       * What SQLite says
       */
      readonly message: string

      /**
       * What SQLite calls the kind of failure
       */
      readonly stock: string
    }
