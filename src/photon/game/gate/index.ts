import { type HandlerContext, InboundHandlerAdapter } from '@netifyjs/netify'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import { OperationCode } from '../../balancing/code/operation/index.ts'
import { LeaveRequestFormat } from '../../balancing/format/leave/request/index.ts'
import { ParameterReader } from '../../balancing/format/reader/index.ts'
import { WebRpcRequestFormat } from '../../balancing/format/rpc/request/index.ts'
import { Travel } from '../../balancing/travel/index.ts'
import { OperationRequest } from '../../binary/request/index.ts'
import { OperationResponse } from '../../binary/response/index.ts'
import { Envelope } from '../../envelope/index.ts'
import type { Clock } from '../clock/index.ts'
import { Fault } from '../fault/index.ts'
import type { CallGuard } from '../guard/index.ts'
import type { GamePeer } from '../peer/index.ts'
import { JoinStage } from '../stage/index.ts'

/**
 * Turns away operations a client may not send yet
 * @class
 */
export class GameGate extends InboundHandlerAdapter {
  /**
   * Operations that need a finished join
   */
  private static readonly ROOM: readonly number[] = [
    OperationCode.RAISE_EVENT,
    OperationCode.SET_PROPERTIES,
    OperationCode.GET_PROPERTIES,
    OperationCode.CHANGE_GROUPS,
  ]

  /**
   * Operations that need a connection without a room
   */
  private static readonly ENTRY: readonly number[] = [
    OperationCode.CREATE_GAME,
    OperationCode.JOIN_GAME,
  ]

  /**
   * Who the connection belongs to
   */
  private readonly peer: GamePeer

  /**
   * Tells the time
   */
  private readonly clock: Clock

  /**
   * Decides which WebRPC calls go out
   */
  private readonly guard: CallGuard

  /**
   * Reads leave requests
   */
  private readonly leave: LeaveRequestFormat

  /**
   * Reads WebRPC requests
   */
  private readonly rpc: WebRpcRequestFormat

  /**
   * @param peer who the connection belongs to
   * @param clock tells the time
   * @param guard decides which WebRPC calls go out
   */
  public constructor(peer: GamePeer, clock: Clock, guard: CallGuard) {
    super()

    this.peer = peer
    this.clock = clock
    this.guard = guard
    this.leave = new LeaveRequestFormat()
    this.rpc = new WebRpcRequestFormat()
  }

  /**
   * Answers an operation that isn't allowed, or passes it on
   * @param context the connection
   * @param message whatever the message layer handed up
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (!(message instanceof Envelope)) return context.fireChannelRead(message)

    const envelope = message as Envelope
    const request = envelope.message
    if (!(request instanceof OperationRequest)) {
      return context.fireChannelRead(message)
    }

    this.peer.operated = this.clock.now()

    const travel = Travel.from(envelope)
    const refusal = this.refusal(request.code)
    const fault =
      refusal === null ? this.uncallable(request) : Fault.denied(refusal)
    if (fault !== null) {
      context.writeAndFlushSync(
        travel
          .reply()
          .wrap<OperationResponse>(
            OperationResponse.failure(request.code, fault.code, fault.message),
          ),
      )
      return
    }

    return context.fireChannelRead(
      this.garbled(request)
        ? travel.wrap<OperationRequest>(OperationRequest.of(request.code))
        : message,
    )
  }

  /**
   * Why an operation isn't allowed right now, or null
   * @param code which operation it is
   */
  private refusal(code: number): string | null {
    const peer = this.peer

    if (code === OperationCode.AUTHENTICATE) {
      return peer.authenticated ? ErrorMessage.ALREADY_AUTHENTICATED : null
    }

    if (!peer.authenticated) return ErrorMessage.NOT_AUTHORIZED

    const entering =
      GameGate.ENTRY.includes(code) &&
      (peer.stage !== JoinStage.CONNECTED || peer.room !== null)
    const early =
      GameGate.ROOM.includes(code) && peer.stage < JoinStage.PUBLISHING_EVENTS

    return entering || early
      ? ErrorMessage.OPERATION_NOT_ALLOWED_ON_JOIN_STAGE
      : null
  }

  /**
   * What's wrong with a WebRPC request, or null
   * @param request what the client sent
   */
  private uncallable(request: OperationRequest): Fault | null {
    if (request.code !== OperationCode.WEB_RPC) return null

    const reader = ParameterReader.request(request)
    this.rpc.read(reader)

    const fault = reader.fault
    if (fault === null) return null

    const admitted = this.guard.admit(this.peer)

    return admitted instanceof Fault
      ? admitted
      : Fault.invalid('Invalid RPC request format: {0}', fault)
  }

  /**
   * Whether a leave request has parameters nobody can read
   * @param request what the client sent
   */
  private garbled(request: OperationRequest): boolean {
    if (request.code !== OperationCode.LEAVE) return false

    const reader = ParameterReader.request(request)
    this.leave.read(reader)

    return reader.failed
  }
}
