import { channel } from 'node:diagnostics_channel'

import type { ProtocolServer } from '../server/service/index.ts'
import type { Session } from '../session/client/session/index.ts'
import type { SyncWorld } from '../sync/world/service/index.ts'

/**
 * A player on their way between two shards
 */
export type PlayerMove = {
  /**
   * Whether they left this shard or arrived on it
   */
  readonly direction: 'out' | 'in'

  /**
   * The player here
   */
  readonly session: Session

  /**
   * Ticket both shards know them by
   */
  readonly token: string

  /**
   * Shard at the other end
   */
  readonly shard: number
}

/**
 * Tells tools about servers, worlds and players on the move
 * @class
 */
export class News {
  /**
   * Hears about worlds
   */
  private static readonly worlds: ReturnType<typeof channel> =
    channel('netifyjs:world')

  /**
   * Hears about servers
   */
  private static readonly servers: ReturnType<typeof channel> =
    channel('netifyjs:server')

  /**
   * Hears about players changing shards
   */
  private static readonly moves: ReturnType<typeof channel> =
    channel('netifyjs:move')

  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Tells everyone about a world
   * @param world the world
   */
  public static world(world: SyncWorld): void {
    if (News.worlds.hasSubscribers) News.worlds.publish(world)
  }

  /**
   * Tells everyone about a server
   * @param server the server
   */
  public static server<U>(server: ProtocolServer<U>): void {
    if (News.servers.hasSubscribers) News.servers.publish(server)
  }

  /**
   * Tells everyone about a player who left for another shard
   * @param session the player
   * @param shard where they're going
   * @param token ticket they carry
   */
  public static left<U>(
    session: Session<U>,
    shard: number,
    token: string,
  ): void {
    if (!News.moves.hasSubscribers) return

    News.moves.publish({ direction: 'out', session, shard, token })
  }

  /**
   * Tells everyone about a player who came from another shard
   * @param session the player
   * @param token ticket they carried
   */
  public static arrived<U>(session: Session<U>, token: string): void {
    if (!News.moves.hasSubscribers) return

    const shard = Number.parseInt(token, 10)
    News.moves.publish({ direction: 'in', session, shard, token })
  }
}
