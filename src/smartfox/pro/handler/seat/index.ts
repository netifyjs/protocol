import { on } from '../../../../dispatch/route/index.ts'
import type { Session } from '../../../../dispatch/session/index.ts'
import { BecamePlayer } from '../../packet/seat/player/notice/index.ts'
import { BecomePlayerRequest } from '../../packet/seat/player/request/index.ts'
import { BecameSpectator } from '../../packet/seat/spectator/notice/index.ts'
import { BecomeSpectatorRequest } from '../../packet/seat/spectator/request/index.ts'
import type { User } from '../../user/index.ts'
import { Zone } from '../../zone/index.ts'

/**
 * Swapping between playing and watching in a game room
 * @class
 */
export class SeatHandler {
  /**
   * Gives a spectator a player seat if one is free
   * @param session the connection
   * @param packet which room
   */
  @on<BecomePlayerRequest>(BecomePlayerRequest)
  public play(session: Session<User>, packet: BecomePlayerRequest): void {
    const zone = Zone.holding(session)
    const user = session.user
    const room = zone?.rooms.get(packet.room)
    const occupant = room?.users.get(user?.id ?? -1)
    if (zone === null || user === null) return
    if (room === undefined || occupant === undefined) return
    if (!room.game || !occupant.spectator) return

    const seat = room.userCount < room.maxUsers ? room.seat() : -1
    if (seat === -1) {
      session.send(BecamePlayer.of(room.id, -1, null))
      return
    }

    room.remove(user.id)
    room.add(user.seated(false, seat))

    session.send(BecamePlayer.of(room.id, seat, null))
    zone.tell(room.id, BecamePlayer.of(room.id, seat, user.id), session.channel)
    zone.recount(room)
  }

  /**
   * Moves a player to the spectators if there's space
   * @param session the connection
   * @param packet which room
   */
  @on<BecomeSpectatorRequest>(BecomeSpectatorRequest)
  public watch(session: Session<User>, packet: BecomeSpectatorRequest): void {
    const zone = Zone.holding(session)
    const user = session.user
    const room = zone?.rooms.get(packet.room)
    const occupant = room?.users.get(user?.id ?? -1)
    if (zone === null || user === null) return
    if (room === undefined || occupant === undefined) return
    if (!room.game || occupant.spectator) return

    if (room.spectatorCount >= room.maxSpectators) {
      session.send(BecameSpectator.of(room.id, occupant.playerId, null))
      return
    }

    room.remove(user.id)
    room.add(user.seated(true, -1))

    session.send(BecameSpectator.of(room.id, -1, null))
    zone.tell(
      room.id,
      BecameSpectator.of(room.id, -1, user.id),
      session.channel,
    )
    zone.recount(room)
  }
}
