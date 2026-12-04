import { ActorProperty } from '../../balancing/code/actor/index.ts'
import { ErrorCode } from '../../balancing/code/error/index.ts'
import { GameProperty } from '../../balancing/code/game/index.ts'
import { JoinMode } from '../../balancing/code/join/index.ts'
import { RoomOptionFlag } from '../../balancing/code/room/index.ts'
import { WebFlag } from '../../balancing/code/web/index.ts'
import { ErrorInfoEvent } from '../../balancing/packet/event/error/index.ts'
import type { ChangeGroupsRequest } from '../../balancing/packet/groups/request/index.ts'
import type { LeaveRequest } from '../../balancing/packet/leave/request/index.ts'
import type { GetPropertiesRequest } from '../../balancing/packet/properties/get/request/index.ts'
import type { SetPropertiesRequest } from '../../balancing/packet/properties/set/request/index.ts'
import type { RaiseEventRequest } from '../../balancing/packet/raise/request/index.ts'
import { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import { LeaveReason, LeaveReasons } from '../../hooks/reason/index.ts'
import type { HookReply } from '../../hooks/reply/index.ts'
import {
  type HookActor,
  type HookGame,
  HookRequest,
} from '../../hooks/request/index.ts'
import type { HookLane, HookSender } from '../../hooks/sender/index.ts'
import type {
  HookRoutes,
  WebHookConfiguration,
} from '../../hooks/settings/index.ts'
import { GameStates } from '../../hooks/state/index.ts'
import { JsonValues } from '../../message/json/values/index.ts'
import type { Actor } from '../actor/index.ts'
import type { EntrySetup } from '../entry/index.ts'
import { Fault } from '../fault/index.ts'
import type { GamePeer } from '../peer/index.ts'
import type { GameChanges } from '../report/index.ts'
import { Room, type RoomServices } from '../room/index.ts'
import type { RoomSnapshot } from '../snapshot/index.ts'
import { JoinStage } from '../stage/index.ts'
import { WellKnownProperties } from '../wellknown/index.ts'

/**
 * Sends a request to the room that took the place of a closed one
 */
export type Reentry = (peer: GamePeer, setup: EntrySetup) => void

/**
 * A room that tells a web service what happens in it
 * @class
 */
export class HookedRoom extends Room {
  /**
   * Name the plugin goes by
   */
  private static readonly PLUGIN: string = 'Webhooks'

  /**
   * Paths, switches and the listener for failures
   */
  private readonly hooks: WebHookConfiguration

  /**
   * Where each hook goes
   */
  private readonly routes: HookRoutes

  /**
   * Posts the hooks in order
   */
  private readonly lane: HookLane

  /**
   * What every hook says about the room
   */
  private readonly game: HookGame

  /**
   * Hands a late request to the room that came after
   */
  private readonly reenter: Reentry

  /**
   * Operations that wait for a hook's answer, oldest first
   */
  private readonly backlog: (() => void)[]

  /**
   * Whether a hook's answer is awaited
   */
  private held: boolean

  /**
   * Whether the room was created or loaded
   */
  private opened: boolean

  /**
   * @param name its name
   * @param application application it belongs to
   * @param version version of that application
   * @param services what every room shares
   * @param dispose takes the room off the server's list
   * @param sender posts the hooks
   * @param key what the server files the room under
   * @param reenter hands a late request to the room that came after
   */
  public constructor(
    name: string,
    application: string,
    version: string,
    services: RoomServices,
    dispose: (room: Room) => void,
    sender: HookSender,
    key: string,
    reenter: Reentry,
  ) {
    super(name, application, version, services, dispose)

    const routes = sender.configuration.routes(application, version)

    this.hooks = sender.configuration
    this.routes = routes
    this.lane = sender.lane(key)
    this.game = {
      gameId: name,
      appId: routes.appId,
      appVersion: routes.appVersion,
      region: routes.region,
    }
    this.reenter = reenter
    this.backlog = []
    this.held = false
    this.opened = false
  }

  /**
   * Name a request gives itself, or empty
   * @param setup the request as the room needs it
   */
  private static nickname(setup: EntrySetup): string {
    return (
      setup.actorProperties
        .get(PhotonValue.byte(ActorProperty.PLAYER_NAME))
        ?.text() ?? ''
    )
  }

  /**
   * The properties of a request that lobbies show
   * @param properties room properties of the request
   * @param keys property keys lobbies show
   */
  private static listed(
    properties: PhotonHashtable,
    keys: readonly PhotonValue[],
  ): PhotonHashtable {
    const listed = PhotonHashtable.of()

    for (const key of keys) {
      const value = properties.get(key)
      if (value !== null) listed.set(key, value)
    }

    return listed
  }

  /**
   * The options of a request that makes a room, as the plugin lists them
   * @param setup the request as the room needs it
   */
  private static options(setup: EntrySetup): Record<string, unknown> {
    const known = setup.properties
    const limit = known.get(PhotonValue.byte(GameProperty.MAX_PLAYERS))
    const open = known.get(PhotonValue.byte(GameProperty.IS_OPEN))
    const visible = known.get(PhotonValue.byte(GameProperty.IS_VISIBLE))
    const listed = known.get(
      PhotonValue.byte(GameProperty.PROPS_LISTED_IN_LOBBY),
    )
    const flags = setup.flags
    const options: Record<string, unknown> = {}

    if ((limit?.integer() ?? 0) !== 0) options['MaxPlayers'] = limit?.integer()
    if (open?.flag() === false) options['IsOpen'] = false
    if (visible?.flag() === false) options['IsVisible'] = false

    options['LobbyId'] = setup.lobby?.name ?? null
    options['LobbyType'] = setup.lobby?.type ?? 0
    if (listed !== null) {
      options['CustomProperties'] = JsonValues.write(
        PhotonValue.hashtable(
          HookedRoom.listed(known, WellKnownProperties.filter(listed)),
        ),
      )
    }

    options['EmptyRoomTTL'] = setup.emptyRoomTtl
    options['PlayerTTL'] = setup.playerTtl
    options['CheckUserOnJoin'] =
      (flags & RoomOptionFlag.CHECK_USER_ON_JOIN) !== 0
    options['DeleteCacheOnLeave'] =
      (flags & RoomOptionFlag.DELETE_CACHE_ON_LEAVE) !== 0
    options['SuppressRoomEvents'] =
      (flags & RoomOptionFlag.SUPPRESS_ROOM_EVENTS) !== 0
    options['PublishUserId'] = (flags & RoomOptionFlag.PUBLISH_USER_ID) !== 0
    options['ExpectedUsers'] = setup.expectedUsers

    return options
  }

  /**
   * Lets a connection in, or queues it behind a hook
   * @param peer who's asking
   * @param setup the request as the room needs it
   */
  public override enter(peer: GamePeer, setup: EntrySetup): void {
    this.run((): void => {
      this.admit(peer, setup)
    })
  }

  /**
   * Takes a connection out because it asked
   * @param peer who's leaving
   * @param packet what the client sent
   */
  public override leave(peer: GamePeer, packet: LeaveRequest): void {
    this.run((): void => {
      const actor = this.playing(peer)
      const cookie = ((packet.webFlags ?? 0) & WebFlag.SEND_AUTH_COOKIE) !== 0

      if (actor !== null) {
        const leaver: HookActor = {
          number: actor.number,
          userId: peer.userId,
          nickname: actor.nickname,
          authCookie: cookie ? peer.authCookie : null,
        }
        this.parted(
          leaver,
          LeaveReason.LEAVE_REQUEST,
          packet.isInactive && this.playerTtl !== 0,
        )
      }

      super.leave(peer, packet)
    })
  }

  /**
   * Takes a connection out because it closed
   * @param peer who's gone
   */
  public override disconnected(peer: GamePeer): void {
    this.run((): void => {
      if (peer.room === this) {
        const actor = this.playing(peer)
        const leaver: HookActor = {
          number: actor?.number ?? -1,
          userId: peer.userId,
          nickname: actor?.nickname ?? '',
          authCookie: null,
        }
        this.parted(
          leaver,
          peer.reason ?? LeaveReasons.closing(peer.channel),
          peer.stage === JoinStage.COMPLETE && this.playerTtl !== 0,
        )
      }

      super.disconnected(peer)
    })
  }

  /**
   * Sends an event around, keeps it, or changes the cache
   * @param peer who raised it
   * @param packet what the client sent
   */
  public override raise(peer: GamePeer, packet: RaiseEventRequest): void {
    this.run((): void => {
      super.raise(peer, packet)
    })
  }

  /**
   * Changes properties of the room or of one actor
   * @param peer who's changing them
   * @param packet what the client sent
   */
  public override change(peer: GamePeer, packet: SetPropertiesRequest): void {
    this.run((): void => {
      super.change(peer, packet)
    })
  }

  /**
   * Answers with properties of the room, its actors, or both
   * @param peer who's asking
   * @param packet what the client sent
   */
  public override inspect(peer: GamePeer, packet: GetPropertiesRequest): void {
    this.run((): void => {
      super.inspect(peer, packet)
    })
  }

  /**
   * Moves a connection in and out of interest groups
   * @param peer who's changing its groups
   * @param packet what the client sent
   */
  public override regroup(peer: GamePeer, packet: ChangeGroupsRequest): void {
    this.run((): void => {
      super.regroup(peer, packet)
    })
  }

  /**
   * Tells the Master something about the room and whether it's saved
   * @param changes what's new
   */
  public override report(changes: GameChanges): void {
    const reported: GameChanges = {
      ...changes,
      isPersistent: this.routes.persistent,
    }
    super.report(reported)
  }

  /**
   * Ends the room and saves it
   */
  public override close(): void {
    if (this.closed) return

    const farewell = this.opened ? this.farewell() : null
    super.close()

    if (farewell !== null) this.finish(farewell)
    this.lane.release()
  }

  /**
   * Whether a request may start this room
   * @param setup the request as the room needs it
   */
  protected override creatable(setup: EntrySetup): boolean {
    return this.routes.persistent || super.creatable(setup)
  }

  /**
   * Why the plugin isn't the one a request names, or null
   * @param wanted plugin the request names, null for none
   */
  protected override mismatch(wanted: string | null): Fault | null {
    if (wanted === HookedRoom.PLUGIN) return null

    return wanted === null
      ? Fault.of(
          ErrorCode.PLUGIN_MISMATCH,
          "Room is setup with unexpected plugin '{0}' - instead of default (none).",
          HookedRoom.PLUGIN,
        )
      : Fault.of(
          ErrorCode.PLUGIN_MISMATCH,
          "Plugin Mismatch requested='{0}' got='{1}'",
          wanted,
          HookedRoom.PLUGIN,
        )
  }

  /**
   * Answers a failed join, tells the web service and undoes what the join did
   * @param peer who was refused
   * @param setup the request as the room needs it
   * @param fault why
   * @param actor the seat it already got, or null
   */
  protected override reject(
    peer: GamePeer,
    setup: EntrySetup,
    fault: Fault,
    actor: Actor | null,
  ): void {
    if (peer.stage > JoinStage.CREATING_OR_LOADING_GAME) {
      const leaver: HookActor = {
        number: actor?.number ?? -1,
        userId: actor?.userId ?? peer.userId,
        nickname: actor?.nickname ?? HookedRoom.nickname(setup),
        authCookie: null,
      }
      this.parted(leaver, LeaveReason.SERVER_DISCONNECT, false)
    }

    super.reject(peer, setup, fault, actor)
  }

  /**
   * Takes out an actor whose time away ran out and tells the web service
   * @param actor who stayed away
   */
  protected override expire(actor: Actor): void {
    this.run((): void => {
      if (!this.closed && this.inactive.includes(actor)) {
        const leaver: HookActor = {
          number: actor.number,
          userId: actor.userId,
          nickname: actor.nickname,
          authCookie: null,
        }
        this.parted(leaver, LeaveReason.PLAYER_TTL_TIMED_OUT, false)
      }

      super.expire(actor)
    })
  }

  /**
   * Carries out a raised event and forwards it
   * @param sender who raised it
   * @param packet what the client sent
   */
  protected override spread(
    sender: Actor,
    packet: RaiseEventRequest,
  ): Fault | null {
    const fault = super.spread(sender, packet)
    const flags = packet.webFlags ?? 0
    const url = this.routes.event
    if ((flags & WebFlag.HTTP_FORWARD) === 0 || url === '') return fault

    this.forward(
      HookRequest.event(
        url,
        this.game,
        this.author(sender, flags),
        packet.eventCode,
        packet.data === null ? null : JsonValues.write(packet.data),
        this.state(flags),
      ),
      flags,
    )

    return fault
  }

  /**
   * Changes properties and forwards the change
   * @param peer who's changing them
   * @param packet what the client sent
   */
  protected override altered(
    peer: GamePeer,
    packet: SetPropertiesRequest,
  ): Fault | null {
    const sender = this.playing(peer)
    const fault = super.altered(peer, packet)
    const flags = packet.webFlags ?? 0
    const url = this.routes.properties
    const forwarded = (flags & WebFlag.HTTP_FORWARD) !== 0 && url !== ''
    if (fault !== null || sender === null || !forwarded) return fault

    this.forward(
      HookRequest.properties(
        url,
        this.game,
        this.author(sender, flags),
        Math.max(packet.actorNumber, 0),
        JsonValues.write(PhotonValue.hashtable(packet.properties)),
        this.state(flags),
      ),
      flags,
    )

    return null
  }

  /**
   * Runs an operation now, or after the hook that's being awaited
   * @param task the operation
   */
  private run(task: () => void): void {
    if (this.held) {
      this.backlog.push(task)
      return
    }

    task()
  }

  /**
   * Runs what waited for a hook's answer
   */
  private resume(): void {
    this.held = false

    while (this.free) {
      const next = this.backlog.shift()
      if (next === undefined) return

      next()
    }
  }

  /**
   * Whether operations run right away
   */
  private get free(): boolean {
    return !this.held
  }

  /**
   * Posts a hook and holds every operation back for its answer
   * @param request what to post
   * @param answered what happens with the answer
   */
  private wait(
    request: HookRequest,
    answered: (reply: HookReply) => void,
  ): void {
    this.held = true

    void this.lane.post(request).then((reply: HookReply): void => {
      try {
        answered(reply)
      } finally {
        this.resume()
      }
    })
  }

  /**
   * Posts a hook nobody waits for
   * @param request what to post
   */
  private notify(request: HookRequest): void {
    void this.lane.post(request).then((reply: HookReply): void => {
      this.logged(request, reply)
    })
  }

  /**
   * Posts a forwarded operation the way its web flags ask
   * @param request what to post
   * @param flags web flags of the operation
   */
  private forward(request: HookRequest, flags: number): void {
    if ((flags & WebFlag.SEND_SYNC) === 0) {
      this.notify(request)
      return
    }

    this.wait(request, (reply: HookReply): void => {
      this.logged(request, reply)
    })
  }

  /**
   * Reports a hook the web service didn't take
   * @param request what was posted
   * @param reply how it ended
   */
  private logged(request: HookRequest, reply: HookReply): void {
    if (reply.failure === null) return

    this.fail(`Failed to forward request to ${request.url} : ${reply.failure}`)
  }

  /**
   * Reports a failed hook to the listener and the clients
   * @param message what went wrong
   */
  private fail(message: string): void {
    this.hooks.failed(message)

    if (!this.hooks.hasErrorInfo) return
    this.tell(this.active, ErrorInfoEvent.of(message))
  }

  /**
   * Who a forwarded operation came from
   * @param sender the actor behind it
   * @param flags web flags of the operation
   */
  private author(sender: Actor, flags: number): HookActor {
    const cookie = (flags & WebFlag.SEND_AUTH_COOKIE) !== 0

    return {
      number: sender.number,
      userId: sender.userId,
      nickname: sender.nickname,
      authCookie: cookie ? (sender.peer?.authCookie ?? null) : null,
    }
  }

  /**
   * The whole room for a forwarded operation, or null
   * @param flags web flags of the operation
   */
  private state(flags: number): Record<string, unknown> | null {
    const wanted = (flags & WebFlag.SEND_STATE) !== 0

    return wanted && this.routes.persistent
      ? GameStates.write(this.snapshot())
      : null
  }

  /**
   * Tells the web service an actor left
   * @param leaver who left
   * @param reason leave reason code
   * @param inactive whether the seat is kept
   */
  private parted(leaver: HookActor, reason: number, inactive: boolean): void {
    const url = this.routes.leave
    if (url === '') return

    this.notify(
      HookRequest.leave(
        url,
        this.game,
        leaver,
        LeaveReasons.named(reason),
        reason,
        inactive,
      ),
    )
  }

  /**
   * Lets a connection into a room that's open, or opens the room for it
   * @param peer who's asking
   * @param setup the request as the room needs it
   */
  private admit(peer: GamePeer, setup: EntrySetup): void {
    if (this.closed) {
      this.reenter(peer, setup)
      return
    }

    if (this.opened) {
      super.enter(peer, setup)
      this.joined(peer)
      return
    }

    if (!this.claim(peer, setup, true)) return

    if (setup.creating) {
      this.create(peer, setup)
    } else {
      this.load(peer, setup)
    }
  }

  /**
   * Tells the web service who joined
   * @param peer who asked
   */
  private joined(peer: GamePeer): void {
    const actor = this.playing(peer)
    const url = this.routes.join
    if (actor === null || peer.stage !== JoinStage.COMPLETE || url === '') {
      return
    }

    const joiner: HookActor = {
      number: actor.number,
      userId: peer.userId,
      nickname: actor.nickname,
      authCookie: peer.authCookie,
    }
    this.notify(HookRequest.join(url, this.game, joiner))
  }

  /**
   * Tells the web service about a new room
   * @param peer who's making the room
   * @param setup the request as the room needs it
   */
  private create(peer: GamePeer, setup: EntrySetup): void {
    const url = this.routes.create

    if (this.routes.persistent) {
      this.wait(this.birth(peer, setup), (reply: HookReply): void => {
        this.created(peer, setup, url, reply)
      })
      return
    }

    if (url !== '') this.notify(this.birth(peer, setup))
    this.open(peer, setup, true)
  }

  /**
   * What the web service hears about a new room
   * @param peer who's making the room
   * @param setup the request as the room needs it
   */
  private birth(peer: GamePeer, setup: EntrySetup): HookRequest {
    const creator: HookActor = {
      number: 1,
      userId: peer.userId,
      nickname: HookedRoom.nickname(setup),
      authCookie: peer.authCookie,
    }

    return HookRequest.create(
      this.routes.create,
      this.game,
      creator,
      HookedRoom.options(setup),
    )
  }

  /**
   * Seats the creator, or refuses
   * @param peer who's making the room
   * @param setup the request as the room needs it
   * @param url where the hook went
   * @param reply how the hook ended
   */
  private created(
    peer: GamePeer,
    setup: EntrySetup,
    url: string,
    reply: HookReply,
  ): void {
    if (reply.failure === null) {
      this.open(peer, setup, true)
      return
    }

    const message = `Failed to create game on ${url} : ${reply.failure}`
    this.fail(message)
    this.refuse(peer, setup, message)
  }

  /**
   * Asks the web service for the saved room before a join starts it
   * @param peer who's joining
   * @param setup the request as the room needs it
   */
  private load(peer: GamePeer, setup: EntrySetup): void {
    if (!this.routes.persistent) {
      this.open(peer, setup, true)
      return
    }

    const url = this.routes.load === '' ? this.routes.create : this.routes.load
    const joiner: HookActor = {
      number: setup.actorNumber,
      userId: peer.userId,
      nickname: HookedRoom.nickname(setup),
      authCookie: peer.authCookie,
    }
    const request = HookRequest.load(
      url,
      this.game,
      joiner,
      setup.mode === JoinMode.CREATE_IF_NOT_EXISTS,
      HookedRoom.options(setup),
    )

    this.wait(request, (reply: HookReply): void => {
      this.loaded(peer, setup, url, reply)
    })
  }

  /**
   * Brings the saved room back and seats the joiner, or refuses
   * @param peer who's joining
   * @param setup the request as the room needs it
   * @param url where the hook went
   * @param reply how the hook ended
   */
  private loaded(
    peer: GamePeer,
    setup: EntrySetup,
    url: string,
    reply: HookReply,
  ): void {
    if (reply.failure !== null) {
      const message = `Failed to load state from ${url} : ${reply.failure}`
      this.fail(message)
      this.refuse(peer, setup, message)
      return
    }

    if (reply.state === null) {
      this.open(peer, setup, true)
      return
    }

    let snapshot: RoomSnapshot | null
    try {
      snapshot = GameStates.read(reply.state)
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause)
      const message = `Failed to load state from ${url} : Exception='${detail}'`
      this.refuse(peer, setup, message)
      this.fail(`${message}.`)
      return
    }

    if (snapshot === null) {
      this.refuse(peer, setup, `Failed to load state from ${url}.`)
      return
    }

    this.restore(snapshot)
    this.report(this.describe())
    this.open(peer, setup, false)
    this.vacate()
  }

  /**
   * Seats the connection that opened the room
   * @param peer who opened it
   * @param setup the request as the room needs it
   * @param fresh whether the room starts from nothing
   */
  private open(peer: GamePeer, setup: EntrySetup, fresh: boolean): void {
    this.opened = true
    this.settle(peer, setup, fresh)
  }

  /**
   * Turns away the connection that tried to open the room
   * @param peer who tried
   * @param setup the request as the room needs it
   * @param message why, as the plugin words it
   */
  private refuse(peer: GamePeer, setup: EntrySetup, message: string): void {
    this.reject(
      peer,
      setup,
      Fault.of(ErrorCode.PLUGIN_REPORTED_ERROR, message),
      null,
    )
  }

  /**
   * What the web service hears as the room closes, or null
   */
  private farewell(): HookRequest | null {
    const url = this.routes.close
    if (url === '') return null

    const kept = this.routes.persistent ? this.inactive.length : 0

    return HookRequest.close(
      url,
      this.game,
      kept,
      kept > 0 ? GameStates.write(this.snapshot()) : null,
    )
  }

  /**
   * Posts the last hook of the room
   * @param farewell what the web service hears
   */
  private finish(farewell: HookRequest): void {
    if (!this.routes.persistent) {
      this.notify(farewell)
      return
    }

    void this.lane.post(farewell).then((reply: HookReply): void => {
      if (reply.delivered) return

      this.fail(`Failed save game request on ${farewell.url} : ${reply.reason}`)
    })
  }
}
