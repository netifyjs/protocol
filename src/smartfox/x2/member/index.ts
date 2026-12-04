import type { Channel } from '@netifyjs/netify'

import type { PrivilegeId } from '../entity/privilege/index.ts'
import { User } from '../entity/user/index.ts'
import type { UserVariable } from '../entity/variable/user/index.ts'
import type { Vec3D } from '../entity/vector/index.ts'
import type { FloodCounter } from '../flood/index.ts'

/**
 * A logged in user as the server keeps them
 * @class
 */
export class Member {
  /**
   * Most packets kept for a user who's reconnecting
   */
  private static readonly backlogLimit: number = 512

  /**
   * Their id for this session
   */
  public readonly id: number

  /**
   * The name they play under
   */
  public readonly name: string

  /**
   * Zone they logged into
   */
  public readonly zone: string

  /**
   * Where they connected from
   */
  public readonly address: string

  /**
   * What they're allowed to do
   */
  public privilege: PrivilegeId

  /**
   * Token that names their session
   */
  public token: string

  /**
   * Their connection, null while they're reconnecting
   */
  public channel: Channel | null

  /**
   * Their user variables by name
   */
  public readonly variables: Map<string, UserVariable>

  /**
   * Their seat in each room they're in, by room id
   */
  public readonly rooms: Map<number, number>

  /**
   * Room they joined most recently, or null
   */
  public lastJoined: number | null

  /**
   * Groups whose room lists they follow
   */
  public readonly groups: Set<string>

  /**
   * Rooms they made this session
   */
  public created: number

  /**
   * Where they stand in each MMO room, by room id
   */
  public readonly positions: Map<number, Vec3D>

  /**
   * Ids of the users they can see in each MMO room
   */
  public readonly nearby: Map<number, Set<number>>

  /**
   * Ids of the items they can see in each MMO room
   */
  public readonly items: Map<number, Set<number>>

  /**
   * Timers that take them out of MMO rooms they never placed themselves in
   */
  public readonly limbo: Map<number, Timer>

  /**
   * Their request counts for the flood filter
   */
  public readonly counters: Map<string, FloodCounter>

  /**
   * Requests of theirs the flood filter dropped
   */
  public attempts: number

  /**
   * Warnings the words filter gave them
   */
  public warnings: number

  /**
   * Whether a kick or ban is already on its way
   */
  public leaving: boolean

  /**
   * Whether they asked to go, which rules out reconnecting
   */
  public manual: boolean

  /**
   * Bytes their connection had read at the last idle check
   */
  public heard: number

  /**
   * Clock time they were last heard from, in ms
   */
  public heardAt: number

  /**
   * Anything the game wants to keep with them
   */
  public readonly properties: Map<string, unknown>

  /**
   * Packets waiting for them to reconnect
   */
  private readonly backlog: object[]

  /**
   * @param id their id for this session
   * @param name the name they play under
   * @param privilege what they're allowed to do
   * @param zone zone they logged into
   * @param token token that names their session
   * @param channel their connection
   */
  private constructor(
    id: number,
    name: string,
    privilege: PrivilegeId,
    zone: string,
    token: string,
    channel: Channel,
  ) {
    this.id = id
    this.name = name
    this.zone = zone
    this.address = channel.remoteAddress
    this.privilege = privilege
    this.token = token
    this.channel = channel
    this.variables = new Map<string, UserVariable>()
    this.rooms = new Map<number, number>()
    this.lastJoined = null
    this.groups = new Set<string>()
    this.created = 0
    this.positions = new Map<number, Vec3D>()
    this.nearby = new Map<number, Set<number>>()
    this.items = new Map<number, Set<number>>()
    this.limbo = new Map<number, Timer>()
    this.counters = new Map<string, FloodCounter>()
    this.attempts = 0
    this.warnings = 0
    this.leaving = false
    this.manual = false
    this.heard = channel.bytesRead
    this.heardAt = Date.now()
    this.properties = new Map<string, unknown>()
    this.backlog = []
  }

  /**
   * Someone who just logged in
   * @param id their id for this session
   * @param name the name they play under
   * @param privilege what they're allowed to do
   * @param zone zone they logged into
   * @param token token that names their session
   * @param channel their connection
   */
  public static of(
    id: number,
    name: string,
    privilege: PrivilegeId,
    zone: string,
    token: string,
    channel: Channel,
  ): Member {
    return new Member(id, name, privilege, zone, token, channel)
  }

  /**
   * Whether their connection is gone for now
   */
  public get frozen(): boolean {
    return this.channel === null
  }

  /**
   * Sends them a packet, or keeps it for their return
   * @param packet what to send
   */
  public send(packet: object): void {
    if (this.channel !== null) {
      this.channel.writeAndFlushSync(packet)
      return
    }

    if (this.backlog.length < Member.backlogLimit) this.backlog.push(packet)
  }

  /**
   * Gives them a new connection and sends what they missed
   * @param channel the connection they came back on
   * @param token token that names their new session
   */
  public resume(channel: Channel, token: string): void {
    this.channel = channel
    this.token = token

    for (const packet of this.backlog.splice(0)) {
      channel.writeSync(packet)
    }

    void channel.flush()
  }

  /**
   * How others see them
   * @param playerId their seat in the room the message is about
   * @param everything whether variables only they may see are included
   */
  public view(playerId = 0, everything = false): User {
    const user = User.of(this.id, this.name, this.privilege)

    user.playerId = playerId
    for (const variable of this.variables.values()) {
      if (everything || !variable.hidden) {
        user.variables.set(variable.name, variable)
      }
    }

    return user
  }
}
