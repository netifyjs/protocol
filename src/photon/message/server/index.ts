import type { HandlerContext } from '@netifyjs/netify'

import type { ConnectionEncryption } from '../../crypto/connection/index.ts'
import type { WebSocketNegotiation } from '../../websocket/negotiation/index.ts'
import type { MessageFormat } from '../format/index.ts'
import { MessageHandlerAdapter } from '../handler/index.ts'
import { InitRequest } from '../init/request/index.ts'
import type { InternalOperations } from '../internal/index.ts'
import { OnceAnswer } from '../once/index.ts'
import type { PhotonPeer } from '../peer/index.ts'
import { MessageType } from '../type/index.ts'
import { WireMessage } from '../wire/index.ts'

/**
 * Reads the token of an init request and says what encryption it sets up
 */
export type InitGate = (
  init: InitRequest,
  peer: PhotonPeer,
) => ConnectionEncryption | null | Promise<ConnectionEncryption | null>

/**
 * The server end of the message layer
 * @class
 */
export class MessageServerHandler extends MessageHandlerAdapter {
  /**
   * Answers pings and key exchanges
   */
  private readonly internal: InternalOperations

  /**
   * Reads tokens, or null
   */
  private readonly gate: InitGate | null

  /**
   * What a WebSocket upgrade settled, or null
   */
  private readonly upgrade: WebSocketNegotiation | null

  /**
   * @param peer what's known about the connection
   * @param format reads and writes what the transport carries
   * @param internal answers pings and key exchanges
   * @param gate reads tokens, or null
   * @param upgrade what a WebSocket upgrade settled, or null
   */
  public constructor(
    peer: PhotonPeer,
    format: MessageFormat,
    internal: InternalOperations,
    gate: InitGate | null = null,
    upgrade: WebSocketNegotiation | null = null,
  ) {
    super(peer, format)

    this.internal = internal
    this.gate = gate
    this.upgrade = upgrade
  }

  /**
   * Welcomes a WebSocket client that sends no init request
   * @param context the connection
   */
  public override async channelActive(context: HandlerContext): Promise<void> {
    const upgrade = this.upgrade
    if (upgrade !== null && (upgrade.json || !upgrade.query.xInit)) {
      await this.welcome(context, InitRequest.upgraded(upgrade), 0)
    }

    await context.fireChannelActive()
  }

  /**
   * Takes inits and internal operations, passes requests on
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
      return this.reject(context, 'Message is unreadable', err)
    }

    if (message === null) return context.fireChannelRead(unit)
    if (this.peer.init === null) return this.open(context, message)

    switch (message.type) {
      case MessageType.OPERATION:
        return this.deliver(context, message)
      case MessageType.INTERNAL_REQUEST:
        return this.serve(context, message)
      default:
        this.drop(context, 'Message type is unexpected')
    }
  }

  /**
   * Drops a message, and the connection too before its init
   * @param context the connection
   * @param text what happened
   * @param err what went wrong, or nothing
   */
  private reject(
    context: HandlerContext,
    text: string,
    err?: unknown,
  ): void | Promise<void> {
    this.drop(context, text, err)
    if (this.peer.init !== null) return

    return context.close()
  }

  /**
   * Takes the first message, which has to be an init request
   * @param context the connection
   * @param message what arrived first
   */
  private open(
    context: HandlerContext,
    message: WireMessage,
  ): void | Promise<void> {
    const init = message.body
    if (message.type !== MessageType.INIT || !(init instanceof InitRequest)) {
      return this.reject(context, 'First message is not an init')
    }

    return this.welcome(context, init, message.channel)
  }

  /**
   * Keeps an init, sets up its encryption and answers it
   * @param context the connection
   * @param init how the client introduced itself
   * @param channel channel the init came in on
   */
  private async welcome(
    context: HandlerContext,
    init: InitRequest,
    channel: number,
  ): Promise<void> {
    this.peer.initialise(init)

    const encryption = await this.admit(context, init)
    if (encryption !== null && encryption.refusal === null) {
      this.peer.encrypt(encryption)
    }

    await this.send(context, WireMessage.initResponse(channel))
    if (encryption !== null && encryption.refusal !== null) {
      await this.send(
        context,
        WireMessage.enveloped(OnceAnswer.refused(encryption.refusal)),
      )
      await context.close()
      return
    }

    await context.fireUserEventTriggered(init)
  }

  /**
   * What the token of an init sets up, or null
   * @param context the connection
   * @param init how the client introduced itself
   */
  private async admit(
    context: HandlerContext,
    init: InitRequest,
  ): Promise<ConnectionEncryption | null> {
    if (this.gate === null || init.token === null) return null

    try {
      return await this.gate(init, this.peer)
    } catch (cause) {
      await context.close()
      throw new Error('Init gate failed', { cause })
    }
  }

  /**
   * Answers an internal operation on the channel it came in on
   * @param context the connection
   * @param message an internal request
   */
  private serve(context: HandlerContext, message: WireMessage): Promise<void> {
    const request = message.request()
    if (request === null) return Promise.resolve()

    const response = this.internal.answer(request, this.peer)
    if (response.returnCode !== 0) {
      this.drop(context, response.debugMessage ?? 'Internal operation failed')
    }

    return this.send(
      context,
      WireMessage.internalResponse(response, message.channel),
    )
  }
}
