/* eslint-disable @typescript-eslint/no-extraneous-class */
import type { Channel } from '@netifyjs/netify'
import { DisconnectReason, EnetClosure } from '../../enet/closure/index.ts'
import { EnetPeer } from '../../enet/peer/index.ts'

/**
 * Why an actor left its room, as the Leave hook names it
 */
export const LeaveReason = {
  /**
   * The client hung up
   */
  CLIENT_DISCONNECT: 0,

  /**
   * The client stopped hearing the server
   */
  CLIENT_TIMEOUT_DISCONNECT: 1,

  /**
   * The server's application hung up
   */
  MANAGED_DISCONNECT: 2,

  /**
   * The server refused the connection or its join
   */
  SERVER_DISCONNECT: 3,

  /**
   * The server stopped hearing the client
   */
  TIMEOUT_DISCONNECT: 4,

  /**
   * The connection never came up
   */
  CONNECT_TIMEOUT: 5,

  /**
   * The client went to another room
   */
  SWITCH_ROOM: 100,

  /**
   * The client asked to leave
   */
  LEAVE_REQUEST: 101,

  /**
   * An empty seat ran out of time
   */
  PLAYER_TTL_TIMED_OUT: 102,

  /**
   * The client sent nothing for too long
   */
  PEER_LAST_TOUCH_TIMEDOUT: 103,

  /**
   * A plugin took the actor out
   */
  PLUGIN_REQUEST: 104,

  /**
   * A plugin failed the join
   */
  PLUGIN_FAILED_JOIN: 105,
} as const

/**
 * One of the leave reason codes
 */
export type LeaveReasonId = (typeof LeaveReason)[keyof typeof LeaveReason]

/**
 * Names and finds leave reasons
 * @class
 */
export class LeaveReasons {
  /**
   * Names by code as the stock server spells them
   */
  private static readonly NAMES: ReadonlyMap<number, string> = new Map<
    number,
    string
  >([
    [LeaveReason.CLIENT_DISCONNECT, 'ClientDisconnect'],
    [LeaveReason.CLIENT_TIMEOUT_DISCONNECT, 'ClientTimeoutDisconnect'],
    [LeaveReason.MANAGED_DISCONNECT, 'ManagedDisconnect'],
    [LeaveReason.SERVER_DISCONNECT, 'ServerDisconnect'],
    [LeaveReason.TIMEOUT_DISCONNECT, 'TimeoutDisconnect'],
    [LeaveReason.CONNECT_TIMEOUT, 'ConnectTimeout'],
    [LeaveReason.SWITCH_ROOM, 'SwitchRoom'],
    [LeaveReason.LEAVE_REQUEST, 'LeaveRequest'],
    [LeaveReason.PLAYER_TTL_TIMED_OUT, 'PlayerTtlTimedOut'],
    [LeaveReason.PEER_LAST_TOUCH_TIMEDOUT, 'PeerLastTouchTimedout'],
    [LeaveReason.PLUGIN_REQUEST, 'PluginRequest'],
    [LeaveReason.PLUGIN_FAILED_JOIN, 'PluginFailedJoin'],
  ])

  /**
   * The Type field for a reason
   * @param reason leave reason code
   */
  public static named(reason: number): string {
    return LeaveReasons.NAMES.get(reason) ?? `Unknown:${String(reason)}`
  }

  /**
   * The reason a closed connection went away
   * @param channel the connection
   */
  public static closing(channel: Channel): number {
    const closure = EnetPeer.of(channel)?.closure ?? EnetClosure.noted(channel)
    if (closure === null) return LeaveReason.CLIENT_DISCONNECT

    const silent = closure.reason === DisconnectReason.TIMEOUT
    if (closure.remote) {
      return silent
        ? LeaveReason.CLIENT_TIMEOUT_DISCONNECT
        : LeaveReason.CLIENT_DISCONNECT
    }

    return silent
      ? LeaveReason.TIMEOUT_DISCONNECT
      : LeaveReason.MANAGED_DISCONNECT
  }
}
