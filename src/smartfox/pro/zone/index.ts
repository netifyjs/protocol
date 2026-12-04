import {
  AttributeKey,
  ChannelGroup,
  ConsoleLogger,
  type Channel,
  type Logger,
} from '@netifyjs/netify'

import type { Session } from '../../../dispatch/session/index.ts'
import type { Fanout } from '../../../scale/fanout/index.ts'
import type { Protocol } from '../../../protocol/index.ts'
import { Bans } from '../bans/list/index.ts'
import { MemoryBanStore } from '../bans/memory/index.ts'
import { MemoryBuddyStore } from '../buddies/memory/index.ts'
import { BuddyRoster } from '../buddies/roster/index.ts'
import { Claims } from '../claims/index.ts'
import { Offender } from '../counters/offender/index.ts'
import type { CounterStore } from '../counters/store/index.ts'
import type { Escalation } from '../escalation/index.ts'
import { WordFilter } from '../filter/index.ts'
import { FloodGuard } from '../flood/index.ts'
import type { LoginAttempt } from '../login/attempt/index.ts'
import type { Authenticator } from '../login/authenticator/index.ts'
import { LoginVerdict } from '../login/verdict/index.ts'
import { defaultMessages, type ZoneMessages } from '../messages/index.ts'
import type { Penalty } from '../penalty/index.ts'
import type { ZoneLimits, ZoneOptions } from '../options/index.ts'
import { AdminMessage } from '../packet/chat/admin/index.ts'
import { RoomAdded } from '../packet/create/added/index.ts'
import { RoomDeleted } from '../packet/create/deleted/index.ts'
import type { RoomSettings } from '../packet/create/request/index.ts'
import { JoinAccepted } from '../packet/join/accepted/index.ts'
import { UserCount } from '../packet/presence/count/index.ts'
import { UserEntered } from '../packet/presence/entered/index.ts'
import { UserLeft } from '../packet/presence/left/index.ts'
import { RoomVariablesUpdate } from '../packet/variables/room/update/index.ts'
import { Room } from '../room/index.ts'
import { Sequence } from '../sequence/index.ts'
import { User } from '../user/index.ts'
import type { VariableValue } from '../variable/index.ts'

/**
 * Users, rooms and everything SmartFoxServer does between them
 * @class
 */
export class Zone {
  /**
   * Where each connection keeps the zone it logged into
   */
  private static readonly key: AttributeKey<Zone> = new AttributeKey<Zone>(
    'netify:protocol:smartfox:zone',
  )

  /**
   * Zone name clients log into
   */
  public readonly name: string

  /**
   * Every text clients are sent
   */
  public readonly messages: ZoneMessages

  /**
   * Caps on what one user can do
   */
  public readonly limits: Required<ZoneLimits>

  /**
   * Every open room by id
   */
  public readonly rooms: Map<number, Room>

  /**
   * Everyone online by id
   */
  public readonly users: Map<number, User>

  /**
   * Names and addresses that can't log in
   */
  public readonly bans: Bans

  /**
   * Buddy lists of everyone online
   */
  public readonly buddies: BuddyRoster

  /**
   * Who owns each room variable
   */
  public readonly claims: Claims

  /**
   * Decides who gets in
   */
  public readonly authenticator: Authenticator

  /**
   * Hides unwanted words in chat, or null
   */
  public readonly filter: WordFilter | null

  /**
   * Stops users from spamming chat, or null
   */
  public readonly flood: FloodGuard | null

  /**
   * Hears about stores that fail
   */
  public readonly logger: Logger

  /**
   * Turns packets into bytes for broadcasts
   */
  private readonly protocol: Protocol

  /**
   * Connections by user id
   */
  private readonly sessions: Map<number, Session<User>>

  /**
   * Users by lowercase name
   */
  private readonly names: Map<string, User>

  /**
   * Connections inside each room, by room id
   */
  private readonly crowds: Map<number, ChannelGroup>

  /**
   * Connections of everyone online
   */
  private readonly everyone: ChannelGroup

  /**
   * Room ids each user is in, by user id
   */
  private readonly memberships: Map<number, Set<number>>

  /**
   * Most users online at once
   */
  private readonly maxUsers: number

  /**
   * Most rooms open at once
   */
  private readonly maxRooms: number

  /**
   * Whether everyone hears about room head counts
   */
  private readonly counts: boolean

  /**
   * How long a kicked user gets to read why, in ms
   */
  private readonly kickDelay: number

  /**
   * Whether a login with no name gets a guest name
   */
  private readonly guests: boolean

  /**
   * What guest names start with
   */
  private readonly guestPrefix: string

  /**
   * Number for the next guest name
   */
  private nextGuest: number

  /**
   * Ids of everyone online under a guest name
   */
  private readonly guestIds: Set<number>

  /**
   * Whether flooding and swearing ban the address too
   */
  private readonly banAddresses: boolean

  /**
   * Where warnings and kicks are counted, or null
   */
  private readonly counters: CounterStore | null

  /**
   * Where user ids come from
   */
  private readonly userIds: Sequence

  /**
   * Where room ids come from
   */
  private readonly roomIds: Sequence

  /**
   * Sends broadcasts to users on other shards, or null
   */
  private readonly fanout: Fanout | null

  /**
   * @param name zone name clients log into
   * @param protocol turns packets into bytes for broadcasts
   * @param options how the zone is set up
   * @param userIds where user ids come from
   * @param roomIds where room ids come from
   * @param fanout sends broadcasts to users on other shards, or null
   */
  private constructor(
    name: string,
    protocol: Protocol,
    options: ZoneOptions,
    userIds: Sequence,
    roomIds: Sequence,
    fanout: Fanout | null,
  ) {
    this.name = name
    this.fanout = fanout
    this.messages = { ...defaultMessages, ...options.messages }
    this.limits = {
      messageLength: options.limits?.messageLength ?? 4096,
      nameLength: options.limits?.nameLength ?? Infinity,
      roomsPerUser: options.limits?.roomsPerUser ?? Infinity,
      roomVariables: options.limits?.roomVariables ?? Infinity,
      userVariables: options.limits?.userVariables ?? Infinity,
    }
    this.logger = options.logger ?? new ConsoleLogger()
    this.rooms = new Map<number, Room>()
    this.users = new Map<number, User>()
    this.bans = new Bans(
      options.bans ?? new MemoryBanStore(),
      this.logger,
      options.banOutage === 'refuse',
    )
    this.buddies = new BuddyRoster(
      this,
      options.buddies?.store ?? new MemoryBuddyStore(),
      {
        /**
         * Most buddies on one list
         */
        limit: options.buddies?.limit ?? 200,
        /**
         * Whether the other side has to agree
         */
        permission: options.buddies?.permission ?? false,
      },
    )
    this.claims = new Claims()
    this.authenticator =
      options.authenticator ??
      ((attempt: LoginAttempt): LoginVerdict =>
        LoginVerdict.accept(attempt.name))
    this.filter =
      options.filter === undefined ? null : new WordFilter(options.filter)
    this.flood =
      options.flood === undefined ? null : new FloodGuard(options.flood)
    this.protocol = protocol
    this.sessions = new Map<number, Session<User>>()
    this.names = new Map<string, User>()
    this.crowds = new Map<number, ChannelGroup>()
    this.everyone = new ChannelGroup()
    this.memberships = new Map<number, Set<number>>()
    this.maxUsers = options.maxUsers ?? Infinity
    this.maxRooms = options.maxRooms ?? Infinity
    this.counts = options.counts ?? true
    this.kickDelay = options.kickDelay ?? 1000
    this.guests = options.guests ?? true
    this.guestPrefix = options.guestPrefix ?? 'guest_'
    this.nextGuest = 1
    this.guestIds = new Set<number>()
    this.banAddresses = options.banMode !== 'name'
    this.counters = options.counters ?? null
    if (this.flood?.shared === true && this.counters === null) {
      throw new RangeError('Counter store is missing')
    }
    this.userIds = userIds
    this.roomIds = roomIds

    for (const plan of options.rooms ?? []) {
      const room = this.open(plan.name, plan.maxUsers)
      room.maxSpectators = plan.maxSpectators ?? 0
      room.game = plan.game ?? false
      room.password = plan.password ?? ''
      room.locked = room.password.length > 0
      room.limbo = plan.limbo ?? false
    }
  }

  /**
   * An empty zone
   * @param name zone name clients log into
   * @param protocol turns packets into bytes for broadcasts
   * @param options how the zone is set up
   * @param userIds where user ids come from
   * @param roomIds where room ids come from
   * @param fanout sends broadcasts to users on other shards, or null
   */
  public static of(
    name: string,
    protocol: Protocol,
    options: ZoneOptions = {},
    userIds: Sequence = new Sequence(),
    roomIds: Sequence = new Sequence(),
    fanout: Fanout | null = null,
  ): Zone {
    return new Zone(name, protocol, options, userIds, roomIds, fanout)
  }

  /**
   * The zone a connection is logged into, or null
   * @param session the connection
   */
  public static holding(session: Session<User>): Zone | null {
    return session.channel.attributes.get<Zone>(Zone.key)
  }

  /**
   * Someone online by name, or null
   * @param name who to look for, in any case
   */
  public find(name: string): User | null {
    return this.names.get(name.toLowerCase()) ?? null
  }

  /**
   * Ids of the rooms a user is in
   * @param user who to look up
   */
  public joined(user: User): number[] {
    return [...(this.memberships.get(user.id) ?? [])]
  }

  /**
   * Whether a user is in a room
   * @param user who to look up
   * @param room id of the room
   */
  public inside(user: User, room: number): boolean {
    return this.memberships.get(user.id)?.has(room) ?? false
  }

  /**
   * Opens a permanent room
   * @param name what clients see in the room list
   * @param maxUsers most players it holds
   */
  public open(name: string, maxUsers: number): Room {
    return this.register(Room.of(this.roomIds.next(), name, maxUsers))
  }

  /**
   * Opens a room a client asked for, or says why it can't
   * @param session who asked
   * @param settings what the room should be like
   * @param from room the client is in now
   */
  public create(
    session: Session<User>,
    settings: RoomSettings,
    from = -1,
  ): string | null {
    const user = session.user
    if (user === null) return this.messages.notLoggedIn

    const reason = this.roomRefusal(user, settings.name)
    if (reason !== null) return reason

    const room = Room.of(this.roomIds.next(), settings.name, settings.maxUsers)
    room.maxSpectators = settings.maxSpectators
    room.game = settings.game
    room.temporary = true
    room.password = settings.password
    room.locked = settings.password.length > 0
    room.owner = user.id

    for (const variable of settings.variables) {
      if (variable.value === null) continue
      if (room.variables.size >= this.limits.roomVariables) break

      room.variables.set(variable.name, variable.value)
      this.claims.record(room.id, variable, user.id, true)
    }

    this.register(room)
    if (!settings.game) return null

    const failure = this.join(
      session,
      room.id,
      settings.spectator,
      settings.password,
    )
    if (failure === null && settings.exit) this.leave(session, from)

    return failure
  }

  /**
   * Closes a room and puts out whoever is inside
   * @param room what to close
   */
  public shut(room: Room): void {
    if (!this.rooms.has(room.id)) return

    for (const user of [...room.users.values()]) {
      const session = this.sessions.get(user.id)
      if (session !== undefined) this.depart(user, session.channel, room, false)
    }

    this.rooms.delete(room.id)
    this.crowds.delete(room.id)
    this.claims.forget(room.id)
    this.announce(RoomDeleted.of(room.id))
  }

  /**
   * Logs a connection in, or says why it can't
   * @param session the connection
   * @param name name the user plays under, empty for a guest
   * @param moderator whether they can kick and ban
   */
  public login(
    session: Session<User>,
    name: string,
    moderator = false,
  ): string | null {
    const reason = this.loginRefusal(session, name)
    if (reason !== null) return reason

    const known = name.length > 0 ? name : this.guest()
    const user = User.of(this.userIds.next(), known, moderator)
    if (name.length === 0) this.guestIds.add(user.id)
    this.users.set(user.id, user)
    this.names.set(known.toLowerCase(), user)
    this.sessions.set(user.id, session)
    this.memberships.set(user.id, new Set<number>())
    this.everyone.add(session.channel)
    this.fanout?.join(session.channel, `${this.name}:all`)
    session.channel.attributes.set<Zone>(Zone.key, this)
    session.user = user

    return null
  }

  /**
   * Logs a connection out and takes its user out of every room
   * @param session the connection
   */
  public drop(session: Session<User>): void {
    const user = session.user
    if (user === null) return

    for (const id of this.joined(user)) {
      const room = this.rooms.get(id)
      if (room !== undefined) this.depart(user, session.channel, room, true)
    }

    this.users.delete(user.id)
    this.names.delete(user.name.toLowerCase())
    this.sessions.delete(user.id)
    this.memberships.delete(user.id)
    this.guestIds.delete(user.id)
    this.everyone.remove(session.channel)
    this.fanout?.leave(session.channel, `${this.name}:all`)
    this.flood?.forget(user.id)
    this.filter?.escalation?.forget(user.id)
    session.channel.attributes.delete<Zone>(Zone.key)
    session.user = null

    this.buddies.close(user)
  }

  /**
   * Puts a user in a room, or says why it can't
   * @param session who's joining
   * @param id room to enter
   * @param spectator whether they only watch
   * @param password what they typed for a locked room
   */
  public join(
    session: Session<User>,
    id: number,
    spectator = false,
    password = '',
  ): string | null {
    const user = session.user
    const room = this.rooms.get(id)
    const crowd = this.crowds.get(id)
    if (user === null) return this.messages.notLoggedIn
    if (room === undefined || crowd === undefined) {
      return this.messages.roomMissing
    }

    const watching = spectator && room.game
    const reason = this.refusal(user, room, watching, password)
    if (reason !== null) return reason

    const occupant = user.seated(
      watching,
      room.game && !watching ? room.seat() : -1,
    )

    this.tell(id, UserEntered.of(id, occupant))
    room.add(occupant)
    crowd.add(session.channel)
    this.fanout?.join(session.channel, this.topic(id))
    this.memberships.get(user.id)?.add(id)

    session.send(JoinAccepted.into(room, occupant.playerId))
    this.recount(room)

    return null
  }

  /**
   * Takes a user out of a room, false if they weren't inside
   * @param session who's leaving
   * @param id room to leave
   */
  public leave(session: Session<User>, id: number): boolean {
    const user = session.user
    const room = this.rooms.get(id)
    if (user === null || room === undefined) return false
    if (!room.users.has(user.id)) return false

    this.depart(user, session.channel, room, false)
    return true
  }

  /**
   * Sends a packet to everyone in a room, encoded once
   * @param room id of the room
   * @param packet what to send
   * @param except a connection to leave out, or null
   */
  public tell(
    room: number,
    packet: object,
    except: Channel | null = null,
  ): void {
    const crowd = this.crowds.get(room)
    if (crowd === undefined || crowd.size === 0) return

    if (this.fanout !== null) {
      this.fanout.spread(
        [...crowd].filter((channel: Channel): boolean => channel !== except),
        packet,
      )
      return
    }

    crowd.broadcastSync(
      this.bytes(packet),
      except === null ? null : ChannelGroup.except(except),
    )
  }

  /**
   * Sends a packet to everyone online, encoded once
   * @param packet what to send
   */
  public announce(packet: object): void {
    if (this.everyone.size === 0) return

    if (this.fanout !== null) {
      this.fanout.spread(this.everyone, packet)
      return
    }

    this.everyone.broadcastSync(this.bytes(packet))
  }

  /**
   * Sends a packet to one user, false if they're gone
   * @param user id of who gets it
   * @param packet what to send
   */
  public send(user: number, packet: object): boolean {
    const session = this.sessions.get(user)
    if (session === undefined) return false

    session.send(packet)
    return true
  }

  /**
   * Tells everyone how many are in a room
   * @param room the room that changed
   */
  public recount(room: Room): void {
    if (!this.counts) return

    this.announce(UserCount.of(room.id, room.userCount, room.spectatorCount))
  }

  /**
   * Tells a user why, then hangs up on them
   * @param user who to put out
   * @param text what they read first
   */
  public kick(user: User, text: string): void {
    const session = this.sessions.get(user.id)
    if (session === undefined) return

    session.send(AdminMessage.of(-1, 0, text))
    setTimeout((): void => {
      void session.close()
    }, this.kickDelay)
  }

  /**
   * Kicks a user and keeps their name and address out
   * @param user who to ban
   * @param text what they read first
   * @param duration how long it lasts in ms, null for good
   */
  public async ban(
    user: User,
    text: string,
    duration: number | null = null,
  ): Promise<void> {
    const session = this.sessions.get(user.id)

    this.kick(user, text)
    await this.bans.add(
      user.name,
      session?.channel.remoteAddress ?? '',
      duration,
    )
  }

  /**
   * Warns, kicks or bans a user for breaking a rule
   * @param user who broke it
   * @param escalation what that rule earns
   */
  public discipline(user: User, escalation: Escalation): Promise<void> {
    return this.counters === null
      ? this.punish(user, escalation.strike(user.id, user.name))
      : this.counted(user, escalation, this.counters)
  }

  /**
   * Counts a chat line in the counter store and says whether it's flooding
   * @param user who wrote it
   * @param text what they wrote
   */
  public async floods(user: User, text: string): Promise<boolean> {
    const flood = this.flood
    const counters = this.counters
    if (flood?.shared !== true || counters === null) return false

    try {
      return await flood.counts(counters, this.offender(user), text)
    } catch (err) {
      this.logger.warn({ err }, 'Counter store failed')

      return false
    }
  }

  /**
   * Carries out one step up the ladder
   * @param user who broke a rule
   * @param penalty what they earned
   */
  private async punish(user: User, penalty: Penalty): Promise<void> {
    switch (penalty.action) {
      case 'warn':
        this.send(user.id, AdminMessage.of(-1, 0, penalty.text))
        break
      case 'kick':
        this.kick(user, penalty.text)
        break
      case 'ban':
        if (this.banAddresses) {
          await this.ban(user, penalty.text, penalty.duration)
          break
        }

        this.kick(user, penalty.text)
        await this.bans.add(user.name, '', penalty.duration)
        break
    }
  }

  /**
   * Punishes by the counts in a store
   * @param user who broke a rule
   * @param escalation what that rule earns
   * @param counters where warnings and kicks are counted
   */
  private async counted(
    user: User,
    escalation: Escalation,
    counters: CounterStore,
  ): Promise<void> {
    let penalty: Penalty
    try {
      penalty = await escalation.count(counters, this.offender(user))
    } catch (err) {
      this.logger.warn({ err }, 'Counter store failed')
      penalty = escalation.strike(user.id, user.name)
    }

    await this.punish(user, penalty)
  }

  /**
   * Who a user's offences are counted against
   * @param user who broke a rule
   */
  private offender(user: User): Offender {
    const address = this.sessions.get(user.id)?.channel.remoteAddress ?? ''

    return this.guestIds.has(user.id) && address !== ''
      ? Offender.addressed(this.name, address)
      : Offender.named(this.name, user.name.toLowerCase())
  }

  /**
   * Whether a name is too long or has a listed word
   * @param name a user or room name
   */
  private unfit(name: string): boolean {
    if (name.length > this.limits.nameLength) return true

    return this.filter !== null && this.filter.names && this.filter.has(name)
  }

  /**
   * A guest name nobody online has
   */
  private guest(): string {
    for (;;) {
      const name = `${this.guestPrefix}${String(this.nextGuest++)}`
      if (!this.names.has(name.toLowerCase())) return name
    }
  }

  /**
   * Why a connection can't log in, or null
   * @param session the connection
   * @param name name the user plays under, empty for a guest
   */
  private loginRefusal(session: Session<User>, name: string): string | null {
    if (session.user !== null) return this.messages.alreadyLoggedIn
    if (name.length === 0 && !this.guests) return this.messages.nameMissing
    if (this.unfit(name)) return this.messages.nameRefused
    if (this.names.has(name.toLowerCase())) return this.messages.nameTaken

    return this.users.size >= this.maxUsers ? this.messages.zoneFull : null
  }

  /**
   * Why a user can't open a room, or null
   * @param user who asked
   * @param name what the room would be called
   */
  private roomRefusal(user: User, name: string): string | null {
    if (name.length === 0) return this.messages.roomNameMissing
    if (this.unfit(name)) return this.messages.roomNameRefused
    if (this.rooms.size >= this.maxRooms) return this.messages.zoneFull

    let owned = 0
    for (const room of this.rooms.values()) {
      if (room.name === name) return this.messages.roomNameTaken
      if (room.owner === user.id) owned += 1
    }

    return owned >= this.limits.roomsPerUser ? this.messages.roomLimit : null
  }

  /**
   * Adds a room and tells everyone about it
   * @param room what to add
   */
  private register(room: Room): Room {
    this.rooms.set(room.id, room)
    this.crowds.set(room.id, new ChannelGroup())
    this.announce(RoomAdded.of(room))

    return room
  }

  /**
   * Why a user can't enter a room, or null
   * @param user who's joining
   * @param room where to
   * @param spectator whether they only watch
   * @param password what they typed
   */
  private refusal(
    user: User,
    room: Room,
    spectator: boolean,
    password: string,
  ): string | null {
    if (room.users.has(user.id)) return this.messages.alreadyInRoom
    if (room.password !== password) return this.messages.passwordWrong

    const full = spectator
      ? room.spectatorCount >= room.maxSpectators
      : room.userCount >= room.maxUsers

    return full ? this.messages.roomFull : null
  }

  /**
   * Takes a user out of a room and cleans up after them
   * @param user who's leaving
   * @param channel their connection
   * @param room what they're leaving
   * @param gone whether they disconnected
   */
  private depart(
    user: User,
    channel: Channel,
    room: Room,
    gone: boolean,
  ): void {
    room.remove(user.id)
    this.crowds.get(room.id)?.remove(channel)
    this.fanout?.leave(channel, this.topic(room.id))
    this.memberships.get(user.id)?.delete(room.id)
    this.tell(room.id, UserLeft.of(room.id, user.id))

    const released = this.claims.release(room.id, user.id, gone)
    if (released.length > 0) {
      const deleted = new Map<string, VariableValue>()
      for (const name of released) {
        room.variables.delete(name)
        deleted.set(name, null)
      }

      this.tell(room.id, RoomVariablesUpdate.of(room.id, user.id, deleted))
    }

    if (room.temporary && room.users.size === 0) {
      this.shut(room)
      return
    }

    this.recount(room)
  }

  /**
   * The name a room's broadcasts are shared under
   * @param room id of the room
   */
  private topic(room: number): string {
    return `${this.name}:room:${String(room)}`
  }

  /**
   * A packet as bytes
   * @param packet what to encode
   */
  private bytes(packet: object): Uint8Array {
    const bytes = this.protocol.encode(packet)
    if (bytes === null) throw new Error('Packet is unknown')

    return bytes
  }
}
