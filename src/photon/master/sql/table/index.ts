import {
  Database,
  type SQLQueryBindings,
  SQLiteError,
  type Statement,
  constants,
} from 'bun:sqlite'

import { SqlError } from '../error/index.ts'
import type { SqlValue } from '../value/index.ts'

/**
 * The joinable games of a SQL lobby, kept in SQLite as Photon keeps them
 * @class
 */
export class SqlTable {
  /**
   * What Photon puts in front of every filter
   */
  private static readonly SELECT: string = 'SELECT Id FROM Game WHERE '

  /**
   * Connection the games are written on
   */
  private readonly writer: Database

  /**
   * Read-only connection every filter runs on
   */
  private readonly reader: Database

  /**
   * Adds a game
   */
  private readonly inserts: Statement<unknown, SQLQueryBindings[]>

  /**
   * Replaces the columns of a game
   */
  private readonly updates: Statement<unknown, SQLQueryBindings[]>

  /**
   * Takes a game out
   */
  private readonly deletes: Statement<unknown, SQLQueryBindings[]>

  /**
   * Compiled filters by their text, least recently used first
   */
  private readonly filters: Map<string, Statement<unknown, SQLQueryBindings[]>>

  /**
   * Most compiled filters kept
   */
  private readonly capacity: number

  /**
   * @param width how many columns a game has
   * @param capacity most compiled filters kept
   */
  public constructor(width: number, capacity: number) {
    const columns = Array.from<unknown, string>(
      { length: width },
      (_: unknown, index: number): string => `C${String(index)}`,
    )
    const values = columns.map<string>((_: string, index: number): string =>
      SqlTable.value(index, width),
    )
    const pairs = columns.map<string>(
      (column: string, index: number): string =>
        `${column}=${values[index] ?? ''}`,
    )

    const name = `file:/${crypto.randomUUID()}?vfs=memdb`

    this.writer = new Database(
      name,
      constants.SQLITE_OPEN_READWRITE |
        constants.SQLITE_OPEN_CREATE |
        constants.SQLITE_OPEN_URI,
    )
    this.writer.run(`CREATE TABLE Game(Id TEXT PRIMARY KEY,${columns.join()})`)
    this.reader = new Database(
      name,
      constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI,
    )

    this.inserts = this.writer.prepare<unknown, SQLQueryBindings[]>(
      `INSERT INTO Game VALUES(?1,${values.join()})`,
    )
    this.updates = this.writer.prepare<unknown, SQLQueryBindings[]>(
      `UPDATE Game SET ${pairs.join()} WHERE Id=?1`,
    )
    this.deletes = this.writer.prepare<unknown, SQLQueryBindings[]>(
      'DELETE FROM Game WHERE Id=?1',
    )
    this.filters = new Map<string, Statement<unknown, SQLQueryBindings[]>>()
    this.capacity = capacity
  }

  /**
   * SQL for one column of a write, with marked reals kept real
   * @param index 0 for the first column
   * @param width how many columns a game has
   */
  private static value(index: number, width: number): string {
    const parameter = `?${String(index + 2)}`
    const reals = `?${String(width + 2)}`

    return `CASE WHEN ${reals}&${String(1 << index)} THEN CAST(${parameter} AS REAL) ELSE ${parameter} END`
  }

  /**
   * What a write binds, with the reals marked in the last place
   * @param id name of the game
   * @param values its columns in order
   */
  private static bindings(
    id: string,
    values: readonly SqlValue[],
  ): SQLQueryBindings[] {
    let reals = 0
    for (const [index, value] of values.entries()) {
      if (typeof value === 'number') reals |= 1 << index
    }

    return [id, ...values, reals]
  }

  /**
   * Adds a game
   * @param id name of the game
   * @param values its columns in order
   */
  public insert(id: string, values: readonly SqlValue[]): void {
    this.inserts.run(...SqlTable.bindings(id, values))
  }

  /**
   * Replaces the columns of a game
   * @param id name of the game
   * @param values its columns in order
   */
  public update(id: string, values: readonly SqlValue[]): void {
    this.updates.run(...SqlTable.bindings(id, values))
  }

  /**
   * Takes a game out
   * @param id name of the game
   */
  public delete(id: string): void {
    this.deletes.run(id)
  }

  /**
   * The first column of every row a filter yields
   * @param filter what follows SELECT Id FROM Game WHERE
   */
  public find(filter: string): SqlValue[] {
    try {
      return this.statement(filter)
        .values()
        .map<SqlValue>((row: SqlValue[]): SqlValue => row[0] ?? null)
    } catch (cause) {
      if (cause instanceof SQLiteError) throw SqlError.from(cause)

      throw cause
    }
  }

  /**
   * A filter's first statement, compiled once and kept
   * @param filter what follows SELECT Id FROM Game WHERE
   */
  private statement(filter: string): Statement<unknown, SQLQueryBindings[]> {
    const kept = this.filters.get(filter)
    if (kept !== undefined) {
      this.filters.delete(filter)
      this.filters.set(filter, kept)
      return kept
    }

    const statement = this.reader
      .prepare<unknown, SQLQueryBindings[]>(SqlTable.SELECT + filter)
      .safeIntegers(true)
    this.filters.set(filter, statement)
    if (this.filters.size > this.capacity) this.evict()

    return statement
  }

  /**
   * Drops the filter that went unused the longest
   */
  private evict(): void {
    const oldest = this.filters.entries().next().value
    if (oldest === undefined) return

    this.filters.delete(oldest[0])
    oldest[1].finalize()
  }

  /**
   * Lets go of both connections
   */
  public close(): void {
    for (const statement of this.filters.values()) {
      statement.finalize()
    }

    this.filters.clear()
    this.inserts.finalize()
    this.updates.finalize()
    this.deletes.finalize()
    this.reader.close()
    this.writer.close()
  }
}
