import {
  ByteBuf,
  DuplexHandlerAdapter,
  type HandlerContext,
  IdleStateEvent,
} from '@netifyjs/netify'

import { EnetPeer } from '../../enet/peer/index.ts'
import { Envelope } from '../../envelope/index.ts'
import { PhotonPeer } from '../../message/peer/index.ts'
import { WireMessage } from '../../message/wire/index.ts'
import { Subprotocol } from '../../websocket/subprotocol/index.ts'
import { Carriage } from '../carriage/index.ts'
import { Parcel } from '../parcel/index.ts'

/**
 * Passes a moved session's messages to the shard it lives on
 * @class
 */
export class FrontBridge extends DuplexHandlerAdapter {
  /**
   * Pipeline name of the bridge
   */
  public static readonly NAME: string = 'photon:cluster:front'

  /**
   * The last message the client sent, or null
   */
  private last: Envelope | null

  /**
   * Whether the session lives on another shard
   */
  private moved: boolean

  /**
   * Starts with the session on this shard
   */
  public constructor() {
    super()

    this.last = null
    this.moved = false
  }

  /**
   * The last message the client sent, or null
   */
  public get latest(): Envelope | null {
    return this.last
  }

  /**
   * Whether the session lives on another shard
   */
  public get engaged(): boolean {
    return this.moved
  }

  /**
   * Starts passing messages to another shard
   */
  public engage(): void {
    this.moved = true
    this.last = null
  }

  /**
   * Remembers a message, or packs it for the trip
   * @param context the connection
   * @param message an envelope, or anything else
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (this.moved && message instanceof WireMessage) {
      return message.body instanceof Uint8Array
        ? context.fireChannelRead(
            ByteBuf.wrap(Carriage.forward(message, message.body)),
          )
        : context.fireChannelRead(message)
    }

    if (!(message instanceof Envelope)) return context.fireChannelRead(message)

    const envelope = message as Envelope
    if (this.moved) {
      return context.fireChannelRead(ByteBuf.wrap(Carriage.pack(envelope)))
    }

    this.last = envelope
    return context.fireChannelRead(message)
  }

  /**
   * Tells a moved session's shard its client went quiet
   * @param context the connection
   * @param event whatever happened
   */
  public override async userEventTriggered(
    context: HandlerContext,
    event: unknown,
  ): Promise<void> {
    if (
      this.moved &&
      event instanceof IdleStateEvent &&
      event.state === 'reader'
    ) {
      await context.fireChannelRead(ByteBuf.wrap(Carriage.idle()))
      return
    }

    await context.fireUserEventTriggered(event)
  }

  /**
   * Tells a moved session's shard how its client's connection ended
   * @param context the connection
   */
  public override async channelInactive(
    context: HandlerContext,
  ): Promise<void> {
    const closure = EnetPeer.of(context.channel)?.closure ?? null
    if (this.moved && closure !== null) {
      await context.fireChannelRead(ByteBuf.wrap(Carriage.farewell(closure)))
    }

    await context.fireChannelInactive()
  }

  /**
   * Unpacks what a moved session's shard sent
   * @param context where the write goes
   * @param message packed messages, or anything else
   */
  public override write(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    if (!(message instanceof ByteBuf)) return context.write(message)

    const plain = FrontBridge.plain(context)
    const writes: Promise<void>[] = []
    for (const cargo of this.unpack(message)) {
      if (!(cargo instanceof Parcel)) continue

      writes.push(context.write(FrontBridge.outbound(cargo, plain)))
    }

    return Promise.all(writes).then((): void => undefined)
  }

  /**
   * Unpacks what a moved session's shard sent, without a promise
   * @param context where the write goes
   * @param message packed messages, or anything else
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    if (!(message instanceof ByteBuf)) {
      context.writeSync(message)
      return true
    }

    const plain = FrontBridge.plain(context)
    for (const cargo of this.unpack(message)) {
      if (cargo instanceof Parcel) {
        context.writeSync(FrontBridge.outbound(cargo, plain))
      }
    }

    return true
  }

  /**
   * Whether the client reads the bytes every shard shares as they are
   * @param context the connection
   */
  private static plain(context: HandlerContext): boolean {
    return (
      PhotonPeer.of(context.channel)?.init?.protocol ===
      Subprotocol.GP_BINARY_V18
    )
  }

  /**
   * What the message layer is given for a message from the session's shard
   * @param parcel the message, body unread
   * @param plain whether the client reads the bytes every shard shares as they are
   */
  private static outbound(
    parcel: Parcel,
    plain: boolean,
  ): WireMessage | Envelope {
    return parcel.native || plain ? parcel.wire() : parcel.open(null)
  }

  /**
   * The messages in a buffer
   * @param buffer what the session's shard sent
   */
  private unpack(buffer: ByteBuf): ReturnType<typeof Carriage.unpack> {
    return Carriage.unpack(buffer.readBytes(buffer.readableBytes))
  }
}
