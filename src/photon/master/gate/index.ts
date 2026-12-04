import { type HandlerContext, InboundHandlerAdapter } from '@netifyjs/netify'

import { Session } from '../../../dispatch/session/index.ts'
import { ErrorCode } from '../../balancing/code/error/index.ts'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import { OperationCode } from '../../balancing/code/operation/index.ts'
import { ParameterReader } from '../../balancing/format/reader/index.ts'
import { WebRpcRequestFormat } from '../../balancing/format/rpc/request/index.ts'
import { ServerSettingsRequestFormat } from '../../balancing/format/settings/request/index.ts'
import { Travel } from '../../balancing/travel/index.ts'
import { OperationRequest } from '../../binary/request/index.ts'
import { OperationResponse } from '../../binary/response/index.ts'
import { Envelope } from '../../envelope/index.ts'
import type { Timers } from '../../timers/index.ts'
import { MasterFault } from '../fault/index.ts'
import { type MasterPeer, PeerStage } from '../peer/index.ts'
import type { MasterSettings } from '../settings/index.ts'

/**
 * Turns away operations a client may not send at its login stage
 * @class
 */
export class OperationGate extends InboundHandlerAdapter {
  /**
   * Operations a Master serves once a client is in
   */
  private static readonly SERVED: ReadonlySet<number> = new Set<number>([
    OperationCode.JOIN_LOBBY,
    OperationCode.LEAVE_LOBBY,
    OperationCode.CREATE_GAME,
    OperationCode.JOIN_GAME,
    OperationCode.JOIN_RANDOM_GAME,
    OperationCode.FIND_FRIENDS,
    OperationCode.GET_LOBBY_STATS,
    OperationCode.WEB_RPC,
    OperationCode.SERVER_SETTINGS,
    OperationCode.GET_GAME_LIST,
  ])

  /**
   * Operations that create or join a game
   */
  private static readonly JOINS: ReadonlySet<number> = new Set<number>([
    OperationCode.CREATE_GAME,
    OperationCode.JOIN_GAME,
    OperationCode.JOIN_RANDOM_GAME,
  ])

  /**
   * Flood limits and the disconnect delay
   */
  private readonly settings: MasterSettings

  /**
   * Holds the timers that drop flooding clients
   */
  private readonly timers: Timers

  /**
   * Reads a settings request to find what's wrong with it
   */
  private readonly format: ServerSettingsRequestFormat

  /**
   * Reads a WebRPC request to find what's wrong with it
   */
  private readonly rpc: WebRpcRequestFormat

  /**
   * @param settings flood limits and the disconnect delay
   * @param timers holds the timers that drop flooding clients
   */
  public constructor(settings: MasterSettings, timers: Timers) {
    super()

    this.settings = settings
    this.timers = timers
    this.format = new ServerSettingsRequestFormat()
    this.rpc = new WebRpcRequestFormat()
  }

  /**
   * Lets an operation through, or answers why it can't run
   * @param context the connection
   * @param message an envelope from the message layer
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

    const peer = Session.of<MasterPeer>(context.channel).user
    const refusal = this.refusal(peer, request)
    if (refusal === null) return context.fireChannelRead(message)

    context.writeAndFlushSync(
      Travel.from(envelope)
        .reply()
        .wrap<OperationResponse>(
          OperationResponse.failure(
            request.code,
            refusal.code,
            refusal.message,
          ),
        ),
    )
  }

  /**
   * Why an operation can't run right now, or null
   * @param peer who sent it, or null
   * @param request what they sent
   */
  private refusal(
    peer: MasterPeer | null,
    request: OperationRequest,
  ): MasterFault | null {
    const code = request.code
    const stage = peer?.stage ?? PeerStage.INITIAL

    if (code === OperationCode.AUTHENTICATE) {
      return OperationGate.repeated(stage)
    }

    if (peer === null || stage !== PeerStage.AUTHENTICATED) {
      return OperationGate.early(stage, code)
    }

    if (!OperationGate.SERVED.has(code)) {
      return MasterFault.invalid(ErrorMessage.UNKNOWN_OPERATION_CODE)
    }

    if (OperationGate.JOINS.has(code)) return this.flood(peer)
    if (code === OperationCode.SERVER_SETTINGS) return this.unreadable(request)
    if (code === OperationCode.WEB_RPC) return this.uncallable(peer, request)

    return null
  }

  /**
   * Why a client can't authenticate at its stage, or null
   * @param stage how far the login has got
   */
  private static repeated(stage: number): MasterFault | null {
    if (stage === PeerStage.INITIAL) return null

    return MasterFault.denied(
      stage === PeerStage.AUTHENTICATING
        ? ErrorMessage.AUTHENTICATING
        : ErrorMessage.ALREADY_AUTHENTICATED,
    )
  }

  /**
   * Why an operation is turned away before the login is through
   * @param stage how far the login has got
   * @param code which operation
   */
  private static early(stage: number, code: number): MasterFault {
    const waiting = stage === PeerStage.AUTHENTICATING
    const known =
      code === OperationCode.DEBUG_GAME ||
      (OperationGate.SERVED.has(code) &&
        !(waiting && code === OperationCode.WEB_RPC))

    return known
      ? MasterFault.denied(ErrorMessage.NOT_AUTHORIZED)
      : MasterFault.invalid(ErrorMessage.UNKNOWN_OPERATION_CODE)
  }

  /**
   * Why a create or join is turned away, or null
   * @param peer who sent it
   */
  private flood(peer: MasterPeer): MasterFault | null {
    const settings = this.settings
    if (
      peer.concurrentJoins <= settings.maxConcurrentJoinRequests &&
      peer.successfulJoins <= settings.maxTotalJoinRequests
    ) {
      return null
    }

    peer.hangUp ??= this.timers.after(settings.disconnectDelay, (): void => {
      peer.hangUp = null
      void peer.session.close()
    })

    return MasterFault.denied(ErrorMessage.OPERATION_NOT_ALLOWED_ON_JOIN_STAGE)
  }

  /**
   * What's wrong with a settings request, or null
   * @param request what the client sent
   */
  private unreadable(request: OperationRequest): MasterFault | null {
    const reader = ParameterReader.request(request)
    this.format.read(reader)

    const fault = reader.fault
    if (fault === null) return null

    return MasterFault.invalid(`HandleSettingsRequest error: ${fault}`)
  }

  /**
   * What's wrong with a WebRPC request, or null
   * @param peer who sent it
   * @param request what the client sent
   */
  private uncallable(
    peer: MasterPeer,
    request: OperationRequest,
  ): MasterFault | null {
    const reader = ParameterReader.request(request)
    this.rpc.read(reader)

    const fault = reader.fault
    if (fault === null) return null

    const settings = this.settings
    if (settings.rpc === null) {
      return MasterFault.denied(ErrorMessage.RPC_IS_NOT_SETUP)
    }

    const limit = settings.webRpcHttpCallsLimit
    if (peer.calls.exceeds(settings.clock(), limit)) {
      return MasterFault.of(
        ErrorCode.HTTP_LIMIT_REACHED,
        ErrorMessage.HTTP_FORWARDED_OPERATIONS_LIMIT_REACHED,
      )
    }

    return MasterFault.invalid('Invalid RPC request format: {0}', fault)
  }
}
