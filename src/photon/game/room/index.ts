import { ActorProperty } from '../../balancing/code/actor/index.ts'
import { EventCaching } from '../../balancing/code/caching/index.ts'
import { ErrorCode } from '../../balancing/code/error/index.ts'
import { EventRange } from '../../balancing/code/event/index.ts'
import { GameProperty } from '../../balancing/code/game/index.ts'
import { JoinMode } from '../../balancing/code/join/index.ts'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import { ReceiverGroup } from '../../balancing/code/receiver/index.ts'
import { RoomOptionFlag } from '../../balancing/code/room/index.ts'
import { WebFlag } from '../../balancing/code/web/index.ts'
import { RoomEntry } from '../../balancing/entity/entry/index.ts'
import { Lobby } from '../../balancing/entity/lobby/index.ts'
import { CustomEvent } from '../../balancing/packet/event/custom/index.ts'
import { ErrorInfoEvent } from '../../balancing/packet/event/error/index.ts'
import { JoinEvent } from '../../balancing/packet/event/join/index.ts'
import { LeaveEvent } from '../../balancing/packet/event/leave/index.ts'
import { PropertiesChangedEvent } from '../../balancing/packet/event/properties/index.ts'
import { CacheSliceChangedEvent } from '../../balancing/packet/event/slice/index.ts'
import type { ChangeGroupsRequest } from '../../balancing/packet/groups/request/index.ts'
import type { LeaveRequest } from '../../balancing/packet/leave/request/index.ts'
import { LeaveResponse } from '../../balancing/packet/leave/response/index.ts'
import type { GetPropertiesRequest } from '../../balancing/packet/properties/get/request/index.ts'
import { GetPropertiesResponse } from '../../balancing/packet/properties/get/response/index.ts'
import type { SetPropertiesRequest } from '../../balancing/packet/properties/set/request/index.ts'
import { SetPropertiesResponse } from '../../balancing/packet/properties/set/response/index.ts'
import type { RaiseEventRequest } from '../../balancing/packet/raise/request/index.ts'
import { RaiseEventResponse } from '../../balancing/packet/raise/response/index.ts'
import { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { Kind } from '../../binary/kind/index.ts'
import { Shape } from '../../binary/shape/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import { LeaveReason } from '../../hooks/reason/index.ts'
import type { HookSender } from '../../hooks/sender/index.ts'
import { JsonKeys } from '../../message/json/keys/index.ts'
import type { ExcludedUser } from '../../registry/index.ts'
import { Actor } from '../actor/index.ts'
import type { Authenticator } from '../authenticator/index.ts'
import { PropertyBag } from '../bag/index.ts'
import { ActorCache, RoomCache } from '../cache/index.ts'
import type { Alarm, Clock } from '../clock/index.ts'
import { EntrySetup } from '../entry/index.ts'
import { Fault } from '../fault/index.ts'
import { InterestGroups } from '../groups/index.ts'
import type { GamePeer } from '../peer/index.ts'
import type { GameChanges, GameSummary, Herald } from '../report/index.ts'
import type { GameConfiguration } from '../settings/index.ts'
import { SharedFrames } from '../shared/index.ts'
import type { ActorSnapshot, RoomSnapshot } from '../snapshot/index.ts'
import { JoinStage } from '../stage/index.ts'
import { WellKnownProperties } from '../wellknown/index.ts'

/**
 * What every room of a Game Server shares
 */
export type RoomServices = {
  /**
   * Limits and waits
   */
  readonly configuration: GameConfiguration

  /**
   * Tells the time and runs the waits
   */
  readonly clock: Clock

  /**
   * Tells the Master what happens
   */
  readonly herald: Herald

  /**
   * Compares the tokens of two connections
   */
  readonly authenticator: Authenticator

  /**
   * Posts the WebHooks, or null
   */
  readonly hooks: HookSender | null

  /**
   * Encodes an event once for the clients that read the same bytes, or null
   */
  readonly shared: SharedFrames | null
}

/**
 * One game on a Game Server
 * @class
 */
export class Room {
  /**
   * A player time to live that never runs out
   */
  protected static readonly FOREVER: number = 2 ** 31 - 1

  /**
   * Lowest property code the server owns
   */
  private static readonly LOWEST_WELL_KNOWN: number = 235

  /**
   * How a GUID user id looks
   */
  private static readonly GUID: RegExp =
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

  /**
   * Its name
   */
  public readonly name: string

  /**
   * Application it belongs to
   */
  public readonly application: string

  /**
   * Version of that application
   */
  public readonly version: string

  /**
   * Whether it's gone for good
   */
  public closed: boolean

  /**
   * What every room shares
   */
  protected readonly services: RoomServices

  /**
   * Takes the room off the server's list
   */
  private readonly dispose: (room: Room) => void

  /**
   * Its own properties
   */
  private readonly properties: PropertyBag

  /**
   * Connected actors in the order they came
   */
  protected readonly active: Actor[]

  /**
   * The connected actor of each connection
   */
  private readonly seats: Map<GamePeer, Actor>

  /**
   * Actors that are away, in the order they went
   */
  protected readonly inactive: Actor[]

  /**
   * Connections that keep it alive
   */
  private readonly references: Set<GamePeer>

  /**
   * Who hears which group
   */
  private readonly groups: InterestGroups

  /**
   * Events kept for the whole room
   */
  private readonly roomCache: RoomCache

  /**
   * Events actors keep about themselves
   */
  private readonly actorCache: ActorCache

  /**
   * User ids with a seat kept
   */
  private expected: string[]

  /**
   * Users kept out
   */
  private excluded: readonly ExcludedUser[]

  /**
   * Room option bits
   */
  private flags: number

  /**
   * Highest actor number given out
   */
  private counter: number

  /**
   * Actor number of the master client, or 0
   */
  private master: number

  /**
   * Lobby it's listed in, or null
   */
  private lobby: Lobby | null

  /**
   * Property keys lobbies show, or null
   */
  private filter: readonly PhotonValue[] | null

  /**
   * Closes the empty room once its time is up, or null
   */
  private removal: Alarm | null

  /**
   * Clock second the forward count belongs to
   */
  private forwardSecond: number

  /**
   * Forwarded operations in that second
   */
  private forwardCount: number

  /**
   * @param name its name
   * @param application application it belongs to
   * @param version version of that application
   * @param services what every room shares
   * @param dispose takes the room off the server's list
   */
  public constructor(
    name: string,
    application: string,
    version: string,
    services: RoomServices,
    dispose: (room: Room) => void,
  ) {
    const configuration = services.configuration

    this.name = name
    this.application = application
    this.version = version
    this.closed = false
    this.services = services
    this.dispose = dispose
    this.properties = PropertyBag.of()
    this.active = []
    this.seats = new Map<GamePeer, Actor>()
    this.inactive = []
    this.references = new Set<GamePeer>()
    this.groups = new InterestGroups()
    this.roomCache = new RoomCache(
      configuration.eventCacheLimit,
      configuration.sliceLimit,
    )
    this.actorCache = new ActorCache(configuration.actorEventCacheLimit)
    this.expected = []
    this.excluded = []
    this.flags = 0
    this.counter = 0
    this.master = 0
    this.lobby = null
    this.filter = null
    this.removal = null
    this.forwardSecond = 0
    this.forwardCount = 0

    this.properties.set(Room.key(GameProperty.MAX_PLAYERS), PhotonValue.byte(0))
    this.properties.set(Room.key(GameProperty.IS_OPEN), PhotonValue.bool(true))
    this.properties.set(
      Room.key(GameProperty.IS_VISIBLE),
      PhotonValue.bool(true),
    )
  }

  /**
   * The key of a well-known property
   * @param code which property
   */
  private static key(code: number): PhotonValue {
    return PhotonValue.byte(code)
  }

  /**
   * Whether a property is one a saved room keeps outside its table
   * @param key typed key
   */
  private static wellKnown(key: PhotonValue): boolean {
    const code = key.kind === Kind.BYTE ? (key.integer() ?? 0) : 0

    return (
      code >= Room.LOWEST_WELL_KNOWN &&
      code !== GameProperty.PROPS_LISTED_IN_LOBBY
    )
  }

  /**
   * The refusal for a user the room keeps out
   * @param ban who's kept out and why
   */
  private static banned(ban: ExcludedUser): Fault {
    switch (ban.reason) {
      case 1:
        return Fault.of(
          ErrorCode.JOIN_FAILED_FOUND_EXCLUDED_USER_ID,
          'User {0} is banned in this game',
          ban.userId,
        )
      case 2:
        return Fault.of(
          ErrorCode.JOIN_FAILED_FOUND_EXCLUDED_USER_ID,
          'User {0} is global banned',
          ban.userId,
        )
      default:
        return Fault.of(
          ErrorCode.JOIN_FAILED_FOUND_EXCLUDED_USER_ID,
          'Unknown reason {0} for excluding ',
          ban.reason,
        )
    }
  }

  /**
   * A table with one well-known property
   * @param code which property
   * @param value what it holds
   */
  private static single(code: number, value: PhotonValue): PhotonHashtable {
    return PhotonHashtable.of().set(Room.key(code), value)
  }

  /**
   * User ids as a property value
   * @param users who has a seat kept
   */
  private static names(users: readonly string[]): PhotonValue {
    return PhotonValue.array(Shape.string(), [...users])
  }

  /**
   * Lets a connection in, or tells it why not
   * @param peer who's asking
   * @param setup the request as the room needs it
   */
  public enter(peer: GamePeer, setup: EntrySetup): void {
    const fresh = this.counter === 0
    if (!this.claim(peer, setup, fresh)) return

    this.settle(peer, setup, fresh)
  }

  /**
   * Holds the room for a connection and says whether its request may go on
   * @param peer who's asking
   * @param setup the request as the room needs it
   * @param fresh whether the request starts the room
   */
  protected claim(peer: GamePeer, setup: EntrySetup, fresh: boolean): boolean {
    peer.stage = JoinStage.CREATING_OR_LOADING_GAME
    peer.room = this
    this.references.add(peer)

    const unfit = fresh ? this.founding(setup) : null
    if (unfit === null) return true

    this.reject(peer, setup, unfit, null)
    return false
  }

  /**
   * Seats a connection that holds the room, or tells it why not
   * @param peer who's asking
   * @param setup the request as the room needs it
   * @param fresh whether the request starts the room
   */
  protected settle(peer: GamePeer, setup: EntrySetup, fresh: boolean): void {
    peer.stage = JoinStage.CONVERTING_PARAMS
    const unfit = fresh ? null : this.admission(peer, setup)
    if (unfit !== null) {
      this.reject(peer, setup, unfit, null)
      return
    }

    if (fresh) {
      this.lobby = setup.lobby
      this.list(setup.properties)
    }

    peer.stage = JoinStage.CHECKING_CACHE_SLICE
    const slice = setup.cacheSliceIndex
    if (slice !== null && !this.roomCache.has(slice)) {
      this.reject(
        peer,
        setup,
        Fault.invalid(ErrorMessage.CACHE_SLICE_NOT_AVAILABLE, slice),
        null,
      )
      return
    }

    peer.stage = JoinStage.ADDING_ACTOR
    const seat = this.seat(peer, setup)
    if (seat instanceof Fault) {
      this.reject(peer, setup, seat, null)
      return
    }

    const actor = seat === null ? this.add(peer) : this.reactivate(seat, peer)

    this.removal?.cancel()
    this.removal = null
    if (this.master === 0) this.elect()

    peer.stage = JoinStage.CHECK_AFTER_JOIN_PARAMS
    const unfurnished = fresh ? this.furnish(setup) : null
    const reserved =
      unfurnished === null ? this.reserve(setup.expectedUsers ?? []) : null
    if (reserved === null) {
      this.reject(
        peer,
        setup,
        unfurnished ??
          Fault.of(ErrorCode.SLOT_ERROR, ErrorMessage.CANT_ADD_SLOTS),
        actor,
      )
      return
    }

    peer.stage = JoinStage.APPLY_ACTOR_PROPERTIES
    actor.properties.merge(setup.actorProperties)

    const extended = !fresh && reserved.length > 0
    if (extended) {
      this.properties.set(
        Room.key(GameProperty.EXPECTED_USERS),
        Room.names(this.expected),
      )
    }

    peer.stage = JoinStage.SENDING_USER_RESPONSE
    peer.send(setup.accept(this.entry(actor, setup)))

    peer.stage = JoinStage.PUBLISHING_EVENTS
    this.announce(actor, setup)
    if (extended) {
      this.tell(
        this.active,
        PropertiesChangedEvent.of(
          actor.number,
          0,
          Room.single(GameProperty.EXPECTED_USERS, Room.names(this.expected)),
        ),
      )
    }

    peer.stage = JoinStage.EVENTS_PUBLISHED
    this.replay(peer, slice ?? 0)

    peer.stage = JoinStage.COMPLETE
    const arrival: GameChanges = {
      newUsers: [actor.userId],
      expectedUsers: extended ? [...this.expected] : null,
    }
    this.report(fresh ? this.describe() : arrival)
  }

  /**
   * Takes a connection out because it asked
   * @param peer who's leaving
   * @param packet what the client sent
   */
  public leave(peer: GamePeer, packet: LeaveRequest): void {
    const actor = this.playing(peer)

    if (actor !== null) {
      if (packet.isInactive && this.playerTtl !== 0) {
        this.deactivate(actor)
      } else {
        this.remove(actor, false)
      }

      peer.send(LeaveResponse.success().to(packet))
    }

    this.release(peer)
  }

  /**
   * Takes a connection out because it closed
   * @param peer who's gone
   */
  public disconnected(peer: GamePeer): void {
    const actor = this.playing(peer)

    if (actor !== null) {
      if (peer.stage === JoinStage.COMPLETE && this.playerTtl !== 0) {
        this.deactivate(actor)
      } else {
        this.remove(actor, false)
      }
    }

    this.release(peer)
  }

  /**
   * Sends an event around, keeps it, or changes the cache
   * @param peer who raised it
   * @param packet what the client sent
   */
  public raise(peer: GamePeer, packet: RaiseEventRequest): void {
    const fault = this.raised(peer, packet)
    if (fault === null) return

    peer.send(RaiseEventResponse.failure(fault.code, fault.message).to(packet))
  }

  /**
   * Changes properties of the room or of one actor
   * @param peer who's changing them
   * @param packet what the client sent
   */
  public change(peer: GamePeer, packet: SetPropertiesRequest): void {
    const fault = this.altered(peer, packet)
    if (fault === null) return

    peer.send(
      SetPropertiesResponse.failure(fault.code, fault.message).to(packet),
    )
  }

  /**
   * Answers with properties of the room, its actors, or both
   * @param peer who's asking
   * @param packet what the client sent
   */
  public inspect(peer: GamePeer, packet: GetPropertiesRequest): void {
    const kinds = packet.kinds ?? 0
    const publish = this.has(RoomOptionFlag.PUBLISH_USER_ID)
    let game: PhotonHashtable | null = null
    let actors: PhotonHashtable | null = null

    if ((kinds & 0x01) !== 0) {
      const keys = packet.gameProperties
      game =
        keys === null
          ? this.properties.all()
          : this.properties.pick(this.keys(keys, peer.json, JsonKeys.ROOM))
    }

    if ((kinds & 0x02) !== 0) {
      const keys = packet.actorProperties
      const wanted =
        packet.actors === null ? null : new Set<number>(packet.actors)
      actors = PhotonHashtable.of()

      for (const actor of this.active) {
        if (wanted !== null && !wanted.has(actor.number)) continue

        const table =
          keys === null
            ? actor.properties.all()
            : actor.properties.pick(this.keys(keys, peer.json, JsonKeys.ACTOR))
        if (keys === null && publish) {
          table.set(
            Room.key(ActorProperty.USER_ID),
            PhotonValue.string(actor.userId),
          )
        }

        actors.set(PhotonValue.int(actor.number), PhotonValue.hashtable(table))
      }
    }

    peer.send(GetPropertiesResponse.success(actors, game).to(packet))
  }

  /**
   * Moves a connection in and out of interest groups
   * @param peer who's changing its groups
   * @param packet what the client sent
   */
  public regroup(peer: GamePeer, packet: ChangeGroupsRequest): void {
    const actor = this.playing(peer)
    if (actor === null) return

    if (packet.remove !== null) this.groups.remove(actor, packet.remove)
    if (packet.add !== null) this.groups.add(actor, packet.add)
  }

  /**
   * Drops connections that went quiet for too long
   */
  public check(): void {
    const configuration = this.services.configuration
    const now = this.services.clock.now()
    const quiet = configuration.lastTouchLimit * 1000
    const idle = configuration.noActivityLimit * 3_600_000

    for (const actor of [...this.active]) {
      const peer = actor.peer
      if (peer === null) continue
      if (now - peer.touched <= quiet && now - peer.operated <= idle) continue

      peer.reason = LeaveReason.PEER_LAST_TOUCH_TIMEDOUT
      this.disconnected(peer)
      peer.drop()
    }
  }

  /**
   * Everything the Master needs to list the room from nothing
   */
  public describe(): GameChanges {
    const herald = this.services.herald
    const everyone = [...this.active, ...this.inactive]

    return {
      reinitialize: true,
      newUsers: everyone.map<string>((actor: Actor): string => actor.userId),
      inactiveUsers: this.inactive.map<string>(
        (actor: Actor): string => actor.userId,
      ),
      expectedUsers: [...this.expected],
      maxPlayers: this.maxPlayers,
      isOpen: this.isOpen,
      isVisible: this.isVisible,
      excludedUsers: [...this.excluded],
      checkUserIdOnJoin: this.has(RoomOptionFlag.CHECK_USER_ON_JOIN),
      propertyFilter: this.filter === null ? null : herald.filter(this.filter),
      properties: herald.properties(this.listed(this.properties.all())),
    }
  }

  /**
   * Tells the Master something about the room
   * @param changes what's new
   */
  public report(changes: GameChanges): void {
    this.services.herald.update(this.summary(), changes)
  }

  /**
   * A line about the room for whoever debugs it
   */
  public debug(): string {
    return (
      `Game ${this.name}: ` +
      `actors=${String(this.active.length)}, ` +
      `inactive=${String(this.inactive.length)}, ` +
      `master=${String(this.master)}, ` +
      `open=${String(this.isOpen)}, ` +
      `visible=${String(this.isVisible)}, ` +
      `cached=${String(this.roomCache.size)}`
    )
  }

  /**
   * Lets go of a connection and closes the room if nobody holds it
   * @param peer who's letting go
   */
  public release(peer: GamePeer): void {
    if (!this.references.delete(peer)) return
    if (peer.room === this) peer.room = null
    if (this.references.size > 0 || this.closed) return

    const wait = this.emptyRoomTtl
    if (wait <= 0) {
      this.close()
      return
    }

    this.removal?.cancel()
    this.removal = this.services.clock.after(wait, (): void => {
      this.removal = null
      if (this.references.size > 0 || this.active.length > 0) return
      this.close()
    })
  }

  /**
   * Ends the room and tells the Master
   */
  public close(): void {
    if (this.closed) return
    this.closed = true

    this.removal?.cancel()
    this.removal = null
    for (const actor of this.inactive) {
      actor.expiry?.cancel()
      actor.expiry = null
    }

    this.services.herald.remove(this.application, this.version, this.name)
    this.dispose(this)
  }

  /**
   * Stops every wait without telling anyone
   */
  public halt(): void {
    this.closed = true
    this.removal?.cancel()
    this.removal = null

    for (const actor of this.inactive) {
      actor.expiry?.cancel()
      actor.expiry = null
    }
  }

  /**
   * Everything the room needs to come back later
   */
  protected snapshot(): RoomSnapshot {
    const everyone = [...this.active, ...this.inactive]
    const properties = PhotonHashtable.of()
    for (const [key, value] of this.properties.all().entries()) {
      if (!Room.wellKnown(key)) properties.set(key, value)
    }

    const groups = new Map<number, readonly number[]>()
    for (const id of this.groups.ids()) {
      groups.set(
        id,
        everyone
          .filter((actor: Actor): boolean => actor.groups.has(id))
          .map<number>((actor: Actor): number => actor.number),
      )
    }

    return {
      counter: this.counter,
      actors: everyone.map<ActorSnapshot>((actor: Actor): ActorSnapshot => ({
        number: actor.number,
        userId: actor.userId,
        active: actor.active,
        properties: actor.properties.all(),
        deactivatedAt: actor.deactivatedAt,
      })),
      properties,
      slices: this.roomCache.filled(),
      groups,
      emptyRoomTtl: this.emptyRoomTtl,
      isOpen: this.isOpen,
      isVisible: this.isVisible,
      lobbyId: this.lobby?.name ?? null,
      lobbyType: this.lobby?.type ?? 0,
      lobbyProperties: this.filter,
      maxPlayers: this.maxPlayers,
      playerTtl: this.playerTtl,
      slice: this.roomCache.current,
      flags: this.flags,
      excluded: this.excluded,
      expected: this.expected,
    }
  }

  /**
   * Brings back a saved room with every seat empty
   * @param snapshot the room as it was saved
   */
  protected restore(snapshot: RoomSnapshot): void {
    this.counter = snapshot.counter
    for (const saved of snapshot.actors ?? []) {
      this.inactive.push(
        Actor.away(
          saved.number,
          saved.userId,
          saved.properties,
          saved.deactivatedAt,
        ),
      )
    }

    if (snapshot.properties !== null) {
      this.properties.merge(snapshot.properties)
    }

    this.roomCache.load(snapshot.slices, snapshot.slice)
    for (const [id, numbers] of snapshot.groups ?? []) {
      for (const number of numbers) {
        this.groups.recall(this.numbered(number), id)
      }
    }

    this.flags = snapshot.flags
    this.properties.deleteNull = this.has(RoomOptionFlag.DELETE_NULL_PROPS)
    this.revive(snapshot)

    this.lobby =
      snapshot.lobbyId === null
        ? null
        : Lobby.of(snapshot.lobbyId, snapshot.lobbyType)
    if (snapshot.lobbyProperties !== null) {
      this.filter = snapshot.lobbyProperties
    }

    this.master = 0
    this.excluded = [...snapshot.excluded]
    this.expected = [...snapshot.expected]
  }

  /**
   * Writes the well-known properties of a saved room
   * @param snapshot the room as it was saved
   */
  private revive(snapshot: RoomSnapshot): void {
    const properties = PhotonHashtable.of()
      .set(Room.key(GameProperty.IS_OPEN), PhotonValue.bool(snapshot.isOpen))
      .set(
        Room.key(GameProperty.IS_VISIBLE),
        PhotonValue.bool(snapshot.isVisible),
      )
      .set(Room.key(GameProperty.MASTER_CLIENT_ID), PhotonValue.int(0))

    if (snapshot.emptyRoomTtl !== 0) {
      properties.set(
        Room.key(GameProperty.EMPTY_ROOM_TTL),
        PhotonValue.int(snapshot.emptyRoomTtl),
      )
    }

    if (snapshot.maxPlayers !== 0) {
      properties.set(
        Room.key(GameProperty.MAX_PLAYERS),
        PhotonValue.byte(snapshot.maxPlayers & 0xff),
      )
    }

    if (snapshot.playerTtl !== 0) {
      properties.set(
        Room.key(GameProperty.PLAYER_TTL),
        PhotonValue.int(snapshot.playerTtl),
      )
    }

    if (snapshot.expected.length > 0) {
      properties.set(
        Room.key(GameProperty.EXPECTED_USERS),
        Room.names(snapshot.expected),
      )
    }

    this.properties.merge(properties)
  }

  /**
   * Starts the wait of every empty seat of a saved room
   */
  protected vacate(): void {
    const ttl = this.playerTtl
    const now = this.services.clock.now()
    if (ttl <= 0 || ttl >= Room.FOREVER) return

    for (const actor of [...this.inactive]) {
      const left = actor.deactivatedAt ?? now
      actor.deactivatedAt = left

      if (left + ttl <= now) {
        this.expire(actor)
        continue
      }

      actor.expiry = this.services.clock.after(left + ttl - now, (): void => {
        this.expire(actor)
      })
    }
  }

  /**
   * Most players allowed, 0 for any number
   */
  private get maxPlayers(): number {
    return this.number(GameProperty.MAX_PLAYERS) ?? 0
  }

  /**
   * Whether players may join
   */
  private get isOpen(): boolean {
    return this.flag(GameProperty.IS_OPEN) ?? true
  }

  /**
   * Whether lobbies list it
   */
  private get isVisible(): boolean {
    return this.flag(GameProperty.IS_VISIBLE) ?? true
  }

  /**
   * How long a player's seat is kept in ms
   */
  protected get playerTtl(): number {
    return this.number(GameProperty.PLAYER_TTL) ?? 0
  }

  /**
   * How long the empty room stays in ms
   */
  private get emptyRoomTtl(): number {
    return this.number(GameProperty.EMPTY_ROOM_TTL) ?? 0
  }

  /**
   * Whether a cache passed its limit
   */
  private get discarded(): boolean {
    return this.roomCache.discarded || this.actorCache.discarded
  }

  /**
   * Whether players hear nothing about each other
   */
  private get quiet(): boolean {
    return this.has(RoomOptionFlag.SUPPRESS_PLAYER_INFO)
  }

  /**
   * Whether join and leave events stay unsent
   */
  private get suppressed(): boolean {
    return this.quiet || this.has(RoomOptionFlag.SUPPRESS_ROOM_EVENTS)
  }

  /**
   * User ids with a seat kept that never showed up
   */
  private get awaited(): number {
    return this.pending(this.expected)
  }

  /**
   * Numbers of the connected actors in the order they came
   */
  private get numbers(): readonly number[] {
    return this.active.map<number>((actor: Actor): number => actor.number)
  }

  /**
   * Whether a room option is on
   * @param bit which option
   */
  private has(bit: number): boolean {
    return (this.flags & bit) !== 0
  }

  /**
   * A whole number property of the room, or null
   * @param code which property
   */
  private number(code: number): number | null {
    return this.properties.get(Room.key(code))?.integer() ?? null
  }

  /**
   * A yes or no property of the room, or null
   * @param code which property
   */
  private flag(code: number): boolean | null {
    return this.properties.get(Room.key(code))?.flag() ?? null
  }

  /**
   * Which game this is and how full
   */
  private summary(): GameSummary {
    return {
      application: this.application,
      version: this.version,
      game: this.name,
      lobby: this.lobby?.name ?? null,
      lobbyType: this.lobby?.type ?? 0,
      actorCount: this.active.length,
      inactiveCount: this.inactive.length,
    }
  }

  /**
   * How many of some user ids have no actor
   * @param users user ids to look for
   */
  private pending(users: readonly string[]): number {
    return users.filter((user: string): boolean => this.user(user) === null)
      .length
  }

  /**
   * The connected actor of a connection, or null
   * @param peer the connection
   */
  protected playing(peer: GamePeer): Actor | null {
    return this.seats.get(peer) ?? null
  }

  /**
   * The actor with a number, connected or away, or null
   * @param number actor number
   */
  private numbered(number: number): Actor | null {
    for (const actor of this.active) {
      if (actor.number === number) return actor
    }

    for (const actor of this.inactive) {
      if (actor.number === number) return actor
    }

    return null
  }

  /**
   * The actor of a user, connected or away, or null
   * @param userId who to look for
   */
  private user(userId: string): Actor | null {
    return (
      [...this.active, ...this.inactive].find(
        (actor: Actor): boolean => actor.userId === userId,
      ) ?? null
    )
  }

  /**
   * Sends one packet to several actors
   * @param actors who gets it
   * @param packet a typed packet
   */
  protected tell(actors: readonly Actor[], packet: unknown): void {
    const shared = actors.length > 1 ? this.services.shared : null
    let frame: Uint8Array | null = null
    let framed = false

    for (const actor of [...actors]) {
      const peer = actor.peer
      if (
        shared === null ||
        peer === null ||
        !SharedFrames.reads(peer.channel)
      ) {
        actor.send(packet)
        continue
      }

      if (!framed) {
        frame = shared.frame(packet)
        framed = true
      }

      if (frame === null) actor.send(packet)
      else peer.pass(frame)
    }
  }

  /**
   * Why a request can't start this room, or null
   * @param setup the request as the room needs it
   */
  private founding(setup: EntrySetup): Fault | null {
    if (!this.creatable(setup)) {
      return Fault.of(
        ErrorCode.GAME_DOES_NOT_EXIST,
        ErrorMessage.GAME_ID_DOES_NOT_EXIST,
      )
    }

    const plugins = setup.plugins
    if (plugins === null) return null
    if (plugins.length > 1) {
      return Fault.of(
        ErrorCode.PLUGIN_MISMATCH,
        'Currently only one plugin per game supported.',
      )
    }

    return this.mismatch(plugins[0] ?? null)
  }

  /**
   * Whether a request may start this room
   * @param setup the request as the room needs it
   */
  protected creatable(setup: EntrySetup): boolean {
    return setup.creating || setup.mode === JoinMode.CREATE_IF_NOT_EXISTS
  }

  /**
   * Why the room's plugin isn't the one a request names, or null
   * @param wanted plugin the request names, null for none
   */
  protected mismatch(wanted: string | null): Fault | null {
    if (wanted === null || wanted === 'Default') return null

    return wanted === ''
      ? Fault.of(
          ErrorCode.PLUGIN_MISMATCH,
          "Plugin Mismatch requested='{0}' got='{1}'",
          wanted,
          'Default',
        )
      : Fault.of(
          ErrorCode.PLUGIN_MISMATCH,
          "Plugin Mismatch requested='{0}' got ErrorPlugin with message:'{1}'",
          wanted,
          'PluginManager initialization failed.',
        )
  }

  /**
   * Why a connection can't get into this room, or null
   * @param peer who's asking
   * @param setup the request as the room needs it
   */
  private admission(peer: GamePeer, setup: EntrySetup): Fault | null {
    const userId = peer.userId
    const awaited = this.expected.includes(userId)

    if (setup.rejoining) {
      const fault = this.rejoin(peer, setup)
      if (fault !== undefined) return fault
      if (awaited) {
        return Fault.denied(ErrorMessage.REJOIN_OR_JOIN_WITH_EXPECTED_PLAYER)
      }
    }

    if (!this.isOpen) {
      return Fault.of(
        ErrorCode.GAME_CLOSED,
        this.discarded
          ? ErrorMessage.GAME_CLOSED_CACHE_DISCARDED
          : ErrorMessage.GAME_CLOSED,
      )
    }

    const limit = this.maxPlayers
    const taken = this.active.length + this.inactive.length + this.awaited
    if (limit > 0 && taken >= limit && !awaited) {
      return Fault.of(ErrorCode.GAME_FULL, ErrorMessage.GAME_FULL)
    }

    return null
  }

  /**
   * How a rejoin request fares, undefined to go on as a plain join
   * @param peer who's asking
   * @param setup the request as the room needs it
   */
  private rejoin(peer: GamePeer, setup: EntrySetup): Fault | null | undefined {
    if (this.discarded) {
      return Fault.of(
        ErrorCode.EVENT_CACHE_EXCEEDED,
        ErrorMessage.REJOINING_BLOCKED_CACHE_EXCEEDED,
      )
    }

    const lasting = this.playerTtl !== 0
    const only = setup.mode === JoinMode.REJOIN_ONLY
    if (!lasting && only) {
      return Fault.denied(ErrorMessage.REJOIN_NOT_SUPPORTED)
    }

    const named = this.has(RoomOptionFlag.CHECK_USER_ON_JOIN)
    const actor = named
      ? this.user(peer.userId)
      : this.numbered(setup.actorNumber)
    if (actor !== null) {
      return lasting || only
        ? null
        : Fault.denied(ErrorMessage.REJOIN_NOT_SUPPORTED)
    }

    if (!only) return undefined

    return named
      ? Fault.of(
          ErrorCode.JOIN_FAILED_WITH_REJOINER_NOT_FOUND,
          ErrorMessage.USER_NOT_FOUND,
        )
      : Fault.of(
          ErrorCode.JOIN_FAILED_WITH_REJOINER_NOT_FOUND,
          ErrorMessage.ACTOR_NOT_FOUND,
          setup.actorNumber,
        )
  }

  /**
   * The seat a connection comes back to, null for a new one, or why it can't sit
   * @param peer who's asking
   * @param setup the request as the room needs it
   */
  private seat(peer: GamePeer, setup: EntrySetup): Actor | Fault | null {
    if (this.playing(peer) !== null) {
      return Fault.of(
        ErrorCode.JOIN_FAILED_PEER_ALREADY_JOINED,
        'Join failed: Peer already joined the specified game.',
      )
    }

    const found = this.has(RoomOptionFlag.CHECK_USER_ON_JOIN)
      ? this.seatByUser(peer, setup)
      : this.seatByNumber(peer, setup)
    if (found !== null) return found

    return setup.mode === JoinMode.REJOIN_ONLY
      ? Fault.of(
          ErrorCode.JOIN_FAILED_WITH_REJOINER_NOT_FOUND,
          'Rejoin failed: userid={0} not found, actor nr={1}.',
          peer.userId,
          setup.actorNumber,
        )
      : null
  }

  /**
   * The seat of a connection's user id, null for none, or why it can't sit
   * @param peer who's asking
   * @param setup the request as the room needs it
   */
  private seatByUser(peer: GamePeer, setup: EntrySetup): Actor | Fault | null {
    const userId = peer.userId
    if (userId === '') {
      return Fault.invalid(
        'Join failed: UserId is not set, checkUserIdOnJoin=true expects a UserId.',
      )
    }

    const ban = this.excluded.find(
      (user: ExcludedUser): boolean => user.userId === userId,
    )
    if (ban !== undefined) return Room.banned(ban)

    const actor = this.user(userId)
    if (actor === null) return null

    if (actor.active) {
      return this.takeover(actor, peer, setup, setup.forceRejoin)
        ? actor
        : Fault.of(
            ErrorCode.JOIN_FAILED_FOUND_ACTIVE_JOINER,
            ErrorMessage.USER_ALREADY_JOINED,
            userId,
            setup.mode,
          )
    }

    if (this.expired(actor)) {
      return Fault.of(
        ErrorCode.JOIN_FAILED_WITH_REJOINER_NOT_FOUND,
        "Join failed: UserId '{0}' is expired (JoinMode={1}).",
        userId,
        setup.mode,
      )
    }

    return setup.rejoining
      ? actor
      : Fault.of(
          ErrorCode.JOIN_FAILED_FOUND_INACTIVE_JOINER,
          "Found inactive UserId '{0}', but not rejoining (JoinMode={1}).",
          userId,
          setup.mode,
        )
  }

  /**
   * The seat a request names by number, null for none, or why it can't sit
   * @param peer who's asking
   * @param setup the request as the room needs it
   */
  private seatByNumber(
    peer: GamePeer,
    setup: EntrySetup,
  ): Actor | Fault | null {
    const number = setup.actorNumber
    if (number <= 0) return null

    const actor = this.numbered(number)
    if (actor === null) {
      return Fault.of(
        ErrorCode.JOIN_FAILED_WITH_REJOINER_NOT_FOUND,
        'Rejoin failed: actor nr={0} not found.',
        number,
      )
    }

    if (actor.active) {
      return this.takeover(actor, peer, setup, false)
        ? actor
        : Fault.of(
            ErrorCode.JOIN_FAILED_FOUND_ACTIVE_JOINER,
            ErrorMessage.USER_WITH_ACTOR_ID_ALREADY_JOINED,
            number,
            setup.mode,
          )
    }

    const strangers =
      actor.userId !== peer.userId &&
      !(Room.GUID.test(actor.userId) && Room.GUID.test(peer.userId))
    if (strangers) {
      return Fault.internal(
        "Rejoin failed: userId of peer doesn't match userid of actor.",
      )
    }

    if (this.expired(actor)) {
      return Fault.of(
        ErrorCode.JOIN_FAILED_WITH_REJOINER_NOT_FOUND,
        "Join failed: ActorNr '{0}' is expired.",
        number,
      )
    }

    return setup.rejoining
      ? actor
      : Fault.internal(
          "Found inactive ActorNr '{0}', but not rejoining (JoinMode={1}).",
          number,
          setup.mode,
        )
  }

  /**
   * Whether a seat's time away has run out
   * @param actor the seat
   */
  private expired(actor: Actor): boolean {
    const ttl = this.playerTtl
    const since = actor.deactivatedAt
    if (ttl <= 0 || ttl >= Room.FOREVER || since === null) return false

    return this.services.clock.now() - since > ttl
  }

  /**
   * Frees a taken seat for a second connection of the same login
   * @param actor the seat
   * @param peer who's asking
   * @param setup the request as the room needs it
   * @param forced whether the request insists
   */
  private takeover(
    actor: Actor,
    peer: GamePeer,
    setup: EntrySetup,
    forced: boolean,
  ): boolean {
    const holder = actor.peer
    if (holder === null || this.playerTtl === 0 || !setup.rejoining) {
      return false
    }

    const first = holder.token
    const second = peer.token
    const same =
      first !== null &&
      second !== null &&
      this.services.authenticator.same(first, second)
    if (!forced && !same) return false

    this.groups.suspend(actor)
    if (actor.peer !== null) this.seats.delete(actor.peer)
    actor.peer = null
    actor.deactivatedAt = this.services.clock.now()
    this.active.splice(this.active.indexOf(actor), 1)
    this.inactive.push(actor)

    this.references.delete(holder)
    holder.room = null
    holder.drop()

    return true
  }

  /**
   * Gives a connection a new seat
   * @param peer who sits down
   */
  private add(peer: GamePeer): Actor {
    this.counter += 1

    const actor = Actor.of(this.counter, peer)
    this.active.push(actor)
    this.seats.set(peer, actor)

    return actor
  }

  /**
   * Gives a connection its old seat back
   * @param actor the seat
   * @param peer who sits down
   */
  private reactivate(actor: Actor, peer: GamePeer): Actor {
    actor.expiry?.cancel()
    actor.expiry = null
    actor.peer = peer
    actor.deactivatedAt = null

    this.inactive.splice(this.inactive.indexOf(actor), 1)
    this.active.push(actor)
    this.seats.set(peer, actor)
    this.groups.resume(actor)

    return actor
  }

  /**
   * Makes the connected actor with the lowest number the master client
   */
  private elect(): void {
    this.master = this.numbers.reduce<number>(
      (lowest: number, number: number): number =>
        lowest === 0 || number < lowest ? number : lowest,
      0,
    )
    this.properties.set(
      Room.key(GameProperty.MASTER_CLIENT_ID),
      PhotonValue.int(this.master),
    )
  }

  /**
   * Takes over the options of the request that made the room, or says why not
   * @param setup the request as the room needs it
   */
  private furnish(setup: EntrySetup): Fault | null {
    const longest = this.services.configuration.maxEmptyRoomTtl

    this.flags = setup.flags
    this.properties.deleteNull = this.has(RoomOptionFlag.DELETE_NULL_PROPS)
    if (setup.emptyRoomTtl > longest) {
      return Fault.invalid(
        ErrorMessage.MAX_TTL_EXCEEDED,
        setup.emptyRoomTtl,
        longest,
      )
    }

    this.properties.merge(setup.properties)
    if (setup.expectedUsers !== null) {
      this.properties.set(
        Room.key(GameProperty.EXPECTED_USERS),
        Room.names(setup.expectedUsers),
      )
    }

    if (setup.emptyRoomTtl !== 0) {
      this.properties.set(
        Room.key(GameProperty.EMPTY_ROOM_TTL),
        PhotonValue.int(setup.emptyRoomTtl),
      )
    }

    if (setup.playerTtl !== 0) {
      this.properties.set(
        Room.key(GameProperty.PLAYER_TTL),
        PhotonValue.int(setup.playerTtl),
      )
    }

    return null
  }

  /**
   * Keeps seats for some users and says who's new, or null if there's no room
   * @param users user ids to keep a seat for
   */
  private reserve(users: readonly string[]): readonly string[] | null {
    const added = users.filter(
      (user: string): boolean => !this.expected.includes(user),
    )
    const limit = this.maxPlayers
    const taken = this.active.length + this.awaited + this.pending(added)
    if (limit !== 0 && taken > limit) return null

    let seats = this.active.length + this.inactive.length + this.awaited
    for (const user of added) {
      if (this.user(user) !== null) continue
      if (limit !== 0 && seats === limit) return null
      seats += 1
    }

    this.expected.push(...added)
    return added
  }

  /**
   * Remembers which properties lobbies show
   * @param properties room properties of a request
   */
  private list(properties: PhotonHashtable): void {
    const key = Room.key(GameProperty.PROPS_LISTED_IN_LOBBY)
    if (!properties.has(key)) return

    this.filter = WellKnownProperties.filter(properties.get(key))
  }

  /**
   * The properties of a table that lobbies show
   * @param table properties to pick from
   */
  private listed(table: PhotonHashtable): PhotonHashtable {
    const filter = this.filter
    const shown =
      filter === null
        ? null
        : new Set<string | null>(
            filter.map<string | null>(
              (key: PhotonValue): string | null => key.identity,
            ),
          )
    const hidden = new Set<string | null>(
      [
        GameProperty.MAX_PLAYERS,
        GameProperty.IS_OPEN,
        GameProperty.IS_VISIBLE,
        GameProperty.PROPS_LISTED_IN_LOBBY,
      ].map<string | null>(
        (code: number): string | null => Room.key(code).identity,
      ),
    )
    const listed = PhotonHashtable.of()

    for (const [key, value] of table.entries()) {
      const identity = key.identity
      if (shown === null ? hidden.has(identity) : !shown.has(identity)) continue
      listed.set(key, value)
    }

    return listed
  }

  /**
   * What a joiner learns about the room
   * @param joiner who got in
   * @param setup the request as the room needs it
   */
  private entry(joiner: Actor, setup: EntrySetup): RoomEntry {
    const publish = this.has(RoomOptionFlag.PUBLISH_USER_ID)
    const everyone = [...this.active, ...this.inactive]
    const players = PhotonHashtable.of()

    for (const actor of this.quiet ? [] : everyone) {
      const self = actor === joiner && !(setup.rejoining && actor.active)
      if (self || (actor.properties.size === 0 && !publish)) continue

      const table = actor.properties.all()
      if (!actor.active) {
        table.set(Room.key(ActorProperty.IS_INACTIVE), PhotonValue.bool(true))
      }

      if (publish) {
        table.set(
          Room.key(ActorProperty.USER_ID),
          PhotonValue.string(actor.userId),
        )
      }

      players.set(PhotonValue.int(actor.number), PhotonValue.hashtable(table))
    }

    return RoomEntry.of(
      joiner.number,
      this.suppressed
        ? null
        : everyone.map<number>((actor: Actor): number => actor.number),
      this.properties.all(),
      players.size === 0 ? null : players,
      this.flags,
    )
  }

  /**
   * Tells every connected actor who got in
   * @param joiner who got in
   * @param setup the request as the room needs it
   */
  private announce(joiner: Actor, setup: EntrySetup): void {
    if (this.suppressed) return

    let properties: PhotonHashtable | null = null
    if (setup.broadcast) {
      properties = PropertyBag.copy(setup.actorProperties)
      if (this.has(RoomOptionFlag.PUBLISH_USER_ID)) {
        properties.set(
          Room.key(ActorProperty.USER_ID),
          PhotonValue.string(joiner.userId),
        )
      }
    }

    this.tell(
      this.active,
      JoinEvent.of(joiner.number, this.numbers, properties),
    )
  }

  /**
   * Sends a joiner every cached event
   * @param peer who got in
   * @param from first room cache slice to send
   */
  private replay(peer: GamePeer, from: number): void {
    for (const event of this.actorCache.replay()) {
      peer.send(CustomEvent.of(event.code, event.actor, event.data))
    }

    for (const slice of this.roomCache.replay(from)) {
      if (slice.index !== 0) {
        peer.send(CacheSliceChangedEvent.of(slice.index, 0))
      }

      for (const event of slice.events) {
        peer.send(CustomEvent.of(event.code, event.actor, event.data))
      }
    }
  }

  /**
   * Answers a failed join and undoes what it did
   * @param peer who was refused
   * @param setup the request as the room needs it
   * @param fault why
   * @param actor the seat it already got, or null
   */
  protected reject(
    peer: GamePeer,
    setup: EntrySetup,
    fault: Fault,
    actor: Actor | null,
  ): void {
    peer.send(setup.refuse(fault))

    if (actor === null) {
      const refused: GameChanges = { failedToAdd: [peer.userId] }
      this.report(refused)
    } else {
      this.remove(actor, true)
    }

    this.release(peer)
    peer.part(this.services.clock, this.services.configuration.disconnectDelay)
  }

  /**
   * Keeps the seat of an actor that went away
   * @param actor who went away
   */
  private deactivate(actor: Actor): void {
    const ttl = this.playerTtl
    const leading = this.master === actor.number

    this.groups.suspend(actor)
    if (actor.peer !== null) this.seats.delete(actor.peer)
    actor.peer = null
    actor.deactivatedAt = this.services.clock.now()
    this.active.splice(this.active.indexOf(actor), 1)
    this.inactive.push(actor)

    if (ttl > 0 && ttl < Room.FOREVER) {
      actor.expiry = this.services.clock.after(ttl, (): void => {
        this.expire(actor)
      })
    }

    if (leading) this.elect()
    if (!this.suppressed && this.active.length > 0) {
      this.tell(
        this.active,
        LeaveEvent.of(
          actor.number,
          this.numbers,
          true,
          leading ? this.master : null,
        ),
      )
    }

    const away: GameChanges = { inactiveUsers: [actor.userId] }
    this.report(away)
  }

  /**
   * Takes out an actor whose time away ran out
   * @param actor who stayed away
   */
  protected expire(actor: Actor): void {
    actor.expiry = null
    if (this.closed || !this.inactive.includes(actor)) return

    this.remove(actor, false)
  }

  /**
   * Takes an actor out for good
   * @param actor who's out
   * @param failed whether its join never finished
   */
  private remove(actor: Actor, failed: boolean): void {
    const peer = actor.peer
    const leading = this.master === actor.number
    const known = peer === null || peer.stage >= JoinStage.EVENTS_PUBLISHED
    const list = actor.active ? this.active : this.inactive

    list.splice(list.indexOf(actor), 1)
    if (this.has(RoomOptionFlag.DELETE_CACHE_ON_LEAVE)) {
      this.actorCache.forget(actor.number)
      this.roomCache.forget(actor.number)
    }

    actor.expiry?.cancel()
    actor.expiry = null
    if (actor.peer !== null) this.seats.delete(actor.peer)
    actor.peer = null
    this.groups.forget(actor)

    if (leading) this.elect()
    if (known && !this.suppressed && this.active.length > 0) {
      this.tell(
        this.active,
        LeaveEvent.of(
          actor.number,
          this.numbers,
          false,
          leading ? this.master : null,
        ),
      )
    }

    const gone: GameChanges = failed
      ? { failedToAdd: [actor.userId] }
      : { removedUsers: [actor.userId] }
    this.report(gone)
    peer?.part(this.services.clock, this.services.configuration.disconnectDelay)
  }

  /**
   * Whether one more forwarded operation is over the limit
   * @param webFlags web flags of the request, or null
   */
  private throttled(webFlags: number | null): boolean {
    const limit = this.services.configuration.httpForwardLimit
    if (limit <= 0 || ((webFlags ?? 0) & WebFlag.HTTP_FORWARD) === 0) {
      return false
    }

    const second = Math.floor(this.services.clock.now() / 1000)
    if (second !== this.forwardSecond) {
      this.forwardSecond = second
      this.forwardCount = 0
    }

    this.forwardCount += 1
    return this.forwardCount > limit
  }

  /**
   * Handles a raised event and says why it failed, or null
   * @param peer who raised it
   * @param packet what the client sent
   */
  private raised(peer: GamePeer, packet: RaiseEventRequest): Fault | null {
    const everyone = this.active.length + this.inactive.length
    if ((packet.actors?.length ?? 0) > 2 * everyone) {
      return Fault.invalid('Actors excceds CurrentPlayers count')
    }

    const sender = this.playing(peer)
    if (sender === null) return null
    if (this.throttled(packet.webFlags)) {
      return Fault.of(
        ErrorCode.HTTP_LIMIT_REACHED,
        ErrorMessage.HTTP_FORWARDED_OPERATIONS_LIMIT_REACHED,
      )
    }

    if (packet.eventCode > EventRange.LAST_RAISABLE) {
      return Fault.invalid(
        ErrorMessage.SIMULATES_PHOTON_EVENT,
        EventRange.LAST_RAISABLE,
      )
    }

    return this.spread(sender, packet)
  }

  /**
   * Carries out a raised event that passed its checks, or says why not
   * @param sender who raised it
   * @param packet what the client sent
   */
  protected spread(sender: Actor, packet: RaiseEventRequest): Fault | null {
    const targets = [...new Set<number>(packet.actors ?? [])]
    const caching = packet.caching
    if (caching >= EventCaching.SLICE_INCREASE_INDEX) {
      return this.slice(sender, packet)
    }

    if (caching === EventCaching.REMOVE_FROM_ROOM_CACHE) {
      this.roomCache.remove(packet.eventCode, packet.actors, packet.data)
      sender.send(RaiseEventResponse.success().to(packet))
      return null
    }

    if (caching === EventCaching.REMOVE_FROM_ROOM_CACHE_FOR_ACTORS_LEFT) {
      this.roomCache.prune(new Set<number>(this.numbers))
      sender.send(RaiseEventResponse.success().to(packet))
      return null
    }

    let recipients: readonly Actor[]
    let cacheable = false

    if (targets.length > 0) {
      recipients = this.active.filter((actor: Actor): boolean =>
        targets.includes(actor.number),
      )
    } else if (packet.group !== 0) {
      recipients = [...this.groups.of(packet.group)].filter(
        (actor: Actor): boolean => actor !== sender,
      )
    } else if (packet.receiverGroup === ReceiverGroup.ALL) {
      recipients = [...this.active]
      cacheable = true
    } else if (packet.receiverGroup === ReceiverGroup.OTHERS) {
      recipients = this.active.filter(
        (actor: Actor): boolean => actor !== sender,
      )
      cacheable = true
    } else if (packet.receiverGroup === ReceiverGroup.MASTER_CLIENT) {
      recipients = this.active.filter(
        (actor: Actor): boolean => actor.number === this.master,
      )
      if (recipients.length === 0) return null
    } else {
      return Fault.invalid(
        `${ErrorMessage.INVALID_RECEIVER_GROUP}{0}`,
        packet.receiverGroup,
      )
    }

    if (cacheable && caching !== EventCaching.DO_NOT_CACHE && !this.discarded) {
      const fault = this.keep(sender, packet)
      if (fault !== null) return fault
    }

    if (this.discarded) this.overflow()

    this.tell(
      recipients,
      CustomEvent.of(packet.eventCode, sender.number, packet.data).via(
        packet.travel,
      ),
    )

    return null
  }

  /**
   * Puts a raised event in a cache, or says why not
   * @param sender who raised it
   * @param packet what the client sent
   */
  private keep(sender: Actor, packet: RaiseEventRequest): Fault | null {
    const code = packet.eventCode
    const data = packet.data

    switch (packet.caching) {
      case EventCaching.MERGE_CACHE:
        if (!ActorCache.suits(data)) return Room.unsuited('MergeCache')
        this.actorCache.merge(sender.number, code, data)
        return null
      case EventCaching.REPLACE_CACHE:
        if (!ActorCache.suits(data)) return Room.unsuited('ReplaceCache')
        this.actorCache.replace(sender.number, code, data)
        return null
      case EventCaching.REMOVE_CACHE:
        if (!ActorCache.suits(data)) return Room.unsuited('RemoveCache')
        this.actorCache.remove(sender.number, code)
        return null
      case EventCaching.ADD_TO_ROOM_CACHE:
        this.roomCache.add(sender.number, code, data)
        return null
      case EventCaching.ADD_TO_ROOM_CACHE_GLOBAL:
        this.roomCache.add(0, code, data)
        return null
      default:
        return Fault.invalid("Unknown cache operation '{0}'.", packet.caching)
    }
  }

  /**
   * The refusal for content an actor cache can't hold
   * @param operation name of the cache operation
   */
  private static unsuited(operation: string): Fault {
    return Fault.invalid(
      "Cache operation '{0}' requires a Hashtable as event data.",
      operation,
    )
  }

  /**
   * Closes the room after a cache passed its limit and tells everyone
   */
  private overflow(): void {
    const closing = this.isOpen

    if (closing) {
      const closed = Room.single(GameProperty.IS_OPEN, PhotonValue.bool(false))
      this.properties.merge(closed)
      this.tell(this.active, PropertiesChangedEvent.of(0, 0, closed))
      const shut: GameChanges = { isOpen: false }
      this.report(shut)
    }

    this.tell(
      this.active,
      ErrorInfoEvent.of(
        closing
          ? ErrorMessage.ROOM_CLOSED_CACHED_EVENTS_LIMIT_EXCEEDED
          : ErrorMessage.CACHED_EVENTS_LIMIT_EXCEEDED,
      ),
    )
  }

  /**
   * Moves or purges cache slices, or says why not
   * @param sender who asked
   * @param packet what the client sent
   */
  private slice(sender: Actor, packet: RaiseEventRequest): Fault | null {
    const index = packet.cacheSliceIndex
    const before = this.roomCache.current
    let fault: Fault | null

    switch (packet.caching) {
      case EventCaching.SLICE_INCREASE_INDEX:
        fault = this.roomCache.increase()
        break
      case EventCaching.SLICE_SET_INDEX:
        fault =
          index === null
            ? Fault.invalid('SliceSetIndex: Missing paramter CacheSliceIndex.')
            : this.roomCache.move(index)
        break
      case EventCaching.SLICE_PURGE_INDEX:
        return index === null
          ? Fault.invalid('SlicePurgeIndex: Missing paramter CacheSliceIndex.')
          : this.roomCache.purge(index)
      case EventCaching.SLICE_PURGE_UP_TO_INDEX:
        return index === null
          ? Fault.invalid(
              'SlicePurgeUpToIndex: Missing paramter CacheSliceIndex.',
            )
          : this.roomCache.purgeBelow(index)
      default:
        return Fault.invalid('Unknown cache operation={0}.', packet.caching)
    }

    if (fault !== null || this.roomCache.current === before) return fault

    this.tell(
      this.active,
      CacheSliceChangedEvent.of(this.roomCache.current, sender.number),
    )

    return null
  }

  /**
   * Property keys as a bag knows them
   * @param keys keys as the client sent them
   * @param json whether the client speaks JSON
   * @param codes property codes a JSON client sends as text
   */
  private keys(
    keys: readonly PhotonValue[],
    json: boolean,
    codes: readonly number[],
  ): readonly PhotonValue[] {
    if (!json) return keys

    return keys.map<PhotonValue>((key: PhotonValue): PhotonValue => {
      const code = Number(key.text() ?? '')
      return codes.includes(code) ? PhotonValue.byte(code) : key
    })
  }

  /**
   * Who hears about a property change
   * @param sender who made it
   * @param packet what the client sent
   * @param swapping whether expected values came along
   */
  private audience(
    sender: Actor,
    packet: SetPropertiesRequest,
    swapping: boolean,
  ): readonly Actor[] {
    if (!packet.broadcast && !swapping) return []
    if (swapping || this.has(RoomOptionFlag.BROADCAST_PROPS_CHANGE_TO_ALL)) {
      return [...this.active]
    }

    return this.active.filter((actor: Actor): boolean => actor !== sender)
  }

  /**
   * The actor behind a property request, or why there's none
   * @param peer who's changing properties
   * @param packet what the client sent
   */
  private setter(peer: GamePeer, packet: SetPropertiesRequest): Actor | Fault {
    const sender = this.playing(peer)
    if (sender === null) {
      return Fault.invalid(ErrorMessage.PEER_NOT_JOINED_TO_ROOM)
    }

    return this.throttled(packet.webFlags)
      ? Fault.of(
          ErrorCode.HTTP_LIMIT_REACHED,
          ErrorMessage.HTTP_FORWARDED_OPERATIONS_LIMIT_REACHED,
        )
      : sender
  }

  /**
   * Changes properties of the room or of one actor and says why it failed, or null
   * @param peer who's changing them
   * @param packet what the client sent
   */
  protected altered(
    peer: GamePeer,
    packet: SetPropertiesRequest,
  ): Fault | null {
    return packet.actorNumber > 0
      ? this.changeActor(peer, packet)
      : this.changeRoom(peer, packet)
  }

  /**
   * Changes the properties of one actor and says why it failed, or null
   * @param peer who's changing them
   * @param packet what the client sent
   */
  private changeActor(
    peer: GamePeer,
    packet: SetPropertiesRequest,
  ): Fault | null {
    const sender = this.setter(peer, packet)
    if (sender instanceof Fault) return sender

    const target = this.numbered(packet.actorNumber)
    if (target === null) {
      return Fault.invalid(ErrorMessage.ACTOR_NOT_FOUND, packet.actorNumber)
    }

    const joining =
      target.peer !== null && target.peer.stage !== JoinStage.COMPLETE
    if (packet.broadcast && joining) {
      return Fault.invalid(
        ErrorMessage.ACTOR_JOINING_NOT_COMPLETE,
        packet.actorNumber,
      )
    }

    const expected = EntrySetup.promoted(
      packet.expectedValues,
      peer.json,
      JsonKeys.ACTOR,
    )
    const properties = EntrySetup.stripped(
      EntrySetup.promoted(packet.properties, peer.json, JsonKeys.ACTOR),
    )
    const swapping = expected !== null && expected.size > 0
    const unmet = target.properties.swap(properties, swapping ? expected : null)
    if (unmet !== null) return Fault.of(ErrorCode.OPERATION_INVALID, unmet)

    peer.send(SetPropertiesResponse.success().to(packet))
    this.tell(
      this.quiet ? [] : this.audience(sender, packet, swapping),
      PropertiesChangedEvent.of(sender.number, target.number, properties).via(
        packet.travel,
      ),
    )

    return null
  }

  /**
   * Changes the properties of the room and says why it failed, or null
   * @param peer who's changing them
   * @param packet what the client sent
   */
  private changeRoom(
    peer: GamePeer,
    packet: SetPropertiesRequest,
  ): Fault | null {
    const known = WellKnownProperties.read(
      EntrySetup.promoted(packet.properties, peer.json, JsonKeys.ROOM),
    )
    if (known.fault !== null) {
      return Fault.of(ErrorCode.OPERATION_INVALID, known.fault)
    }

    const sender = this.setter(peer, packet)
    if (sender instanceof Fault) return sender

    const wanted = WellKnownProperties.read(
      EntrySetup.promoted(packet.expectedValues, peer.json, JsonKeys.ROOM),
    )
    const expected =
      wanted.fault === null ? wanted.properties : packet.expectedValues
    const swapping = expected !== null && expected.size > 0
    const before = this.properties.all()
    const seats = [...this.expected]
    const state = [this.maxPlayers, this.isOpen, this.isVisible] as const

    const fault = this.revise(known, swapping ? expected : null)
    if (fault !== null) {
      this.properties.restore(before)
      this.expected = seats
      return fault
    }

    peer.send(SetPropertiesResponse.success().to(packet))
    this.tell(
      this.audience(sender, packet, swapping),
      PropertiesChangedEvent.of(sender.number, 0, known.properties).via(
        packet.travel,
      ),
    )
    this.publish(known, state)

    return null
  }

  /**
   * Writes checked room properties and says why it failed, or null
   * @param known the properties after their type check
   * @param expected values the room must hold first, or null
   */
  private revise(
    known: WellKnownProperties,
    expected: PhotonHashtable | null,
  ): Fault | null {
    const longest = this.services.configuration.maxEmptyRoomTtl
    const stay = known.number(GameProperty.EMPTY_ROOM_TTL)
    if (stay !== null && stay > longest) {
      return Fault.invalid(
        ErrorMessage.SET_PROPERTIES_MAX_TTL_EXCEEDED,
        stay,
        longest,
      )
    }

    const leader = known.number(GameProperty.MASTER_CLIENT_ID)
    if (leader !== null && !this.numbers.includes(leader)) {
      return Fault.invalid(
        "MasterClientId value '{0}' is invalid. No actor with such number",
        leader,
      )
    }

    if (known.has(GameProperty.EXPECTED_USERS) && expected === null) {
      return Fault.invalid('ExpectedUsers may be updated only in CAS mode')
    }

    const limit = known.number(GameProperty.MAX_PLAYERS) ?? 0
    if (limit !== 0 && limit < this.active.length + this.inactive.length) {
      return Fault.invalid(
        'new MaxPlayer can not be less then current amount of players',
      )
    }

    const unmet = this.properties.swap(known.properties, expected)
    if (unmet !== null) return Fault.of(ErrorCode.OPERATION_INVALID, unmet)

    if (leader !== null) this.master = leader
    this.list(known.properties)

    return known.has(GameProperty.EXPECTED_USERS)
      ? this.reseat(known, expected)
      : null
  }

  /**
   * Swaps the list of kept seats and says why it failed, or null
   * @param known the properties after their type check
   * @param expected values the room held first, or null
   */
  private reseat(
    known: WellKnownProperties,
    expected: PhotonHashtable | null,
  ): Fault | null {
    const key = Room.key(GameProperty.EXPECTED_USERS)
    const old = WellKnownProperties.users(expected?.get(key) ?? null) ?? []
    const users =
      WellKnownProperties.users(known.value(GameProperty.EXPECTED_USERS)) ?? []
    if (users.includes('')) {
      return Fault.invalid(ErrorMessage.SLOT_CAN_NOT_HAVE_EMPTY_NAME)
    }

    const kept = this.expected.filter(
      (user: string): boolean => !old.includes(user) || users.includes(user),
    )
    const seats = [...new Set<string>([...kept, ...users])]
    const limit = this.maxPlayers
    const taken =
      this.active.length + this.inactive.length + this.pending(seats)
    if (limit !== 0 && taken > limit) {
      return Fault.invalid('Not enough places to reserve all requested slots')
    }

    this.expected = seats
    return null
  }

  /**
   * Tells the Master about changed room properties if it cares
   * @param known the properties that were written
   * @param state player limit, open and visible as they were before
   */
  private publish(
    known: WellKnownProperties,
    state: readonly [number, boolean, boolean],
  ): void {
    const herald = this.services.herald
    const refiltered = known.has(GameProperty.PROPS_LISTED_IN_LOBBY)
    const reseated = known.has(GameProperty.EXPECTED_USERS)
    const limited =
      known.has(GameProperty.MAX_PLAYERS) && this.maxPlayers !== state[0]
    const opened = known.has(GameProperty.IS_OPEN) && this.isOpen !== state[1]
    const shown =
      known.has(GameProperty.IS_VISIBLE) && this.isVisible !== state[2]
    const listed = this.listed(
      refiltered ? this.properties.all() : known.properties,
    )
    if (
      !limited &&
      !opened &&
      !shown &&
      !refiltered &&
      !reseated &&
      listed.size === 0
    ) {
      return
    }

    const changes: GameChanges = {
      maxPlayers: limited ? this.maxPlayers : null,
      isOpen: opened ? this.isOpen : null,
      isVisible: shown ? this.isVisible : null,
      expectedUsers: reseated ? [...this.expected] : null,
      propertyFilter:
        refiltered && this.filter !== null ? herald.filter(this.filter) : null,
      properties: listed.size === 0 ? null : herald.properties(listed),
    }
    this.report(changes)
  }
}
