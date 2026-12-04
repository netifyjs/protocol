import {
  AttributeKey,
  ByteBuf,
  ConsoleLogger,
  type Channel,
  type Logger,
} from '@netifyjs/netify'

import type { Session } from '../../../dispatch/session/index.ts'
import type { Protocol } from '../../../protocol/index.ts'
import type { Fanout } from '../../../scale/fanout/index.ts'
import { Offender } from '../../pro/counters/offender/index.ts'
import type { CounterStore } from '../../pro/counters/store/index.ts'
import { Sequence } from '../../pro/sequence/index.ts'
import { Bans } from '../ban/list/index.ts'
import { MemoryBanStore } from '../ban/memory/index.ts'
import type { BanModeId } from '../ban/record/index.ts'
import { BlueBox } from '../bluebox/gateway/index.ts'
import { Buddies } from '../buddies/index.ts'
import { Chat } from '../chat/index.ts'
import { SmartFox2XCodec } from '../codec/index.ts'
import type {
  Authenticator,
  ClusterBalancer,
  PrivilegeProfile,
  ZoneConfig,
} from '../config/index.ts'
import { Privilege, type PrivilegeId } from '../entity/privilege/index.ts'
import { Room } from '../entity/room/index.ts'
import { User } from '../entity/user/index.ts'
import { FloodFilter } from '../flood/index.ts'
import { SharedFloodFilter } from '../flood/shared/index.ts'
import { Games } from '../games/index.ts'
import type { Hall } from '../hall/index.ts'
import { LoginAttempt } from '../login/attempt/index.ts'
import { LoginVerdict } from '../login/verdict/index.ts'
import { Member } from '../member/index.ts'
import { ErrorCode } from '../packet/error/codes/index.ts'
import { SfsError } from '../packet/error/index.ts'
import { UserCountChangeEvent } from '../packet/event/count/index.ts'
import { ClientDisconnectionEvent } from '../packet/event/disconnection/index.ts'
import { UserLostEvent } from '../packet/event/lost/user/index.ts'
import type { LoginRequest } from '../packet/login/request/index.ts'
import { LoginResponse } from '../packet/login/response/index.ts'
import { BanMode } from '../packet/moderation/ban/request/index.ts'
import { LogoutResponse } from '../packet/logout/response/index.ts'
import { GenericMessageResponse } from '../packet/message/response/index.ts'
import { Proximity } from '../proximity/index.ts'
import { Rooms } from '../rooms/index.ts'
import { WebSocketBridge } from '../websocket/index.ts'
import { WordsFilter } from '../words/index.ts'

/**
 * A user who lost their connection and may still come back
 */
type Frozen = {
  /**
   * Who's away
   */
  readonly member: Member

  /**
   * Gives up on them
   */
  readonly timer: Timer
}

/**
 * One zone: its users, its rooms and the rules they play by
 * @class
 */
export class Zone {
  /**
   * Where each connection keeps whether whole frames go straight to its socket
   */
  private static readonly plain: AttributeKey<boolean> =
    new AttributeKey<boolean>('netify:protocol:x2:plain')

  /**
   * What each kind of user may do unless the config says otherwise
   */
  public static readonly defaultPrivileges: Readonly<
    Record<number, PrivilegeProfile>
  > = {
    [Privilege.GUEST]: {
      denied: [
        'CreateRoom',
        'PrivateMessage',
        'SetRoomVariables',
        'SetUserVariables',
        'ChangeRoomName',
        'ChangeRoomPassword',
        'ChangeRoomCapacity',
        'InitBuddyList',
        'AddBuddy',
        'BlockBuddy',
        'RemoveBuddy',
        'SetBuddyVariables',
        'GoOnline',
        'BuddyMessage',
        'ModeratorMessage',
        'AdminMessage',
        'KickUser',
        'BanUser',
      ],
      superUser: false,
    },
    [Privilege.STANDARD]: {
      denied: ['ModeratorMessage', 'AdminMessage', 'KickUser', 'BanUser'],
      superUser: false,
    },
    [Privilege.MODERATOR]: {
      denied: ['AdminMessage'],
      superUser: true,
    },
    [Privilege.ADMINISTRATOR]: {
      denied: [],
      superUser: true,
    },
  }

  /**
   * Name clients log in with
   */
  public readonly name: string

  /**
   * Most users online at once
   */
  public readonly maxUsers: number

  /**
   * Most rooms at once
   */
  public readonly maxRooms: number

  /**
   * Seconds a dropped user may take to reconnect
   */
  public readonly reconnectionSeconds: number

  /**
   * Seconds a user may stay silent
   */
  public readonly maxUserIdle: number

  /**
   * Shortest time between head count updates for one room, in ms
   */
  public readonly userCountInterval: number

  /**
   * Shortest room name
   */
  public readonly minRoomNameLength: number

  /**
   * Longest room name
   */
  public readonly maxRoomNameLength: number

  /**
   * Rooms one user may make per session
   */
  public readonly maxRoomsPerUser: number

  /**
   * Variables one user may hold
   */
  public readonly maxUserVariables: number

  /**
   * Variables one room may hold
   */
  public readonly maxRoomVariables: number

  /**
   * Rooms one user may be in at once
   */
  public readonly maxJoinedRooms: number

  /**
   * Every group clients may subscribe to
   */
  public readonly groups: Set<string>

  /**
   * Groups a user is subscribed to at login
   */
  public readonly defaultGroups: readonly string[]

  /**
   * Everyone logged in, by id
   */
  public readonly members: Map<number, Member>

  /**
   * Every room, by id
   */
  public readonly halls: Map<number, Hall>

  /**
   * Names and addresses that can't log in
   */
  public readonly bans: Bans

  /**
   * Finds words nobody gets to say, or null
   */
  public readonly words: WordsFilter | null

  /**
   * Counts requests per second, or null
   */
  public readonly flood: FloodFilter | null

  /**
   * The flood filter if it counts in the counter store, or null
   */
  public readonly shared: SharedFloodFilter | null

  /**
   * Where warnings and kicks are counted, or null
   */
  public readonly counters: CounterStore | null

  /**
   * Hears about stores that fail
   */
  public readonly logger: Logger

  /**
   * Sends users to game nodes, or null
   */
  public readonly cluster: ClusterBalancer | null

  /**
   * Creating, joining, leaving and changing rooms
   */
  public readonly rooms: Rooms

  /**
   * Messages between users
   */
  public readonly chat: Chat

  /**
   * Buddy lists
   */
  public readonly buddies: Buddies

  /**
   * Invitations and managed games
   */
  public readonly games: Games

  /**
   * Who sees whom in MMO rooms
   */
  public readonly proximity: Proximity

  /**
   * Hands out user ids
   */
  public readonly userIds: Sequence

  /**
   * Hands out room ids
   */
  public readonly roomIds: Sequence

  /**
   * Who server notices are signed by
   */
  public readonly server: User

  /**
   * Whether a login with no name gets a guest name
   */
  private readonly guests: boolean

  /**
   * What guest names start with
   */
  private readonly guestPrefix: string

  /**
   * Whether a second login under a name throws out the first
   */
  private readonly forceLogout: boolean

  /**
   * Checks every login, or null
   */
  private readonly authenticator: Authenticator | null

  /**
   * Privilege a named user gets
   */
  private readonly defaultPrivilege: PrivilegeId

  /**
   * What each kind of user may do, by privilege id
   */
  private readonly privileges: Readonly<Record<number, PrivilegeProfile>>

  /**
   * Everyone logged in, by name
   */
  private readonly names: Map<string, Member>

  /**
   * Every room, by name
   */
  private readonly hallNames: Map<string, Hall>

  /**
   * Users who may still reconnect, by session token
   */
  private readonly frozen: Map<string, Frozen>

  /**
   * Sends broadcasts to users on other shards, or null
   */
  private readonly fanout: Fanout | null

  /**
   * Encodes a broadcast once for everyone, or null
   */
  private readonly protocol: Protocol | null

  /**
   * @param name name clients log in with
   * @param config how the zone is set up
   * @param userIds hands out user ids
   * @param roomIds hands out room ids
   * @param fanout sends broadcasts to users on other shards, or null
   * @param protocol encodes a broadcast once for everyone, or null
   */
  private constructor(
    name: string,
    config: ZoneConfig,
    userIds: Sequence,
    roomIds: Sequence,
    fanout: Fanout | null,
    protocol: Protocol | null,
  ) {
    this.name = name
    this.fanout = fanout
    this.protocol = protocol
    this.maxUsers = config.maxUsers ?? 1000
    this.maxRooms = config.maxRooms ?? 500
    this.reconnectionSeconds = config.reconnectionSeconds ?? 0
    this.maxUserIdle = config.maxUserIdle ?? 300
    this.userCountInterval = config.userCountInterval ?? 1000
    this.minRoomNameLength = config.minRoomNameLength ?? 3
    this.maxRoomNameLength = config.maxRoomNameLength ?? 10
    this.maxRoomsPerUser = config.maxRoomsPerUser ?? 5
    this.maxUserVariables = config.maxUserVariables ?? 5
    this.maxRoomVariables = config.maxRoomVariables ?? 5
    this.maxJoinedRooms = config.maxJoinedRooms ?? 10
    this.groups = new Set<string>(config.groups ?? [Room.defaultGroup])
    this.defaultGroups = config.defaultGroups ?? [Room.defaultGroup]
    this.members = new Map<number, Member>()
    this.halls = new Map<number, Hall>()
    this.counters = config.counters ?? null
    this.logger = config.logger ?? new ConsoleLogger()
    this.bans = new Bans(
      name,
      config.bans ?? new MemoryBanStore(),
      this.logger,
      config.banOutage === 'refuse',
    )
    this.words =
      config.words === undefined ? null : new WordsFilter(config.words)
    this.shared =
      config.flood?.shared === true ? new SharedFloodFilter(config.flood) : null
    this.flood =
      this.shared ??
      (config.flood === undefined ? null : new FloodFilter(config.flood))
    if (this.shared !== null && this.counters === null) {
      throw new RangeError('Counter store is missing')
    }

    this.cluster = config.cluster ?? null
    this.userIds = userIds
    this.roomIds = roomIds
    this.server = User.of(-1, 'Server', Privilege.ADMINISTRATOR)
    this.guests = config.guests ?? true
    this.guestPrefix = config.guestPrefix ?? 'Guest#'
    this.forceLogout = config.forceLogout ?? true
    this.authenticator = config.authenticator ?? null
    this.defaultPrivilege = config.defaultPrivilege ?? Privilege.STANDARD
    this.privileges = { ...Zone.defaultPrivileges, ...config.privileges }
    this.names = new Map<string, Member>()
    this.hallNames = new Map<string, Hall>()
    this.frozen = new Map<string, Frozen>()

    for (const group of this.defaultGroups) {
      this.groups.add(group)
    }

    this.rooms = new Rooms(this)
    this.chat = new Chat(this)
    this.buddies = new Buddies(this, config.buddies ?? null)
    this.games = new Games(this)
    this.proximity = new Proximity(this)

    for (const room of config.rooms ?? []) {
      this.groups.add(room.groupId ?? Room.defaultGroup)
      this.rooms.open(room)
    }
  }

  /**
   * A zone with the rooms its config lists
   * @param name name clients log in with
   * @param config how the zone is set up
   * @param userIds hands out user ids
   * @param roomIds hands out room ids
   * @param fanout sends broadcasts to users on other shards, or null
   * @param protocol encodes a broadcast once for everyone, or null
   */
  public static of(
    name: string,
    config: ZoneConfig = {},
    userIds: Sequence = new Sequence(),
    roomIds: Sequence = new Sequence(),
    fanout: Fanout | null = null,
    protocol: Protocol | null = null,
  ): Zone {
    return new Zone(name, config, userIds, roomIds, fanout, protocol)
  }

  /**
   * An error as clients are told
   * @param code index into the client's table of error messages
   * @param params values the client puts into the message
   */
  public error(code: number, ...params: (string | number)[]): SfsError {
    return SfsError.of(code, params.map(String))
  }

  /**
   * A user by id, or null
   * @param id their user id
   */
  public find(id: number): Member | null {
    return this.members.get(id) ?? null
  }

  /**
   * A user by name, or null
   * @param name the name they play under
   */
  public named(name: string): Member | null {
    return this.names.get(name) ?? null
  }

  /**
   * A room by id, or null
   * @param id its room id
   */
  public hall(id: number): Hall | null {
    return this.halls.get(id) ?? null
  }

  /**
   * A room by name, or null
   * @param name its room name
   */
  public hallNamed(name: string): Hall | null {
    return this.hallNames.get(name) ?? null
  }

  /**
   * Adds a room to the zone's lists
   * @param hall the new room
   */
  public enlist(hall: Hall): void {
    this.halls.set(hall.id, hall)
    this.hallNames.set(hall.name, hall)
  }

  /**
   * Takes a room off the zone's lists
   * @param hall the room that's going
   */
  public delist(hall: Hall): void {
    this.halls.delete(hall.id)
    this.hallNames.delete(hall.name)
  }

  /**
   * Gives a room a new name
   * @param hall the room
   * @param name what it's called from now on
   */
  public rename(hall: Hall, name: string): void {
    this.hallNames.delete(hall.name)
    hall.room.name = name
    this.hallNames.set(name, hall)
  }

  /**
   * Everyone who follows a group's room list
   * @param group the group id
   */
  public subscribers(group: string): Member[] {
    return [...this.members.values()].filter((member: Member): boolean =>
      member.groups.has(group),
    )
  }

  /**
   * Everyone who should hear about a change to a room
   * @param hall the room
   */
  public audience(hall: Hall): Set<Member> {
    const audience = new Set<Member>(hall.members.values())
    if (hall.room.hidden) return audience

    for (const member of this.subscribers(hall.room.groupId)) {
      audience.add(member)
    }

    return audience
  }

  /**
   * Sends one packet to several users
   * @param members who gets it
   * @param packet what to send
   * @param except someone to leave out, or null
   */
  public tell(
    members: Iterable<Member>,
    packet: object,
    except: Member | null = null,
  ): void {
    const fanout = this.fanout
    if (fanout === null) {
      this.share(members, packet, except)
      return
    }

    const channels: Channel[] = []
    for (const member of members) {
      if (member === except) continue

      if (member.channel === null) member.send(packet)
      else channels.push(member.channel)
    }

    fanout.spread(channels, packet)
  }

  /**
   * Sends one packet to several users on this shard
   * @param members who gets it
   * @param packet what to send
   * @param except someone to leave out, or null
   */
  private share(
    members: Iterable<Member>,
    packet: object,
    except: Member | null,
  ): void {
    let frame: Uint8Array | null = null

    for (const member of members) {
      if (member === except) continue

      const channel = member.channel
      if (channel === null || SmartFox2XCodec.cipherOf(channel) !== null) {
        member.send(packet)
        continue
      }

      frame ??= this.frame(packet)
      if (frame === null) member.send(packet)
      else if (Zone.direct(channel)) channel.writeAndFlushEncodedSync(frame)
      else channel.writeAndFlushSync(ByteBuf.wrap(frame))
    }
  }

  /**
   * Whether whole frames go straight to a connection's socket
   * @param channel the connection
   */
  public static direct(channel: Channel): boolean {
    const known = channel.attributes.get<boolean>(Zone.plain)
    if (known !== null) return known

    const plain =
      !BlueBox.carries(channel) &&
      channel.pipeline.find<WebSocketBridge>(WebSocketBridge) === null
    channel.attributes.set<boolean>(Zone.plain, plain)

    return plain
  }

  /**
   * A packet as one frame plain connections can share, or null
   * @param packet what to send
   */
  private frame(packet: object): Uint8Array | null {
    try {
      return this.protocol?.encode(packet) ?? null
    } catch {
      return null
    }
  }

  /**
   * Lets a user's connection share the broadcasts of a room
   * @param member who came in
   * @param hall the room
   */
  public hear(member: Member, hall: Hall): void {
    if (member.channel === null) return

    this.fanout?.join(member.channel, `${this.name}:room:${String(hall.id)}`)
  }

  /**
   * Stops a user's connection sharing the broadcasts of a room
   * @param member who went out
   * @param hall the room
   */
  public unhear(member: Member, hall: Hall): void {
    if (member.channel === null) return

    this.fanout?.leave(member.channel, `${this.name}:room:${String(hall.id)}`)
  }

  /**
   * Lets a user's connection share the broadcasts of a room group
   * @param member who follows the group
   * @param group the group id
   */
  public follow(member: Member, group: string): void {
    if (member.channel === null) return

    this.fanout?.join(member.channel, `${this.name}:group:${group}`)
  }

  /**
   * Stops a user's connection sharing the broadcasts of a room group
   * @param member who stopped following
   * @param group the group id
   */
  public unfollow(member: Member, group: string): void {
    if (member.channel === null) return

    this.fanout?.leave(member.channel, `${this.name}:group:${group}`)
  }

  /**
   * Puts a returning user's new connection on everything they share
   * @param member who came back
   */
  public rejoin(member: Member): void {
    if (member.channel !== null) {
      this.fanout?.join(member.channel, `${this.name}:all`)
    }

    for (const id of member.rooms.keys()) {
      const hall = this.halls.get(id)
      if (hall !== undefined) this.hear(member, hall)
    }

    for (const group of member.groups) this.follow(member, group)
  }

  /**
   * Whether a lost user with this token may still come back here
   * @param token token of the session they lost
   */
  public holds(token: string): boolean {
    return this.frozen.has(token)
  }

  /**
   * Tells a room's group how many are inside, no more often than the interval
   * @param hall the room
   */
  public recount(hall: Hall): void {
    if (!hall.room.events.allowUserCountChange || hall.room.hidden) return
    if (hall.counting !== null) return

    const wait = hall.counted + this.userCountInterval - Date.now()
    if (wait <= 0) {
      this.count(hall)
      return
    }

    hall.counting = setTimeout((): void => {
      hall.counting = null
      if (this.halls.has(hall.id)) this.count(hall)
    }, wait)
    hall.counting.unref()
  }

  /**
   * What a kind of user may do
   * @param privilege a privilege id
   */
  public profile(privilege: PrivilegeId): PrivilegeProfile {
    return (
      this.privileges[privilege] ?? {
        denied: [],
        superUser: false,
      }
    )
  }

  /**
   * Whether a user may make a request right now
   * @param member who's asking
   * @param request name of the request
   */
  public permits(member: Member, request: string): boolean {
    if (member.leaving) return false
    if (this.profile(member.privilege).denied.includes(request)) return false
    if (this.flood === null) return true
    if (!this.flood.floods(member.counters, request)) return true

    this.flooded(member, this.flood, request)
    return false
  }

  /**
   * Who a user's offences are counted against
   * @param member who broke a rule
   */
  public offender(member: Member): Offender {
    return member.privilege === Privilege.GUEST
      ? Offender.addressed(this.name, member.address)
      : Offender.named(this.name, member.name)
  }

  /**
   * Counts a request in the counter store and says whether it's one too many
   * @param member who sent it
   * @param request name of the request
   */
  public async crowded(member: Member, request: string): Promise<boolean> {
    const limit = this.shared?.limit(request) ?? null
    const counters = this.counters
    if (limit === null || counters === null) return false

    try {
      const key = this.offender(member).counter(`flooding:rate:${request}`)

      return (await counters.hit(key, 1000)) > limit
    } catch (err) {
      this.logger.warn({ err }, 'Counter store failed')

      return false
    }
  }

  /**
   * Checks a login and lets the user into the zone
   * @param session the connection
   * @param token token the handshake gave the session
   * @param packet zone, name and password
   */
  public async login(
    session: Session<Member>,
    token: string,
    packet: LoginRequest,
  ): Promise<void> {
    const attempt = LoginAttempt.of(
      this.name,
      packet.name,
      packet.password,
      token,
      packet.params,
      session.channel.remoteAddress,
    )

    const verdict = await this.judge(attempt)
    if (verdict.error !== null) {
      session.send(LoginResponse.failure(verdict.error))
      return
    }

    const guest = (verdict.name ?? attempt.name) === ''
    const id = this.userIds.next()
    const name = guest
      ? `${this.guestPrefix}${String(id)}`
      : (verdict.name ?? attempt.name)

    const error = await this.refusal(session, name, guest)
    if (error !== null) {
      session.send(LoginResponse.failure(error))
      return
    }

    const member = Member.of(
      id,
      name,
      verdict.privilege ?? (guest ? Privilege.GUEST : this.defaultPrivilege),
      this.name,
      token,
      session.channel,
    )
    for (const group of this.defaultGroups) {
      member.groups.add(group)
    }

    this.members.set(id, member)
    this.names.set(name, member)
    session.user = member
    this.fanout?.join(session.channel, `${this.name}:all`)
    for (const group of member.groups) this.follow(member, group)

    session.send(
      LoginResponse.success(
        id,
        name,
        member.privilege,
        this.name,
        this.rooms.listing(member.groups),
        this.reconnectionSeconds,
        verdict.data,
      ),
    )
  }

  /**
   * Takes a user out of the zone and tells them so
   * @param session the connection
   * @param member who's logging out
   */
  public logout(session: Session<Member>, member: Member): void {
    this.depart(member)
    session.user = null
    session.send(LogoutResponse.of(this.name))
  }

  /**
   * Deals with a user whose connection closed
   * @param member who went away
   * @param resumable whether their transport can reconnect
   */
  public lose(member: Member, resumable = true): void {
    member.channel = null

    const seconds = this.reconnectionSeconds
    if (seconds <= 0 || !resumable || member.manual || member.leaving) {
      this.depart(member)
      return
    }

    const timer = setTimeout((): void => {
      this.frozen.delete(member.token)
      this.depart(member)
    }, seconds * 1000)
    timer.unref()

    this.frozen.set(member.token, { member, timer })
  }

  /**
   * Takes back a user who reconnected in time, or null
   * @param token token of the session they lost
   */
  public thaw(token: string): Member | null {
    const frozen = this.frozen.get(token)
    if (frozen === undefined) return null

    clearTimeout(frozen.timer)
    this.frozen.delete(token)

    return frozen.member
  }

  /**
   * Warns a user and throws them out after a delay
   * @param member who's going
   * @param message what they're told first
   * @param delaySeconds how long they get to read it
   * @param moderator who did it, null for the server
   */
  public kick(
    member: Member,
    message: string,
    delaySeconds = 5,
    moderator: Member | null = null,
  ): void {
    this.expel(member, message, delaySeconds, moderator, false)
  }

  /**
   * Warns a user, throws them out after a delay and keeps them out
   * @param member who's going
   * @param message what they're told first
   * @param mode what the ban is tied to
   * @param delaySeconds how long they get to read it
   * @param minutes how long the ban lasts
   * @param moderator who did it, null for the server
   */
  public async ban(
    member: Member,
    message: string,
    mode: BanModeId = BanMode.BY_NAME,
    delaySeconds = 5,
    minutes = 1440,
    moderator: Member | null = null,
  ): Promise<void> {
    if (member.leaving) return

    this.expel(member, message, delaySeconds, moderator, true)
    await this.bans.add(
      mode,
      mode === BanMode.BY_NAME ? member.name : member.address,
      minutes * 60_000,
      message,
    )
  }

  /**
   * Tells a user why they're cut off and hangs up
   * @param member who's going
   * @param event the reason as clients are told
   */
  public disconnect(member: Member, event: ClientDisconnectionEvent): void {
    member.leaving = true

    const channel = member.channel
    if (channel === null) {
      const frozen = this.thaw(member.token)
      if (frozen !== null) this.depart(member)
      return
    }

    channel.writeAndFlushSync(event)
    void channel.close()
  }

  /**
   * Removes a user from every room and from the zone
   * @param member who's gone
   */
  public depart(member: Member): void {
    if (!this.members.delete(member.id)) return

    this.names.delete(member.name)
    if (member.channel !== null) this.fanout?.forget(member.channel)

    const witnesses = new Set<Member>()
    for (const id of [...member.rooms.keys()]) {
      const hall = this.halls.get(id)
      if (hall === undefined) continue

      for (const witness of this.rooms.witnesses(member, hall)) {
        witnesses.add(witness)
      }

      this.rooms.release(member, hall)
    }

    this.tell(witnesses, UserLostEvent.of(member.id), member)
    this.buddies.leave(member)
    this.games.forget(member)
    this.rooms.orphan(member)
  }

  /**
   * Deals with a request the flood filter dropped
   * @param member who sent it
   * @param flood the zone's flood filter
   * @param request name of the request
   */
  private flooded(member: Member, flood: FloodFilter, request: string): void {
    if (this.shared?.waiting === true) return

    if (flood.logFloodingAttempts) {
      this.logger.warn({ user: member.name, request }, 'Request was dropped')
    }

    if (this.counters !== null) {
      void this.attempted(member, flood, this.counters)
      return
    }

    member.attempts += 1
    if (member.attempts >= flood.maxFloodingAttempts) this.outlaw(member, flood)
  }

  /**
   * Counts a dropped request in the counter store
   * @param member who sent it
   * @param flood the zone's flood filter
   * @param counters where dropped requests are counted
   */
  private async attempted(
    member: Member,
    flood: FloodFilter,
    counters: CounterStore,
  ): Promise<void> {
    const key = this.offender(member).counter('flooding:attempts')

    let attempts: number
    try {
      attempts = await counters.hit(key, flood.banMinutes * 60_000)
      if (attempts >= flood.maxFloodingAttempts) await counters.clear(key)
    } catch (err) {
      this.logger.warn({ err }, 'Counter store failed')
      member.attempts += 1
      attempts = member.attempts
    }

    if (attempts >= flood.maxFloodingAttempts) this.outlaw(member, flood)
  }

  /**
   * Bans a user who flooded once too often
   * @param member who flooded
   * @param flood the zone's flood filter
   */
  private outlaw(member: Member, flood: FloodFilter): void {
    void this.ban(
      member,
      flood.banMessage,
      flood.banMode,
      flood.delaySeconds,
      flood.banMinutes,
    )
  }

  /**
   * Sends one head count
   * @param hall the room
   */
  private count(hall: Hall): void {
    hall.counted = Date.now()
    this.tell(
      this.subscribers(hall.room.groupId),
      UserCountChangeEvent.of(
        hall.id,
        hall.room.userCount,
        hall.room.spectatorCount,
      ),
    )
  }

  /**
   * Asks the game what it makes of a login
   * @param attempt what the client sent
   */
  private async judge(attempt: LoginAttempt): Promise<LoginVerdict> {
    if (this.authenticator === null) return LoginVerdict.accept()

    return this.authenticator(attempt)
  }

  /**
   * Why a login can't go ahead, or null
   * @param session the connection
   * @param name name the user would play under
   * @param guest whether they came without a name
   */
  private async refusal(
    session: Session<Member>,
    name: string,
    guest: boolean,
  ): Promise<SfsError | null> {
    const address = session.channel.remoteAddress

    if (session.user !== null) {
      return this.error(ErrorCode.LOGIN_ALREADY_LOGGED, name, this.name)
    }

    if (guest && !this.guests) {
      return this.error(ErrorCode.LOGIN_GUEST_NOT_ALLOWED, this.name)
    }

    const barred = await this.bans.addressed(address)
    if (barred === 'unreachable') {
      return this.error(ErrorCode.LOGIN_INACTIVE_ZONE, this.name)
    }

    if (barred !== null) return this.error(ErrorCode.LOGIN_BANNED_IP, address)

    const listed = await this.bans.named(name)
    if (listed === 'unreachable') {
      return this.error(ErrorCode.LOGIN_INACTIVE_ZONE, this.name)
    }

    if (listed !== null) return this.error(ErrorCode.LOGIN_BANNED_USER, name)

    const filtered =
      this.words?.names === true && !guest ? this.words.apply(name) : null
    if (filtered !== null && filtered.found.length > 0) {
      return this.error(
        ErrorCode.LOGIN_NAME_CONTAINS_BAD_WORDS,
        name,
        filtered.text ?? '',
      )
    }

    if (this.members.size >= this.maxUsers) {
      return this.error(ErrorCode.LOGIN_ZONE_FULL, this.name)
    }

    const twin = this.names.get(name)
    if (twin === undefined) return null
    if (!this.forceLogout) {
      return this.error(ErrorCode.LOGIN_ALREADY_LOGGED, name, this.name)
    }

    twin.leaving = true
    const channel = twin.channel
    this.thaw(twin.token)
    this.depart(twin)
    if (channel !== null) void channel.close()

    return null
  }

  /**
   * Warns a user and schedules the hang up
   * @param member who's going
   * @param message what they're told first
   * @param delaySeconds how long they get to read it
   * @param moderator who did it, null for the server
   * @param banned whether it's a ban
   */
  private expel(
    member: Member,
    message: string,
    delaySeconds: number,
    moderator: Member | null,
    banned: boolean,
  ): void {
    if (member.leaving) return

    member.leaving = true
    member.send(
      GenericMessageResponse.moderatorMessage(
        moderator === null ? this.server : moderator.view(),
        message,
      ),
    )

    const timer = setTimeout(
      (): void => {
        this.disconnect(
          member,
          banned
            ? ClientDisconnectionEvent.ban()
            : ClientDisconnectionEvent.kick(),
        )
      },
      Math.max(0, delaySeconds) * 1000,
    )
    timer.unref()
  }
}
