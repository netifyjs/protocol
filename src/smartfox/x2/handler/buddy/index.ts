import { on } from '../../../../dispatch/route/index.ts'
import type { Session } from '../../../../dispatch/session/index.ts'
import type { Member } from '../../member/index.ts'
import { AddBuddyRequest } from '../../packet/buddy/add/request/index.ts'
import { BlockBuddyRequest } from '../../packet/buddy/block/request/index.ts'
import { InitBuddyListRequest } from '../../packet/buddy/init/request/index.ts'
import { GoOnlineRequest } from '../../packet/buddy/online/request/index.ts'
import { RemoveBuddyRequest } from '../../packet/buddy/remove/request/index.ts'
import { SetBuddyVariablesRequest } from '../../packet/buddy/variables/request/index.ts'
import type { Zones } from '../../zones/index.ts'

/**
 * Buddy lists
 * @class
 */
export class BuddyHandler {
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
   * Loads a user's buddy list
   * @param session the connection
   */
  @on<InitBuddyListRequest>(InitBuddyListRequest)
  public async init(session: Session<Member>): Promise<void> {
    const caller = this.zones.admit(session, 'InitBuddyList')
    if (caller === null) return

    await caller.zone.buddies.init(caller.member)
  }

  /**
   * Adds a name to a user's list
   * @param session the connection
   * @param packet who to add
   */
  @on<AddBuddyRequest>(AddBuddyRequest)
  public async add(
    session: Session<Member>,
    packet: AddBuddyRequest,
  ): Promise<void> {
    const caller = this.zones.admit(session, 'AddBuddy')
    if (caller === null) return

    await caller.zone.buddies.add(caller.member, packet.name)
  }

  /**
   * Takes a name off a user's list
   * @param session the connection
   * @param packet who to remove
   */
  @on<RemoveBuddyRequest>(RemoveBuddyRequest)
  public async remove(
    session: Session<Member>,
    packet: RemoveBuddyRequest,
  ): Promise<void> {
    const caller = this.zones.admit(session, 'RemoveBuddy')
    if (caller === null) return

    await caller.zone.buddies.remove(caller.member, packet.name)
  }

  /**
   * Blocks or unblocks a buddy
   * @param session the connection
   * @param packet who and which way
   */
  @on<BlockBuddyRequest>(BlockBuddyRequest)
  public async block(
    session: Session<Member>,
    packet: BlockBuddyRequest,
  ): Promise<void> {
    const caller = this.zones.admit(session, 'BlockBuddy')
    if (caller === null) return

    await caller.zone.buddies.block(caller.member, packet.name, packet.blocked)
  }

  /**
   * Sets a user's buddy variables
   * @param session the connection
   * @param packet which variables
   */
  @on<SetBuddyVariablesRequest>(SetBuddyVariablesRequest)
  public async variables(
    session: Session<Member>,
    packet: SetBuddyVariablesRequest,
  ): Promise<void> {
    const caller = this.zones.admit(session, 'SetBuddyVariables')
    if (caller === null) return

    await caller.zone.buddies.setVariables(caller.member, packet.variables)
  }

  /**
   * Shows a user as online or offline to their buddies
   * @param session the connection
   * @param packet which way
   */
  @on<GoOnlineRequest>(GoOnlineRequest)
  public async online(
    session: Session<Member>,
    packet: GoOnlineRequest,
  ): Promise<void> {
    const caller = this.zones.admit(session, 'GoOnline')
    if (caller === null) return

    await caller.zone.buddies.goOnline(caller.member, packet.online)
  }
}
