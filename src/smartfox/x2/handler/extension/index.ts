import { on } from '../../../../dispatch/route/index.ts'
import type { Session } from '../../../../dispatch/session/index.ts'
import { FloodFilter } from '../../flood/index.ts'
import type { Member } from '../../member/index.ts'
import { ExtensionRequest } from '../../packet/extension/request/index.ts'
import type { Zones } from '../../zones/index.ts'

/**
 * Extension requests no handler answers to
 * @class
 */
export class ExtensionHandler {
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
   * Counts a request for a command nobody handles
   * @param session the connection
   */
  @on<ExtensionRequest>(ExtensionRequest)
  public unknown(session: Session<Member>): void {
    this.zones.admit(session, FloodFilter.unknown)
  }
}
