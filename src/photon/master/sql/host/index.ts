import { Worker } from 'node:worker_threads'

import { SqlError } from '../error/index.ts'
import { SqlTable } from '../table/index.ts'
import { SqlWatch } from '../watch/index.ts'
import type { SqlCommand, SqlReply } from '../wire/index.ts'

/**
 * A process that keeps one lobby's games and runs its filters
 * @class
 */
export class SqlHost {
  /**
   * First argument of a process started as a host
   */
  public static readonly FLAG: string = '--photon-sql-host'

  /**
   * How long past its budget a filter runs before the watch steps in, in ms
   */
  private static readonly GRACE: number = 1000

  /**
   * The games and their filters
   */
  private readonly table: SqlTable

  /**
   * Counter that's odd while a filter runs
   */
  private readonly busy: Int32Array

  /**
   * Thread that ends the process if a filter never returns
   */
  private readonly watch: Worker

  /**
   * @param width how many columns a game has
   * @param capacity most compiled filters kept
   * @param budget longest a filter may run, in ms
   */
  private constructor(width: number, capacity: number, budget: number) {
    this.table = new SqlTable(width, capacity)
    this.busy = new Int32Array(
      new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT),
    )
    this.watch = new Worker(new URL('../watch/index.ts', import.meta.url), {
      /**
       * What the watch needs
       */
      workerData: {
        /**
         * Marks the thread as the watch
         */
        role: SqlWatch.ROLE,
        /**
         * Counter that's odd while a filter runs
         */
        busy: this.busy,
        /**
         * Longest a filter may run, in ms
         */
        limit: budget + SqlHost.GRACE,
      },
    })
  }

  /**
   * Serves a lobby if the process was started for it
   * @param args what follows the script on the command line
   */
  public static main(args: readonly string[]): void {
    if (args[0] !== SqlHost.FLAG) return

    new SqlHost(Number(args[1]), Number(args[2]), Number(args[3])).serve()
  }

  /**
   * Takes commands from the Master
   */
  private serve(): void {
    this.watch.unref()

    process.on('message', (command: SqlCommand): void => {
      this.handle(command)
    })
    process.on('disconnect', (): void => {
      process.exit(0)
    })
  }

  /**
   * Carries out one command
   * @param command what the Master asks for
   */
  private handle(command: SqlCommand): void {
    switch (command.kind) {
      case 'insert':
        for (const [id, values] of command.rows) {
          this.table.insert(id, values)
        }

        return
      case 'update':
        this.table.update(command.row[0], command.row[1])
        return
      case 'delete':
        this.table.delete(command.id)
        return
      case 'find':
        if (command.settle) SqlHost.reply({ kind: 'settled' })

        SqlHost.reply(this.found(command.filter))
    }
  }

  /**
   * Runs a filter with the watch timing it
   * @param filter what follows SELECT Id FROM Game WHERE
   */
  private found(filter: string): SqlReply {
    this.turn()

    try {
      return { kind: 'found', values: this.table.find(filter) }
    } catch (cause) {
      if (!(cause instanceof SqlError)) throw cause

      return { kind: 'refused', message: cause.message, stock: cause.stock }
    } finally {
      this.turn()
    }
  }

  /**
   * Tells the watch a filter started or ended
   */
  private turn(): void {
    Atomics.add(this.busy, 0, 1)
    Atomics.notify(this.busy, 0)
  }

  /**
   * Sends an answer to the Master
   * @param reply what to say
   */
  private static reply(reply: SqlReply): void {
    process.send?.(reply)
  }
}

SqlHost.main(process.argv.slice(2))
