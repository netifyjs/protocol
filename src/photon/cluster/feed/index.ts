import type { Courier } from '../../../scale/courier/index.ts'
import type {
  GameServerInfo,
  GameUpdate,
  MasterFeed,
} from '../../registry/index.ts'
import type { FeedHub, FeedNote, GameKey } from '../hub/index.ts'

/**
 * Picks the shard an application's Master state lives on
 * @param application id of the game
 */
export type FeedRoute = (application: string) => number

/**
 * The Masters of every shard as one Game Server sees them
 * @class
 */
export class LinkFeed implements MasterFeed {
  /**
   * Ms before a shard that missed a report is told everything again
   */
  private static readonly RETRY: number = 1000

  /**
   * Carries reports between shards
   */
  private readonly courier: Courier

  /**
   * Picks the shard an application's Master state lives on
   */
  private readonly route: FeedRoute

  /**
   * The Master on this shard, or null
   */
  private readonly hub: FeedHub | null

  /**
   * Shards that missed a report
   */
  private readonly behind: Set<number>

  /**
   * Reports the Game Server and every game again, or null
   */
  private replicator: (() => void) | null

  /**
   * The one shard reports go to right now, or null
   */
  private only: number | null

  /**
   * Catches up the shards that missed a report, or null
   */
  private retry: Timer | null

  /**
   * @param courier carries reports between shards
   * @param route picks the shard an application's Master state lives on
   * @param hub the Master on this shard, or null
   */
  public constructor(courier: Courier, route: FeedRoute, hub: FeedHub | null) {
    this.courier = courier
    this.route = route
    this.hub = hub
    this.behind = new Set<number>()
    this.replicator = null
    this.only = null
    this.retry = null

    this.courier.on('hub:hello', (_data: unknown, from: number): void => {
      this.refresh(from)
    })
  }

  /**
   * Says how the Game Server reports everything again
   * @param replicator reports the server and every game
   */
  public attach(replicator: () => void): void {
    this.replicator = replicator
  }

  /**
   * Announces the Game Server to every Master
   * @param server who's reporting
   */
  public register(server: GameServerInfo): void {
    this.everywhere('register', {
      id: server.id,
      info: server,
      update: null,
      gone: null,
    })
  }

  /**
   * Reports a new load level or state to every Master
   * @param server who's reporting
   */
  public load(server: GameServerInfo): void {
    this.everywhere('load', {
      id: server.id,
      info: server,
      update: null,
      gone: null,
    })
  }

  /**
   * Reports a game to the Master of its application
   * @param serverId who's reporting
   * @param update what changed
   */
  public update(serverId: string, update: GameUpdate): void {
    this.send(this.route(update.application), 'update', {
      id: serverId,
      info: null,
      update,
      gone: null,
    })
  }

  /**
   * Reports a game that's gone to the Master of its application
   * @param serverId who's reporting
   * @param application application the game belonged to
   * @param version version of that application
   * @param game name of the game
   */
  public remove(
    serverId: string,
    application: string,
    version: string,
    game: string,
  ): void {
    const gone: GameKey = [application, version, game]
    this.send(this.route(application), 'remove', {
      id: serverId,
      info: null,
      update: null,
      gone,
    })
  }

  /**
   * Tells every Master each game still alive has been reported again
   * @param serverId who's reporting
   */
  public replicated(serverId: string): void {
    this.everywhere('replicated', {
      id: serverId,
      info: null,
      update: null,
      gone: null,
    })
  }

  /**
   * Tells every Master the Game Server is gone
   * @param serverId who left
   */
  public unregister(serverId: string): void {
    this.everywhere('unregister', {
      id: serverId,
      info: null,
      update: null,
      gone: null,
    })
  }

  /**
   * Stops catching shards up
   */
  public shutdown(): void {
    if (this.retry !== null) clearTimeout(this.retry)
    this.retry = null
    this.replicator = null
  }

  /**
   * Reports everything again to one shard
   * @param shard who lost track
   */
  private refresh(shard: number): void {
    const replicator = this.replicator
    if (replicator === null) return

    this.behind.delete(shard)
    this.only = shard
    try {
      replicator()
    } finally {
      this.only = null
    }
  }

  /**
   * Sends a report to every shard
   * @param name which kind of report
   * @param note what to say
   */
  private everywhere(name: string, note: FeedNote): void {
    for (const shard of [this.courier.shard, ...this.courier.others]) {
      this.send(shard, name, note)
    }
  }

  /**
   * Sends a report to one shard
   * @param shard where it goes
   * @param name which kind of report
   * @param note what to say
   */
  private send(shard: number, name: string, note: FeedNote): void {
    if (this.only !== null && this.only !== shard) return
    if (shard === this.courier.shard) {
      this.deliver(name, note)
      return
    }

    if (this.courier.send(shard, `feed:${name}`, note)) return

    this.behind.add(shard)
    this.retry ??= setTimeout((): void => {
      this.retry = null
      this.catchUp()
    }, LinkFeed.RETRY)
  }

  /**
   * Reports everything again to the shards that missed something
   */
  private catchUp(): void {
    for (const shard of [...this.behind]) {
      this.refresh(shard)
    }
  }

  /**
   * Hands a report to the Master on this shard
   * @param name which kind of report
   * @param note what to say
   */
  private deliver(name: string, note: FeedNote): void {
    const hub = this.hub
    const shard = this.courier.shard
    if (hub === null) return

    if (name === 'register' && note.info !== null) {
      hub.register(shard, note.info)
    } else if (name === 'load' && note.info !== null) {
      hub.load(shard, note.info)
    } else if (name === 'update' && note.update !== null) {
      hub.update(shard, note.id, note.update)
    } else if (name === 'remove' && note.gone !== null) {
      hub.remove(shard, note.id, note.gone)
    } else if (name === 'replicated') {
      hub.replicated(shard, note.id)
    } else if (name === 'unregister') {
      hub.unregister(shard, note.id)
    }
  }
}
