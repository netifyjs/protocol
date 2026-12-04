import type { Courier } from '../../../scale/courier/index.ts'
import type {
  GameServerInfo,
  GameUpdate,
  MasterFeed,
} from '../../registry/index.ts'
import { Timers } from '../../timers/index.ts'

/**
 * A game as the reports about it name it
 */
export type GameKey = readonly [
  application: string,
  version: string,
  game: string,
]

/**
 * A report as it crosses the link
 */
export type FeedNote = {
  /**
   * Id the Game Server reports under
   */
  readonly id: string

  /**
   * What the server says about itself, or null
   */
  readonly info: GameServerInfo | null

  /**
   * What changed about a game, or null
   */
  readonly update: GameUpdate | null

  /**
   * A game that's gone, or null
   */
  readonly gone: GameKey | null
}

/**
 * One shard reporting under a Game Server id
 */
type Member = {
  /**
   * What it said about itself last
   */
  info: GameServerInfo

  /**
   * Whether its shard can be reached
   */
  alive: boolean

  /**
   * Games it reported
   */
  readonly games: Map<string, GameKey>

  /**
   * Games it has to report again, or null
   */
  pending: Set<string> | null

  /**
   * Forgets its games after a while, or null
   */
  removal: Timer | null
}

/**
 * Every shard reporting under one Game Server id
 */
type Group = {
  /**
   * Id the Master knows them by
   */
  readonly id: string

  /**
   * Members by shard
   */
  readonly members: Map<number, Member>

  /**
   * Whether the Master counts the server as connected
   */
  registered: boolean

  /**
   * Whether the Master waits for every game to be reported again
   */
  expecting: boolean
}

/**
 * Merges the reports of Game Server shards for one Master
 * @class
 */
export class FeedHub {
  /**
   * The Master on this shard
   */
  private readonly master: MasterFeed

  /**
   * Carries reports between shards
   */
  private readonly courier: Courier

  /**
   * Time a lost shard keeps its games in ms
   */
  private readonly contextTtl: number

  /**
   * Holds the waits for lost shards
   */
  private readonly timers: Timers

  /**
   * Game Servers by id
   */
  private readonly groups: Map<string, Group>

  /**
   * Bound for the link's watcher list
   */
  private readonly lost: (shard: number) => void

  /**
   * @param master the Master on this shard
   * @param courier carries reports between shards
   * @param contextTtl time a lost shard keeps its games in ms
   */
  public constructor(master: MasterFeed, courier: Courier, contextTtl: number) {
    this.master = master
    this.courier = courier
    this.contextTtl = contextTtl
    this.timers = new Timers()
    this.groups = new Map<string, Group>()
    this.lost = (shard: number): void => {
      this.abandon(shard)
    }

    this.courier
      .on('feed:register', (data: unknown, from: number): void => {
        const note = data as FeedNote
        if (note.info === null) return

        this.courier.tell(from, 'hub:known', null)
        this.register(from, note.info)
      })
      .on('feed:load', (data: unknown, from: number): void => {
        const note = data as FeedNote
        if (note.info !== null) this.load(from, note.info)
      })
      .on('feed:update', (data: unknown, from: number): void => {
        const note = data as FeedNote
        if (note.update !== null) this.update(from, note.id, note.update)
      })
      .on('feed:remove', (data: unknown, from: number): void => {
        const note = data as FeedNote
        if (note.gone !== null) this.remove(from, note.id, note.gone)
      })
      .on('feed:replicated', (data: unknown, from: number): void => {
        this.replicated(from, (data as FeedNote).id)
      })
      .on('feed:unregister', (data: unknown, from: number): void => {
        this.unregister(from, (data as FeedNote).id)
      })
      .watch(this.lost)
  }

  /**
   * One text for a game
   * @param key application, version and name
   */
  private static text(key: GameKey): string {
    return key.join('\n')
  }

  /**
   * Asks every other shard to report its Game Server again
   */
  public greet(): void {
    for (const shard of this.courier.others) {
      this.courier.tell(shard, 'hub:hello', null)
    }
  }

  /**
   * Announces a shard's Game Server
   * @param shard who's reporting
   * @param info what the server says about itself
   */
  public register(shard: number, info: GameServerInfo): void {
    const group = this.groups.get(info.id) ?? {
      id: info.id,
      members: new Map<number, Member>(),
      registered: false,
      expecting: false,
    }
    const known = group.members.get(shard)
    const member = known ?? {
      info,
      alive: true,
      games: new Map<string, GameKey>(),
      pending: null,
      removal: null,
    }

    this.groups.set(info.id, group)
    group.members.set(shard, member)
    this.timers.cancel(member.removal)
    member.removal = null
    member.info = info
    member.alive = true
    if (known !== undefined)
      member.pending = new Set<string>(member.games.keys())

    if (group.registered) {
      this.master.load(this.merged(group, info))
      return
    }

    group.registered = true
    group.expecting = group.members.size > 1 || known !== undefined
    this.master.register(this.merged(group, info))
  }

  /**
   * Passes on a shard's load
   * @param shard who's reporting
   * @param info what the server says about itself
   */
  public load(shard: number, info: GameServerInfo): void {
    const member = this.groups.get(info.id)?.members.get(shard)
    if (member?.alive !== true) {
      this.register(shard, info)
      return
    }

    const group = this.groups.get(info.id)
    member.info = info
    if (group !== undefined) this.master.load(this.merged(group, info))
  }

  /**
   * Passes on a report about a game
   * @param shard who's reporting
   * @param id id the Game Server reports under
   * @param update what changed
   */
  public update(shard: number, id: string, update: GameUpdate): void {
    const member = this.groups.get(id)?.members.get(shard)
    if (member === undefined) return

    const key: GameKey = [update.application, update.version, update.game]
    const text = FeedHub.text(key)
    member.games.set(text, key)
    member.pending?.delete(text)
    this.master.update(id, update)
  }

  /**
   * Passes on that a game is gone
   * @param shard who's reporting
   * @param id id the Game Server reports under
   * @param key application, version and name
   */
  public remove(shard: number, id: string, key: GameKey): void {
    const member = this.groups.get(id)?.members.get(shard)
    const text = FeedHub.text(key)

    member?.games.delete(text)
    member?.pending?.delete(text)
    this.master.remove(id, ...key)
  }

  /**
   * Forgets the games a shard didn't report again
   * @param shard who's reporting
   * @param id id the Game Server reports under
   */
  public replicated(shard: number, id: string): void {
    const group = this.groups.get(id)
    const member = group?.members.get(shard)
    if (group === undefined || member === undefined) return

    for (const text of member.pending ?? []) {
      const key = member.games.get(text)
      member.games.delete(text)
      if (key !== undefined) this.master.remove(id, ...key)
    }

    member.pending = null
    if (!group.expecting) return

    group.expecting = false
    for (const [other, away] of [...group.members]) {
      if (away.alive) continue

      this.timers.cancel(away.removal)
      group.members.delete(other)
    }

    this.master.replicated(id)
  }

  /**
   * Notes that a shard's Game Server stopped
   * @param shard who's reporting
   * @param id id the Game Server reports under
   */
  public unregister(shard: number, id: string): void {
    const group = this.groups.get(id)
    const member = group?.members.get(shard)
    if (group === undefined || member === undefined) return

    this.part(group, shard, member)
  }

  /**
   * Stops every wait and stops listening to the link
   */
  public shutdown(): void {
    this.courier.unwatch(this.lost)
    this.timers.shutdown()
  }

  /**
   * Counts a shard's Game Server as gone and starts its grace period
   * @param group every shard under its id
   * @param shard which shard
   * @param member what's known about it
   */
  private part(group: Group, shard: number, member: Member): void {
    if (!member.alive) return

    member.alive = false
    member.pending = null
    this.timers.cancel(member.removal)
    member.removal = this.timers.after(this.contextTtl, (): void => {
      member.removal = null
      this.expire(group, shard, member)
    })

    const base = this.base(group)
    if (base !== null) {
      this.master.load(this.merged(group, base))
      return
    }

    group.registered = false
    this.master.unregister(group.id)
  }

  /**
   * Forgets a shard that stayed away and the games it had
   * @param group every shard under its id
   * @param shard which shard
   * @param member what's known about it
   */
  private expire(group: Group, shard: number, member: Member): void {
    if (group.members.get(shard) !== member) return

    group.members.delete(shard)
    if (group.members.size === 0) this.groups.delete(group.id)
    if (!group.registered) return

    for (const key of member.games.values()) {
      this.master.remove(group.id, ...key)
    }
  }

  /**
   * Counts every Game Server of a shard that dropped as gone
   * @param shard the one that dropped
   */
  private abandon(shard: number): void {
    for (const group of [...this.groups.values()]) {
      const member = group.members.get(shard)
      if (member !== undefined) this.part(group, shard, member)
    }
  }

  /**
   * The first member that can be reached, or null
   * @param group every shard under one id
   */
  private base(group: Group): GameServerInfo | null {
    const shards = [...group.members.keys()].sort(
      (first: number, second: number): number => first - second,
    )
    for (const shard of shards) {
      const member = group.members.get(shard)
      if (member?.alive === true) return member.info
    }

    return null
  }

  /**
   * What the Master hears about every shard under one id together
   * @param group every shard under one id
   * @param fallback what to say with nobody reachable
   */
  private merged(group: Group, fallback: GameServerInfo): GameServerInfo {
    const alive = [...group.members.values()].filter(
      (member: Member): boolean => member.alive,
    )
    const base = this.base(group) ?? fallback
    if (alive.length < 2) return base

    let level = 0
    let peers = 0
    let games = 0
    for (const member of alive) {
      level += member.info.loadLevel
      peers += member.info.peerCount ?? 0
      games += member.info.gameCount ?? 0
    }

    return {
      ...base,
      loadLevel: Math.round(level / alive.length),
      peerCount: peers,
      gameCount: games,
    }
  }
}
