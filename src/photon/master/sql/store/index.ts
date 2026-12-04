import type { SqlValue } from '../value/index.ts'

/**
 * Where the joinable games of a SQL lobby are kept and searched
 */
export type SqlStore = {
  /**
   * Adds a game
   * @param id name of the game
   * @param values its columns in order
   */
  insert(id: string, values: readonly SqlValue[]): void

  /**
   * Replaces the columns of a game
   * @param id name of the game
   * @param values its columns in order
   */
  update(id: string, values: readonly SqlValue[]): void

  /**
   * Takes a game out
   * @param id name of the game
   */
  delete(id: string): void

  /**
   * The first column of every row a filter yields
   * @param filter what follows SELECT Id FROM Game WHERE
   */
  find(filter: string): SqlValue[]

  /**
   * Lets go of the database
   */
  close(): void
}
