import { type HandlerContext, InboundHandlerAdapter } from '@netifyjs/netify'

import { ErrorCode } from '../../balancing/code/error/index.ts'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import { ParameterCode } from '../../balancing/code/parameter/index.ts'
import { Travel } from '../../balancing/travel/index.ts'
import { ParameterTable } from '../../binary/parameters/index.ts'
import { OperationRequest } from '../../binary/request/index.ts'
import { OperationResponse } from '../../binary/response/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import { ConnectionProtocol } from '../../crypto/protocol/index.ts'
import { Envelope } from '../../envelope/index.ts'
import { PhotonPeer } from '../../message/peer/index.ts'
import type { RedirectConfig } from '../settings/index.ts'

/**
 * Answers every operation with the address of the master node
 * @class
 */
export class RedirectHandler extends InboundHandlerAdapter {
  /**
   * Address and ports of the master node
   */
  private readonly target: RedirectConfig

  /**
   * @param target address and ports of the master node
   */
  public constructor(target: RedirectConfig) {
    super()

    this.target = target
  }

  /**
   * Sends the client somewhere else, whatever it asked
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

    const transport = PhotonPeer.of(context.channel)?.transport ?? null
    const parameters = ParameterTable.of()
      .set(
        ParameterCode.ADDRESS,
        PhotonValue.string(
          `${this.target.publicIpAddress}:${String(this.port(transport))}`,
        ),
      )
      .set(ParameterCode.NODE_ID, PhotonValue.byte(0))

    context.writeAndFlushSync(
      Travel.from(envelope)
        .reply()
        .wrap<OperationResponse>(
          OperationResponse.of(
            request.code,
            ErrorCode.REDIRECT_REPEAT,
            ErrorMessage.REDIRECT,
            parameters,
          ),
        ),
    )
  }

  /**
   * Port of the master node for a transport
   * @param transport transport id of the client, or null
   */
  private port(transport: number | null): number {
    switch (transport) {
      case ConnectionProtocol.TCP:
        return this.target.tcp ?? 0
      case ConnectionProtocol.UDP:
        return this.target.udp ?? 0
      default:
        return this.target.webSocket ?? 0
    }
  }
}
