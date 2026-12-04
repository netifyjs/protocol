import { ByteBuf } from '@netifyjs/netify'
import type { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { Protocol18 } from '../../binary/v18/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import type { GameUpdate, MasterFeed } from '../../registry/index.ts'

/**
 * What every report about a game starts from
 */
export type GameSummary = Pick<
  GameUpdate,
  | 'application'
  | 'version'
  | 'game'
  | 'lobby'
  | 'lobbyType'
  | 'actorCount'
  | 'inactiveCount'
>

/**
 * What one report adds to the summary
 */
export type GameChanges = Partial<Omit<GameUpdate, keyof GameSummary>>

/**
 * Tells the Master what happens to the games of one Game Server
 * @class
 */
export class Herald {
  /**
   * The Master
   */
  private readonly feed: MasterFeed

  /**
   * Id the Master knows the server by
   */
  private readonly serverId: string

  /**
   * Writes the values the Master reads
   */
  private readonly serialiser: Protocol18

  /**
   * @param feed the Master
   * @param serverId id the Master knows the server by
   */
  public constructor(feed: MasterFeed, serverId: string) {
    this.feed = feed
    this.serverId = serverId
    this.serialiser = new Protocol18()
  }

  /**
   * Reports a game that was created or changed
   * @param summary which game and how full it is
   * @param changes what's new
   */
  public update(summary: GameSummary, changes: GameChanges): void {
    const update: GameUpdate = {
      ...summary,
      reinitialize: false,
      newUsers: [],
      removedUsers: [],
      inactiveUsers: [],
      failedToAdd: [],
      excludedUsers: [],
      expectedUsers: null,
      maxPlayers: null,
      isOpen: null,
      isVisible: null,
      isPersistent: null,
      checkUserIdOnJoin: null,
      propertyFilter: null,
      properties: null,
      ...changes,
    }

    this.feed.update(this.serverId, update)
  }

  /**
   * Reports a game that's gone
   * @param application application the game belonged to
   * @param version version of that application
   * @param game name of the game
   */
  public remove(application: string, version: string, game: string): void {
    this.feed.remove(this.serverId, application, version, game)
  }

  /**
   * Property keys as the bytes the Master reads
   * @param keys keys lobbies show
   */
  public filter(keys: readonly PhotonValue[]): Uint8Array {
    return this.bytes(PhotonValue.objects(keys))
  }

  /**
   * Properties as the bytes the Master reads
   * @param table properties lobbies show
   */
  public properties(table: PhotonHashtable): Uint8Array {
    return this.bytes(PhotonValue.hashtable(table))
  }

  /**
   * One value in GpBinary 1.8
   * @param value what to write
   */
  private bytes(value: PhotonValue): Uint8Array {
    const buffer = ByteBuf.allocate(256)
    this.serialiser.writeValue(value, buffer)

    return buffer.readBytes(buffer.readableBytes)
  }
}
