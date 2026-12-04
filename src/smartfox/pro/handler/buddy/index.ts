import { on } from '../../../../dispatch/route/index.ts'
import type { Session } from '../../../../dispatch/session/index.ts'
import { AddBuddyRequest } from '../../packet/buddy/add/request/index.ts'
import { BlockBuddyRequest } from '../../packet/buddy/block/index.ts'
import { ClearBuddiesRequest } from '../../packet/buddy/clear/index.ts'
import { LoadBuddiesRequest } from '../../packet/buddy/load/index.ts'
import { BuddyPermissionRequest } from '../../packet/buddy/permission/request/index.ts'
import { RemoveBuddyRequest } from '../../packet/buddy/remove/request/index.ts'
import { BuddyRoomRequest } from '../../packet/buddy/room/request/index.ts'
import { BuddyVariablesRequest } from '../../packet/buddy/variables/index.ts'
import type { User } from '../../user/index.ts'
import { Zone } from '../../zone/index.ts'

/**
 * Buddy lists
 * @class
 */
export class BuddyHandler {
  /**
   * Sends the user their list
   * @param session the connection
   */
  @on<LoadBuddiesRequest>(LoadBuddiesRequest)
  public load(session: Session<User>): void {
    if (session.user === null) return

    Zone.holding(session)?.buddies.list(session.user)
  }

  /**
   * Adds someone to the user's list
   * @param session the connection
   * @param packet who to add
   */
  @on<AddBuddyRequest>(AddBuddyRequest)
  public async add(
    session: Session<User>,
    packet: AddBuddyRequest,
  ): Promise<void> {
    if (session.user === null) return

    await Zone.holding(session)?.buddies.add(session.user, packet.name)
  }

  /**
   * Takes someone off the user's list
   * @param session the connection
   * @param packet who to remove
   */
  @on<RemoveBuddyRequest>(RemoveBuddyRequest)
  public async remove(
    session: Session<User>,
    packet: RemoveBuddyRequest,
  ): Promise<void> {
    if (session.user === null) return

    await Zone.holding(session)?.buddies.remove(session.user, packet.name)
  }

  /**
   * Blocks or unblocks someone on the user's list
   * @param session the connection
   * @param packet who and which way
   */
  @on<BlockBuddyRequest>(BlockBuddyRequest)
  public async block(
    session: Session<User>,
    packet: BlockBuddyRequest,
  ): Promise<void> {
    if (session.user === null) return

    await Zone.holding(session)?.buddies.block(
      session.user,
      packet.name,
      packet.blocked,
    )
  }

  /**
   * Empties the user's list
   * @param session the connection
   */
  @on<ClearBuddiesRequest>(ClearBuddiesRequest)
  public async clear(session: Session<User>): Promise<void> {
    if (session.user === null) return

    await Zone.holding(session)?.buddies.clear(session.user)
  }

  /**
   * Changes the user's buddy variables
   * @param session the connection
   * @param packet what changed
   */
  @on<BuddyVariablesRequest>(BuddyVariablesRequest)
  public async variables(
    session: Session<User>,
    packet: BuddyVariablesRequest,
  ): Promise<void> {
    if (session.user === null) return

    await Zone.holding(session)?.buddies.variables(
      session.user,
      packet.variables,
    )
  }

  /**
   * Tells the user which rooms a buddy is in
   * @param session the connection
   * @param packet which buddy
   */
  @on<BuddyRoomRequest>(BuddyRoomRequest)
  public rooms(session: Session<User>, packet: BuddyRoomRequest): void {
    if (session.user === null) return

    Zone.holding(session)?.buddies.rooms(session.user, packet.buddy)
  }

  /**
   * Takes the user's answer to someone who wants to add them
   * @param session the connection
   * @param packet who asked and the answer
   */
  @on<BuddyPermissionRequest>(BuddyPermissionRequest)
  public async permit(
    session: Session<User>,
    packet: BuddyPermissionRequest,
  ): Promise<void> {
    if (session.user === null) return

    await Zone.holding(session)?.buddies.permit(
      session.user,
      packet.name,
      packet.granted,
    )
  }
}
