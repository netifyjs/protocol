import type { SQLiteError } from 'bun:sqlite'

/**
 * A lobby filter the database refused
 * @class
 */
export class SqlError extends Error {
  /**
   * What sqlite3_errstr says for each result code
   */
  private static readonly STOCK: readonly string[] = [
    'not an error',
    'SQL logic error',
    'unknown error',
    'access permission denied',
    'query aborted',
    'database is locked',
    'database table is locked',
    'out of memory',
    'attempt to write a readonly database',
    'interrupted',
    'disk I/O error',
    'database disk image is malformed',
    'unknown operation',
    'database or disk is full',
    'unable to open database file',
    'locking protocol',
    'unknown error',
    'database schema has changed',
    'string or blob too big',
    'constraint failed',
    'datatype mismatch',
    'bad parameter or other API misuse',
    'unknown error',
    'authorization denied',
    'unknown error',
    'column index out of range',
    'file is not a database',
    'notification message',
    'warning message',
  ]

  /**
   * What SQLite calls the kind of failure
   */
  public readonly stock: string

  /**
   * @param message what the database says
   * @param stock what SQLite calls the kind of failure
   * @param cause what the database threw, or null
   */
  private constructor(message: string, stock: string, cause: unknown) {
    super(message, {
      /**
       * What the database threw, or null
       */
      cause,
    })

    this.name = 'SqlError'
    this.stock = stock
  }

  /**
   * A database failure as clients are told about it
   * @param cause what the database threw
   */
  public static from(cause: SQLiteError): SqlError {
    return new SqlError(
      cause.message,
      SqlError.STOCK[cause.errno & 0xff] ?? 'unknown error',
      cause,
    )
  }

  /**
   * A failure another process already put into words
   * @param message what the database says
   * @param stock what SQLite calls the kind of failure
   */
  public static of(message: string, stock: string): SqlError {
    return new SqlError(message, stock, null)
  }

  /**
   * A filter that was cut off, in the words of SQLITE_INTERRUPT
   */
  public static interrupted(): SqlError {
    return new SqlError('interrupted', 'interrupted', null)
  }
}
