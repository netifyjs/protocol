import { fileURLToPath } from 'node:url'
import {
  MessageChannel,
  type MessagePort,
  Worker,
  receiveMessageOnPort,
} from 'node:worker_threads'

import { SqlError } from '../error/index.ts'
import { SqlRelay } from '../relay/index.ts'
import type { SqlValue } from '../value/index.ts'
import type { SqlCommand, SqlReply, SqlRow } from '../wire/index.ts'

/**
 * A running filter process with the thread that talks to it
 */
type SqlLink = {
  /**
   * Reply counter, process id and exit flag
   */
  readonly signal: Int32Array

  /**
   * Carries commands out and replies in
   */
  readonly port: MessagePort

  /**
   * Thread that relays to the process
   */
  readonly worker: Worker
}

/**
 * The joinable games of a SQL lobby in a process of their own
 * @class
 */
export class SqlRemote {
  /**
   * Longest the filter process may take to catch up, in ms
   */
  private static readonly PATIENCE: number = 10_000

  /**
   * Most writes a filter's budget may have to cover
   */
  private static readonly BACKLOG: number = 64

  /**
   * Column count, filter cache size and budget in ms
   */
  private readonly options: readonly number[]

  /**
   * Longest a filter may run, in ms
   */
  private readonly budget: number

  /**
   * Every game in the order the database holds them
   */
  private readonly rows: Map<string, readonly SqlValue[]>

  /**
   * The filter process in use
   */
  private link: SqlLink

  /**
   * Writes sent since the process last answered
   */
  private backlog: number

  /**
   * @param width how many columns a game has
   * @param capacity most compiled filters kept
   * @param budget longest a filter may run, in ms
   */
  public constructor(width: number, capacity: number, budget: number) {
    this.options = [width, capacity, budget]
    this.budget = budget
    this.rows = new Map<string, readonly SqlValue[]>()
    this.link = this.launch()
    this.backlog = Number.POSITIVE_INFINITY
  }

  /**
   * Adds a game
   * @param id name of the game
   * @param values its columns in order
   */
  public insert(id: string, values: readonly SqlValue[]): void {
    this.rows.set(id, values)
    this.send({ kind: 'insert', rows: [[id, values]] })
  }

  /**
   * Replaces the columns of a game
   * @param id name of the game
   * @param values its columns in order
   */
  public update(id: string, values: readonly SqlValue[]): void {
    if (!this.rows.has(id)) return

    this.rows.set(id, values)
    this.send({ kind: 'update', row: [id, values] })
  }

  /**
   * Takes a game out
   * @param id name of the game
   */
  public delete(id: string): void {
    if (!this.rows.delete(id)) return

    this.send({ kind: 'delete', id })
  }

  /**
   * The first column of every row a filter yields
   * @param filter what follows SELECT Id FROM Game WHERE
   */
  public find(filter: string): SqlValue[] {
    if (Atomics.load(this.link.signal, SqlRelay.GONE) !== 0) this.restart()

    const settle = this.backlog > SqlRemote.BACKLOG
    let seen = Atomics.load(this.link.signal, SqlRelay.REPLIES)
    this.link.port.postMessage({
      kind: 'find',
      filter,
      settle,
    } satisfies SqlCommand)
    this.backlog = 0

    if (settle) {
      if (this.take(seen, SqlRemote.PATIENCE) === null) {
        this.restart()
        throw new Error('Filter process is not answering')
      }

      seen += 1
    }

    const reply = this.take(seen, this.budget)
    if (reply === null) {
      this.restart()
      throw SqlError.interrupted()
    }

    if (reply.kind === 'refused') throw SqlError.of(reply.message, reply.stock)
    if (reply.kind !== 'found') throw new Error('Filter process is confused')

    return reply.values
  }

  /**
   * Ends the filter process
   */
  public close(): void {
    const { signal, port, worker } = this.link
    Atomics.wait(signal, SqlRelay.PROCESS, 0, SqlRemote.PATIENCE)

    const id = Atomics.load(signal, SqlRelay.PROCESS)
    if (id > 0 && Atomics.load(signal, SqlRelay.GONE) === 0) {
      process.kill(id, 'SIGKILL')
    }

    port.close()
    void worker.terminate()
  }

  /**
   * Sends a write and counts it
   * @param command what changed
   */
  private send(command: SqlCommand): void {
    this.link.port.postMessage(command)
    this.backlog += 1
  }

  /**
   * The next reply, or null if none comes in time
   * @param seen how many replies came before
   * @param patience longest to wait, in ms
   */
  private take(seen: number, patience: number): SqlReply | null {
    const { signal, port } = this.link
    const deadline = performance.now() + patience

    while (Atomics.load(signal, SqlRelay.REPLIES) === seen) {
      const left = deadline - performance.now()
      if (left <= 0) return null

      Atomics.wait(signal, SqlRelay.REPLIES, seen, left)
    }

    if (Atomics.load(signal, SqlRelay.GONE) !== 0) return null

    return (receiveMessageOnPort(port)?.message as SqlReply | undefined) ?? null
  }

  /**
   * Swaps the filter process for a fresh one that holds the same games
   */
  private restart(): void {
    this.close()
    this.link = this.launch()

    const rows = [...this.rows] satisfies SqlRow[]
    this.link.port.postMessage({ kind: 'insert', rows } satisfies SqlCommand)
    this.backlog = Number.POSITIVE_INFINITY
  }

  /**
   * Starts a relay thread, which starts the filter process
   */
  private launch(): SqlLink {
    const signal = new Int32Array(
      new SharedArrayBuffer(SqlRelay.SLOTS * Int32Array.BYTES_PER_ELEMENT),
    )
    const channel = new MessageChannel()
    const worker = new Worker(new URL('../relay/index.ts', import.meta.url), {
      /**
       * What the relay needs
       */
      workerData: {
        /**
         * Marks the thread as the relay
         */
        role: SqlRelay.ROLE,
        /**
         * Reply counter, process id and exit flag
         */
        signal,
        /**
         * The relay's end of the channel
         */
        port: channel.port2,
        /**
         * Path of the script the filter process runs
         */
        script: fileURLToPath(new URL('../host/index.ts', import.meta.url)),
        /**
         * Column count, filter cache size and budget in ms
         */
        options: this.options,
      },
      /**
       * Moves the relay's end of the channel over
       */
      transferList: [channel.port2],
    })
    worker.unref()

    return { signal, port: channel.port1, worker }
  }
}
