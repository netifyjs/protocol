import {
  NoHandlerError,
  type RuntimeTimeout,
  type ShardLink,
} from '@netifyjs/netify'

import type { SyncTarget } from '../target/index.ts'

/**
 * Swaps snapshots with every other shard and retries the ones that fail
 * @class
 */
export class ShardSync<R> {
  /**
   * Pause before asking a shard again, in ms
   */
  private static readonly retryDelay: number = 1000

  /**
   * Shards whose state isn't known yet
   */
  public readonly unsynced: Set<number>

  /**
   * Connection to the other shards
   */
  private readonly link: ShardLink

  /**
   * Topic snapshots are swapped on
   */
  private readonly topic: string

  /**
   * State being kept in step
   */
  private readonly target: SyncTarget<R>

  /**
   * Shards to ask again
   */
  private readonly owed: Set<number>

  /**
   * Forgets a shard that dropped messages
   */
  private readonly lost: (shard: number) => void

  /**
   * Swaps snapshots with a new shard
   */
  private readonly joined: (shard: number) => void

  /**
   * Forgets a shard that left
   */
  private readonly left: (shard: number) => void

  /**
   * Next retry, or null
   */
  private timer: RuntimeTimeout | null

  /**
   * Whether syncing has stopped
   */
  private closed: boolean

  /**
   * @param link connection to the other shards
   * @param topic topic snapshots are swapped on
   * @param target state being kept in step
   */
  public constructor(link: ShardLink, topic: string, target: SyncTarget<R>) {
    this.link = link
    this.topic = topic
    this.target = target
    this.unsynced = new Set<number>()
    this.owed = new Set<number>()
    this.timer = null
    this.closed = false
    this.lost = (shard: number): void => {
      if (this.closed || shard === link.id) return

      target.forget(shard)
      if (link.members.has(shard)) this.unsynced.add(shard)
      this.owe(shard)
    }
    this.joined = (shard: number): void => {
      if (!this.accepts(shard)) return

      if (!target.knows(shard)) this.unsynced.add(shard)
      this.ask(shard)
    }
    this.left = (shard: number): void => {
      if (this.closed) return

      target.forget(shard)
      this.unsynced.delete(shard)
      this.owed.delete(shard)
    }
  }

  /**
   * Whether anything can be sent
   */
  public get live(): boolean {
    return !this.closed && this.link.isOpen
  }

  /**
   * Whether there's another shard to tell
   */
  public get hasPeers(): boolean {
    return this.live && this.link.members.count >= 2
  }

  /**
   * Whether a shard is another current member
   * @param shard remote shard id
   */
  public accepts(shard: number): boolean {
    return (
      !this.closed && shard !== this.link.id && this.link.members.has(shard)
    )
  }

  /**
   * Follows membership and asks every shard already there
   */
  public start(): void {
    this.link.events.on('lost', this.lost)
    this.link.events.on('join', this.joined)
    this.link.events.on('leave', this.left)

    for (const shard of this.link.members.ids) this.joined(shard)
  }

  /**
   * Stops following membership
   */
  public close(): void {
    this.closed = true
    if (this.timer !== null) clearTimeout(this.timer)

    this.timer = null
    this.link.events.off('lost', this.lost)
    this.link.events.off('join', this.joined)
    this.link.events.off('leave', this.left)

    this.unsynced.clear()
    this.owed.clear()
  }

  /**
   * Swaps snapshots with one shard
   * @param shard remote shard id
   */
  private ask(shard: number): void {
    if (!this.live || !this.accepts(shard)) return

    this.link
      .request<R>(shard, this.topic, this.target.snapshot())
      .then((reply: R): void => {
        if (!this.closed) this.target.accept(shard, reply)
      })
      .catch((error: unknown): void => {
        if (this.closed) return
        if (error instanceof NoHandlerError) {
          this.unsynced.delete(shard)
          return
        }

        this.owe(shard)
      })
  }

  /**
   * Puts a shard down for another try
   * @param shard remote shard id
   */
  private owe(shard: number): void {
    if (!this.live || !this.accepts(shard)) return

    this.owed.add(shard)
    if (this.timer !== null) return

    this.timer = setTimeout((): void => {
      this.timer = null
      this.retry()
    }, ShardSync.retryDelay)
    this.timer.unref()
  }

  /**
   * Asks every shard still owed
   */
  private retry(): void {
    if (!this.live) return

    const owed = [...this.owed]
    this.owed.clear()
    for (const shard of owed) this.ask(shard)
  }
}
