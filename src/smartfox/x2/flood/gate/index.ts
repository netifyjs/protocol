import { InboundHandlerAdapter, type HandlerContext } from '@netifyjs/netify'

import { Session } from '../../../../dispatch/session/index.ts'
import type { Member } from '../../member/index.ts'
import type { Zone } from '../../zone/index.ts'
import type { Zones } from '../../zones/index.ts'
import type { SharedFloodFilter } from '../shared/index.ts'

/**
 * Counts limited requests in a counter store before their handler runs
 * @class
 */
export class FloodGate extends InboundHandlerAdapter {
  /**
   * Every zone of the server
   */
  private readonly zones: Zones

  /**
   * @param zones every zone of the server
   */
  public constructor(zones: Zones) {
    super()

    this.zones = zones
  }

  /**
   * Passes a packet on, with its request counted first if it has a limit
   * @param context the connection
   * @param message a decoded packet
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    const member = Session.of<Member>(context.channel).user
    const zone = member === null ? null : this.zones.zoneOf(member)
    const filter = zone?.shared ?? null
    if (member === null || zone === null || filter === null) {
      return context.fireChannelRead(message)
    }

    const read = context.fireChannelRead(message)
    const request = filter.take()

    return request === null
      ? read
      : this.count(context, message, member, zone, filter, request)
  }

  /**
   * Counts a request, then hands its packet to the handler again
   * @param context the connection
   * @param message the packet that was held back
   * @param member who sent it
   * @param zone the zone they're in
   * @param filter the zone's flood filter
   * @param request name of the request
   */
  private async count(
    context: HandlerContext,
    message: unknown,
    member: Member,
    zone: Zone,
    filter: SharedFloodFilter,
    request: string,
  ): Promise<void> {
    const flooding = await zone.crowded(member, request)

    filter.admit(member.counters, request, flooding)
    try {
      await context.fireChannelRead(message)
    } finally {
      filter.revoke()
    }
  }
}
