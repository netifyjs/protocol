import type { SfsObject } from '../data/object/index.ts'
import { InvitationReply } from '../entity/invitation/index.ts'
import type { MatchExpression } from '../entity/match/index.ts'
import type { GameSettings, RoomSettings } from '../entity/settings/index.ts'
import { RoomSettingsFormat } from '../format/settings/index.ts'
import type { Hall } from '../hall/index.ts'
import type { Member } from '../member/index.ts'
import { GameServerConnectionRequired } from '../packet/cluster/connection/response/index.ts'
import { LoadBalancerError } from '../packet/cluster/error/response/index.ts'
import { ErrorCode } from '../packet/error/codes/index.ts'
import { SfsError } from '../packet/error/index.ts'
import { InvitationEvent } from '../packet/game/invite/response/index.ts'
import { InvitationReplyResponse } from '../packet/game/reply/response/index.ts'
import type { Zone } from '../zone/index.ts'

/**
 * Runs once an invitation is accepted
 */
type Accepted = (invitee: Member) => void | Promise<void>

/**
 * An invitation that's waiting for its answer
 */
type Pending = {
  /**
   * Its id
   */
  readonly id: number

  /**
   * Who sent it
   */
  readonly inviter: Member

  /**
   * Who it's for
   */
  readonly invitee: Member

  /**
   * Room it's about, or null
   */
  readonly hall: Hall | null

  /**
   * Runs once it's accepted, or null
   */
  readonly accepted: Accepted | null

  /**
   * Ends it
   */
  readonly timer: Timer
}

/**
 * Invitations, managed games and cluster hand-offs
 * @class
 */
export class Games {
  /**
   * Most players a client may invite to a new game
   */
  private static readonly maxInvited: number = 8

  /**
   * The zone the users are in
   */
  private readonly zone: Zone

  /**
   * Invitations waiting for an answer, by id
   */
  private readonly pending: Map<number, Pending>

  /**
   * Id the next invitation gets
   */
  private nextId: number

  /**
   * @param zone the zone the users are in
   */
  public constructor(zone: Zone) {
    this.zone = zone
    this.pending = new Map<number, Pending>()
    this.nextId = 1
  }

  /**
   * Invites users to something and waits for each answer
   * @param inviter who's inviting
   * @param invitees who's invited
   * @param seconds how long each has to answer
   * @param params whatever is attached, or null
   * @param accepted runs for each invitee who says yes, or null
   * @param hall room the invitation is about, or null
   */
  public invite(
    inviter: Member,
    invitees: Iterable<Member>,
    seconds: number,
    params: SfsObject | null = null,
    accepted: Accepted | null = null,
    hall: Hall | null = null,
  ): void {
    for (const invitee of new Set<Member>(invitees)) {
      if (invitee === inviter) continue

      const id = this.nextId++
      const timer = setTimeout(
        (): void => {
          this.expire(id)
        },
        Math.max(1, seconds) * 1000,
      )
      timer.unref()

      this.pending.set(id, { id, inviter, invitee, hall, accepted, timer })
      invitee.send(
        this.shares(inviter, invitee)
          ? InvitationEvent.known(id, inviter.id, seconds, params)
          : InvitationEvent.of(id, inviter.view(), seconds, params),
      )
    }
  }

  /**
   * Passes an answer to whoever sent the invitation
   * @param member who's answering
   * @param id the invitation's id
   * @param reply accept or refuse
   * @param params whatever is attached, or null
   */
  public async reply(
    member: Member,
    id: number,
    reply: number,
    params: SfsObject | null = null,
  ): Promise<void> {
    const pending = this.pending.get(id)
    if (pending?.invitee !== member) {
      member.send(
        InvitationReplyResponse.failure(
          this.zone.error(ErrorCode.INVITATION_NOT_VALID),
        ),
      )
      return
    }

    clearTimeout(pending.timer)
    this.pending.delete(id)

    pending.inviter.send(
      this.shares(pending.inviter, member)
        ? InvitationReplyResponse.known(member.id, reply, params)
        : InvitationReplyResponse.success(member.view(), reply, params),
    )

    if (reply !== InvitationReply.ACCEPT || pending.accepted === null) return
    await pending.accepted(member)
  }

  /**
   * Drops every invitation a user sent or was sent
   * @param member who left the zone
   */
  public forget(member: Member): void {
    for (const pending of [...this.pending.values()]) {
      if (pending.inviter !== member && pending.invitee !== member) continue

      clearTimeout(pending.timer)
      this.pending.delete(pending.id)
    }
  }

  /**
   * Drops every invitation to a room
   * @param hall the room that's gone
   */
  public close(hall: Hall): void {
    for (const pending of [...this.pending.values()]) {
      if (pending.hall !== hall) continue

      clearTimeout(pending.timer)
      this.pending.delete(pending.id)
    }
  }

  /**
   * Whether a managed game's rules let a user in
   * @param member who's joining
   * @param hall the room
   * @param spectator whether they come to watch
   */
  public admits(member: Member, hall: Hall, spectator: boolean): boolean {
    const game = hall.room.gameSettings
    if (game === null) return true
    if (!game.isPublic && hall.room.owner !== member.id) return false

    const expression = spectator
      ? game.spectatorMatchExpression
      : game.playerMatchExpression

    return (
      expression === null || this.zone.rooms.matchesUser(member, expression)
    )
  }

  /**
   * Makes a managed game, seats its owner and invites the rest
   * @param member who's making it
   * @param settings what the game is like
   */
  public create(member: Member, settings: RoomSettings): Hall | SfsError {
    const game = settings.game ?? RoomSettingsFormat.game()
    const error = this.gameRefusal(game)
    if (error !== null) return error

    const hall = this.zone.rooms.create(
      { ...settings, isGame: true, game },
      member,
    )
    if (hall instanceof SfsError) return hall

    this.zone.rooms.join(member, hall, {
      forced: true,
      roomToLeave: game.leaveLastJoinedRoom ? null : -1,
    })
    if (game.isPublic) return hall

    this.invite(
      member,
      this.guests(member, game),
      game.invitationExpiryTime,
      game.invitationParams,
      (invitee: Member): void => {
        this.zone.rooms.join(invitee, hall, {
          forced: true,
          roomToLeave: game.leaveLastJoinedRoom ? null : -1,
        })
      },
      hall,
    )

    return hall
  }

  /**
   * Seats a user in the first game that fits, or says none did
   * @param member who's looking
   * @param expression what the game must be like, or null
   * @param groups groups to look in, or null
   * @param rooms ids of the rooms to look at, or null
   * @param roomToLeave room to leave afterwards, or null
   */
  public quickJoin(
    member: Member,
    expression: MatchExpression | null,
    groups: readonly string[] | null,
    rooms: readonly number[] | null,
    roomToLeave: number | null = null,
  ): SfsError | null {
    const wanted = new Set<string>(groups ?? [])
    const listed = new Set<number>(rooms ?? [])

    for (const hall of this.zone.halls.values()) {
      if (!hall.room.game || hall.members.has(member.id)) continue
      if (!wanted.has(hall.room.groupId) && !listed.has(hall.id)) continue
      if (hall.room.passwordProtected || !hall.fits(false)) continue
      if (!this.admits(member, hall, false)) continue
      if (expression !== null && !this.zone.rooms.matches(hall, expression)) {
        continue
      }

      if (this.zone.rooms.join(member, hall, { roomToLeave }) === null) {
        return null
      }
    }

    return this.zone.error(ErrorCode.JOIN_GAME_NOT_FOUND)
  }

  /**
   * Invites users into a room and lets in those who accept
   * @param member who's inviting
   * @param hall the room
   * @param names who's invited
   * @param seconds how long each has to answer
   * @param spectator whether they'd come to watch
   * @param params whatever is attached, or null
   */
  public roomInvitation(
    member: Member,
    hall: Hall,
    names: readonly string[],
    seconds: number,
    spectator: boolean,
    params: SfsObject | null = null,
  ): void {
    if (!hall.members.has(member.id)) return
    if (hall.room.allowOwnerOnlyInvitation && hall.room.owner !== member.id) {
      return
    }

    const invitees: Member[] = []
    for (const name of names) {
      const invitee = this.zone.named(name)
      if (invitee !== null && !hall.members.has(invitee.id)) {
        invitees.push(invitee)
      }
    }

    this.invite(
      member,
      invitees,
      seconds,
      params,
      (invitee: Member): void => {
        const error = this.zone.rooms.join(invitee, hall, {
          forced: true,
          spectator,
          roomToLeave: -1,
        })
        if (error === null) return

        invitee.send(
          InvitationReplyResponse.failure(
            this.zone.error(ErrorCode.INVITATION_NOT_VALID),
          ),
        )
      },
      hall,
    )
  }

  /**
   * Sends a user to a game node, or says the cluster has none
   * @param member who's being sent
   * @param request the cluster request that asked for it
   */
  public async route(member: Member, request: object): Promise<void> {
    const balancer = this.zone.cluster
    const node = balancer === null ? null : await balancer(member.name, request)

    member.send(
      node === null
        ? LoadBalancerError.of()
        : GameServerConnectionRequired.of(
            node.host,
            node.port,
            node.zone,
            node.token,
          ),
    )
  }

  /**
   * Invites users to a game on another node
   * @param member who's inviting
   * @param request the cluster request that asked for it
   * @param invited ids of who's invited
   * @param seconds how long each has to answer
   * @param params whatever is attached, or null
   */
  public clusterInvite(
    member: Member,
    request: object,
    invited: readonly number[],
    seconds: number,
    params: SfsObject | null = null,
  ): void {
    this.invite(
      member,
      this.known(invited),
      seconds,
      params,
      (invitee: Member): Promise<void> => this.route(invitee, request),
    )
  }

  /**
   * The users behind a list of ids
   * @param ids user ids
   */
  public known(ids: readonly number[]): Member[] {
    const members: Member[] = []

    for (const id of ids) {
      const member = this.zone.find(id)
      if (member !== null) members.push(member)
    }

    return members
  }

  /**
   * Whether two users are in a room together
   * @param one a user
   * @param other another user
   */
  private shares(one: Member, other: Member): boolean {
    for (const id of one.rooms.keys()) {
      const hall = this.zone.hall(id)
      if (hall?.room.mmo === null && other.rooms.has(id)) return true
    }

    return false
  }

  /**
   * Tells the inviter that nobody answered in time
   * @param id the invitation's id
   */
  private expire(id: number): void {
    const pending = this.pending.get(id)
    if (pending === undefined) return

    this.pending.delete(id)
    pending.inviter.send(
      this.shares(pending.inviter, pending.invitee)
        ? InvitationReplyResponse.known(
            pending.invitee.id,
            InvitationReply.EXPIRED,
          )
        : InvitationReplyResponse.success(
            pending.invitee.view(),
            InvitationReply.EXPIRED,
          ),
    )
  }

  /**
   * Who a private game invites: those named, then matches from the searchable groups
   * @param owner who made the game
   * @param game the game's settings
   */
  private guests(owner: Member, game: GameSettings): Member[] {
    const guests = new Set<Member>(this.known(game.invitedPlayers))
    const groups = new Set<string>(game.searchableRooms)

    for (const hall of this.zone.halls.values()) {
      if (guests.size + 1 >= game.minPlayersToStartGame) break
      if (!groups.has(hall.room.groupId)) continue

      for (const member of hall.members.values()) {
        if (guests.size + 1 >= game.minPlayersToStartGame) break
        if (member === owner) continue
        if (
          game.playerMatchExpression !== null &&
          !this.zone.rooms.matchesUser(member, game.playerMatchExpression)
        ) {
          continue
        }

        guests.add(member)
      }
    }

    return [...guests]
  }

  /**
   * What's wrong with a game's settings, or null
   * @param game the game's settings
   */
  private gameRefusal(game: GameSettings): SfsError | null {
    if (game.invitationExpiryTime < 5 || game.invitationExpiryTime > 300) {
      return this.zone.error(
        ErrorCode.CREATE_ROOM_WRONG_PARAMETER,
        'invitationExpiryTime',
      )
    }

    if (game.invitedPlayers.length > Games.maxInvited) {
      return this.zone.error(
        ErrorCode.CREATE_ROOM_WRONG_PARAMETER,
        'invitedPlayers',
      )
    }

    return null
  }
}
