import { on } from '../../../../dispatch/route/index.ts'
import type { Session } from '../../../../dispatch/session/index.ts'
import type { Member } from '../../member/index.ts'
import { ClusterInviteUsersRequest } from '../../packet/cluster/invite/request/index.ts'
import { ClusterJoinOrCreateRequest } from '../../packet/cluster/join/request/index.ts'
import { SfsError } from '../../packet/error/index.ts'
import { CreateSFSGameRequest } from '../../packet/game/create/request/index.ts'
import { InviteUsersRequest } from '../../packet/game/invite/request/index.ts'
import { JoinRoomInvitationRequest } from '../../packet/game/join/request/index.ts'
import { QuickJoinGameRequest } from '../../packet/game/quick/request/index.ts'
import { QuickJoinGameResponse } from '../../packet/game/quick/response/index.ts'
import { InvitationReplyRequest } from '../../packet/game/reply/request/index.ts'
import { CreateRoomResponse } from '../../packet/room/create/response/index.ts'
import type { Zones } from '../../zones/index.ts'

/**
 * Invitations, managed games and cluster hand-offs
 * @class
 */
export class GameHandler {
  /**
   * Every zone of the server
   */
  private readonly zones: Zones

  /**
   * @param zones every zone of the server
   */
  public constructor(zones: Zones) {
    this.zones = zones
  }

  /**
   * Invites users to whatever the game means by it
   * @param session the connection
   * @param packet who, for how long and with what
   */
  @on<InviteUsersRequest>(InviteUsersRequest)
  public invite(session: Session<Member>, packet: InviteUsersRequest): void {
    const caller = this.zones.admit(session, 'InviteUsers')
    if (caller === null) return

    caller.zone.games.invite(
      caller.member,
      caller.zone.games.known(packet.invited),
      packet.secondsForAnswer,
      packet.params,
    )
  }

  /**
   * Passes an answer to whoever sent the invitation
   * @param session the connection
   * @param packet which invitation and the answer
   */
  @on<InvitationReplyRequest>(InvitationReplyRequest)
  public async reply(
    session: Session<Member>,
    packet: InvitationReplyRequest,
  ): Promise<void> {
    const caller = this.zones.admit(session, 'InvitationReply')
    if (caller === null) return

    await caller.zone.games.reply(
      caller.member,
      packet.invitation,
      packet.reply,
      packet.params,
    )
  }

  /**
   * Makes a managed game
   * @param session the connection
   * @param packet what the game is like
   */
  @on<CreateSFSGameRequest>(CreateSFSGameRequest)
  public create(session: Session<Member>, packet: CreateSFSGameRequest): void {
    const caller = this.zones.admit(session, 'CreateSFSGame')
    if (caller === null) return

    const hall = caller.zone.games.create(caller.member, packet.settings)
    if (hall instanceof SfsError) {
      caller.member.send(CreateRoomResponse.failure(hall))
    }
  }

  /**
   * Seats a user in the first game that fits
   * @param session the connection
   * @param packet where to look and what for
   */
  @on<QuickJoinGameRequest>(QuickJoinGameRequest)
  public quick(session: Session<Member>, packet: QuickJoinGameRequest): void {
    const caller = this.zones.admit(session, 'QuickJoinGame')
    if (caller === null) return

    const error = caller.zone.games.quickJoin(
      caller.member,
      packet.expression,
      packet.groups,
      packet.rooms,
      packet.roomToLeave,
    )
    if (error !== null) caller.member.send(QuickJoinGameResponse.failure(error))
  }

  /**
   * Invites users into a room the sender is in
   * @param session the connection
   * @param packet which room, who and for how long
   */
  @on<JoinRoomInvitationRequest>(JoinRoomInvitationRequest)
  public roomInvitation(
    session: Session<Member>,
    packet: JoinRoomInvitationRequest,
  ): void {
    const caller = this.zones.admit(session, 'JoinRoomInvitation')
    if (caller === null) return

    const hall = caller.zone.hall(packet.room)
    if (hall === null) return

    caller.zone.games.roomInvitation(
      caller.member,
      hall,
      packet.invited,
      packet.expirySeconds,
      packet.spectator,
      packet.params,
    )
  }

  /**
   * Sends a user to a game node
   * @param session the connection
   * @param packet what kind of game they want
   */
  @on<ClusterJoinOrCreateRequest>(ClusterJoinOrCreateRequest)
  public async clusterJoin(
    session: Session<Member>,
    packet: ClusterJoinOrCreateRequest,
  ): Promise<void> {
    const caller = this.zones.admit(session, 'ClusterJoinOrCreate')
    if (caller === null) return

    await caller.zone.games.route(caller.member, packet)
  }

  /**
   * Invites users to a game on another node
   * @param session the connection
   * @param packet which game, who and for how long
   */
  @on<ClusterInviteUsersRequest>(ClusterInviteUsersRequest)
  public clusterInvite(
    session: Session<Member>,
    packet: ClusterInviteUsersRequest,
  ): void {
    const caller = this.zones.admit(session, 'ClusterInviteUsers')
    if (caller === null) return

    caller.zone.games.clusterInvite(
      caller.member,
      packet,
      packet.invited,
      packet.secondsForAnswer,
      packet.params,
    )
  }
}
