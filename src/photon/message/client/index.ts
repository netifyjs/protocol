import type { HandlerContext } from '@netifyjs/netify'

import { ExchangeCode } from '../../crypto/code/index.ts'
import type { MessageFormat } from '../format/index.ts'
import { MessageHandlerAdapter } from '../handler/index.ts'
import type { InitRequest } from '../init/request/index.ts'
import type { PhotonPeer } from '../peer/index.ts'
import { MessageType } from '../type/index.ts'
import { WireMessage } from '../wire/index.ts'

/**
 * The client end of the message layer, for bots and tests
 * @class
 */
export class MessageClientHandler extends MessageHandlerAdapter {
  /**
   * How this client introduces itself
   */
  private readonly init: InitRequest

  /**
   * @param peer what's known about the connection
   * @param format reads and writes what the transport carries
   * @param init how this client introduces itself
   */
  public constructor(
    peer: PhotonPeer,
    format: MessageFormat,
    init: InitRequest,
  ) {
    super(peer, format)

    this.init = init
  }

  /**
   * Sends the init request a transport needs
   * @param context the connection
   */
  public override async channelActive(context: HandlerContext): Promise<void> {
    this.peer.initialise(this.init)

    await this.send(context, WireMessage.init(this.init))
    await context.fireChannelActive()
  }

  /**
   * Passes on responses, events and what the server says for itself
   * @param context the connection
   * @param unit a frame, JSON text, or anything else
   */
  public override channelRead(
    context: HandlerContext,
    unit: unknown,
  ): void | Promise<void> {
    let message: WireMessage | null
    try {
      message = this.format.decode(unit, this.peer)
    } catch (err) {
      this.drop(context, 'Message is unreadable', err)
      return
    }

    if (message === null) return context.fireChannelRead(unit)

    switch (message.type) {
      case MessageType.OPERATION_RESPONSE:
      case MessageType.EVENT:
      case MessageType.DISCONNECT:
        return this.deliver(context, message)
      case MessageType.INTERNAL_RESPONSE:
        this.settle(context, message)
        return context.fireChannelRead(message)
      case MessageType.INIT_RESPONSE:
      case MessageType.MESSAGE:
      case MessageType.RAW_MESSAGE:
        return context.fireChannelRead(message)
      default:
        this.drop(context, 'Message type is unexpected')
    }
  }

  /**
   * Why a message can't be sent, or null
   * @param message what the application wrote
   */
  protected override refusal(message: WireMessage): string | null {
    if (message.encrypted && !this.peer.confidential) {
      return 'Encryption is not established'
    }

    return super.refusal(message)
  }

  /**
   * Finishes a key exchange the server answered
   * @param context the connection
   * @param message an internal response
   */
  private settle(context: HandlerContext, message: WireMessage): void {
    const response = message.response()
    if (response?.code !== ExchangeCode.OPERATION) return

    try {
      this.peer.settle(response)
    } catch (err) {
      this.drop(context, 'Key exchange failed', err)
    }
  }
}
