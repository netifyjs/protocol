import {
  ByteBuf,
  DuplexHandlerAdapter,
  type HandlerContext,
  IdleStateEvent,
  pending,
} from '@netifyjs/netify'

import { ConnectionProtocol } from '../../crypto/protocol/index.ts'
import { DisconnectReason, EnetClosure } from '../../enet/closure/index.ts'
import { Envelope } from '../../envelope/index.ts'
import { PhotonPeer } from '../../message/peer/index.ts'
import type { InitRequest } from '../../message/init/request/index.ts'
import { type Cargo, Carriage } from '../carriage/index.ts'
import type { Parcel } from '../parcel/index.ts'

/**
 * The message layer of a session whose client is on another shard
 * @class
 */
export class BackBridge extends DuplexHandlerAdapter {
  /**
   * Pipeline name of the bridge
   */
  public static readonly NAME: string = 'photon:cluster:back'

  /**
   * How the client introduced itself
   */
  private readonly init: InitRequest

  /**
   * @param init how the client introduced itself
   */
  public constructor(init: InitRequest) {
    super()

    this.init = init
  }

  /**
   * Unpacks what the client's shard sent
   * @param context the connection
   * @param message packed messages, or anything else
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (!(message instanceof ByteBuf)) return context.fireChannelRead(message)

    return this.pass(
      context,
      Carriage.unpack(message.readBytes(message.readableBytes)),
      0,
    )
  }

  /**
   * Hands on everything a run of bytes carried, in order
   * @param context the connection
   * @param cargoes what was unpacked
   * @param from the first one still to go
   */
  private pass(
    context: HandlerContext,
    cargoes: readonly Cargo[],
    from: number,
  ): void | Promise<void> {
    for (let index = from; index < cargoes.length; index++) {
      const cargo = cargoes[index]
      if (cargo === undefined) continue

      const handed = pending(this.hand(context, cargo))
      if (handed !== null) {
        return handed.then((): void | Promise<void> =>
          this.pass(context, cargoes, index + 1),
        )
      }
    }
  }

  /**
   * Hands on one thing the client's shard sent
   * @param context the connection
   * @param cargo a message or a note
   */
  private hand(context: HandlerContext, cargo: Cargo): void | Promise<void> {
    if (cargo instanceof EnetClosure) {
      EnetClosure.note(context.channel, cargo)
      return
    }

    if (cargo === 'introduction') {
      return context.fireUserEventTriggered(this.init)
    }

    if (cargo === 'idle') {
      return context.fireUserEventTriggered(new IdleStateEvent('reader', true))
    }

    const envelope = BackBridge.opened(context, cargo)
    if (envelope !== null) return context.fireChannelRead(envelope)
  }

  /**
   * Notes an ending this shard chose for a client on reliable UDP
   * @param context the connection
   */
  public override channelInactive(context: HandlerContext): Promise<void> {
    const channel = context.channel
    const datagrams =
      PhotonPeer.of(channel)?.transport === ConnectionProtocol.UDP
    if (datagrams && EnetClosure.noted(channel) === null) {
      EnetClosure.note(channel, EnetClosure.local(DisconnectReason.LOGIC))
    }

    return context.fireChannelInactive()
  }

  /**
   * Packs a message for the client's shard
   * @param context where the write goes
   * @param message an envelope, or anything else
   */
  public override write(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    if (!(message instanceof Envelope)) return context.write(message)

    return context.write(
      ByteBuf.wrap(BackBridge.packed(context, message as Envelope)),
    )
  }

  /**
   * Packs a message for the client's shard, without a promise
   * @param context where the write goes
   * @param message an envelope, or anything else
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    if (!(message instanceof Envelope)) return false

    context.writeSync(
      ByteBuf.wrap(BackBridge.packed(context, message as Envelope)),
    )
    return true
  }

  /**
   * A message from the client with its body read, or null
   * @param context the connection
   * @param parcel the message, body unread
   */
  private static opened(
    context: HandlerContext,
    parcel: Parcel,
  ): Envelope | null {
    try {
      return parcel.open(PhotonPeer.of(context.channel)?.serialiser ?? null)
    } catch (err) {
      context.pipeline.logger.debug(
        { channel: context.channel.id, err },
        'Message is unreadable',
      )
      return null
    }
  }

  /**
   * A message for the client, written its own way if it has one
   * @param context the connection
   * @param envelope what to carry
   */
  private static packed(
    context: HandlerContext,
    envelope: Envelope,
  ): Uint8Array {
    const serialiser = PhotonPeer.of(context.channel)?.serialiser ?? null

    return serialiser === null
      ? Carriage.pack(envelope)
      : Carriage.native(envelope, serialiser)
  }
}
