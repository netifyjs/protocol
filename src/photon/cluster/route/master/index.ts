import {
  type Channel,
  DuplexHandlerAdapter,
  type HandlerContext,
} from '@netifyjs/netify'

import { TokenGate } from '../../../authentication/gate/index.ts'
import { AuthenticateRequest } from '../../../balancing/packet/authenticate/request/index.ts'
import { CreateGameRequest } from '../../../balancing/packet/game/create/request/index.ts'
import { CreateGameResponse } from '../../../balancing/packet/game/create/response/index.ts'
import { JoinGameRequest } from '../../../balancing/packet/game/join/request/index.ts'
import { JoinGameResponse } from '../../../balancing/packet/game/join/response/index.ts'
import { JoinRandomGameResponse } from '../../../balancing/packet/game/random/response/index.ts'
import { InitRequest } from '../../../message/init/request/index.ts'
import { PhotonPeer } from '../../../message/peer/index.ts'
import type { Directory } from '../../directory/index.ts'
import { Luggage, type SessionMover } from '../../mover/index.ts'
import { NameRouter } from '../name/index.ts'

/**
 * Moves a Master's clients to the shard of their application
 * @class
 */
export class MasterRouter extends DuplexHandlerAdapter {
  /**
   * Pipeline name of the router
   */
  public static readonly NAME: string = 'photon:cluster:master'

  /**
   * Scope prefix of rooms
   */
  public static readonly SCOPE: string = 'room:'

  /**
   * Carries sessions to other shards
   */
  private readonly mover: SessionMover

  /**
   * Reads the tokens clients show
   */
  private readonly gate: TokenGate

  /**
   * Addresses every shard listens on, or null
   */
  private readonly directory: Directory | null

  /**
   * Room the client last asked for, or null
   */
  private asked: string | null

  /**
   * @param mover carries sessions to other shards
   * @param gate reads the tokens clients show
   * @param directory addresses every shard listens on, or null
   */
  public constructor(
    mover: SessionMover,
    gate: TokenGate,
    directory: Directory | null,
  ) {
    super()

    this.mover = mover
    this.gate = gate
    this.directory = directory
    this.asked = null
  }

  /**
   * Moves a login to the shard its application lives on
   * @param context the connection
   * @param message a packet, or anything else
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (message instanceof CreateGameRequest) this.asked = message.roomName
    if (message instanceof JoinGameRequest) this.asked = message.roomName
    if (message instanceof AuthenticateRequest) {
      return this.login(context, message)
    }

    return context.fireChannelRead(message)
  }

  /**
   * Moves a login if its application lives elsewhere
   * @param context the connection
   * @param message the login
   */
  private async login(
    context: HandlerContext,
    message: AuthenticateRequest,
  ): Promise<void> {
    const application = this.application(message)
    const moved =
      application !== null &&
      (await this.mover.move(
        context,
        `${NameRouter.SCOPE}${application}`,
        Luggage.master(true),
      ))
    if (moved) return

    await context.fireChannelRead(message)
  }

  /**
   * Moves a client its init token let in
   * @param context the connection
   * @param event whatever happened
   */
  public override async userEventTriggered(
    context: HandlerContext,
    event: unknown,
  ): Promise<void> {
    const token =
      event instanceof InitRequest ? TokenGate.admitted(context.channel) : null
    const moved =
      token !== null &&
      (await this.mover.move(
        context,
        `${NameRouter.SCOPE}${token.applicationId ?? ''}`,
        Luggage.master(false),
      ))
    if (moved) return

    await context.fireUserEventTriggered(event)
  }

  /**
   * Points an answer at the shard that owns the room
   * @param context the connection
   * @param message a packet, or anything else
   */
  public override write(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    return context.write(this.directed(context.channel, message))
  }

  /**
   * Points an answer at the shard that owns the room without waiting
   * @param context the connection
   * @param message a packet, or anything else
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    context.writeSync(this.directed(context.channel, message))

    return true
  }

  /**
   * The application a login is for, or null
   * @param request what the client sent
   */
  private application(request: AuthenticateRequest): string | null {
    if (!this.gate.tokened(request)) {
      return request.credentials?.applicationId ?? null
    }

    return this.gate.verify(request.token).token?.applicationId ?? null
  }

  /**
   * An answer with its Game Server address swapped
   * @param channel the connection
   * @param message a packet, or anything else
   */
  private directed(channel: Channel, message: unknown): unknown {
    const transport = PhotonPeer.of(channel)?.transport
    if (transport === undefined) return message

    if (message instanceof CreateGameResponse && message.address !== null) {
      return CreateGameResponse.master(
        this.translated(transport, message.address, message.roomName),
        message.roomName,
        message.token,
        message.nodeId,
      ).via(message.travel)
    }

    if (message instanceof JoinGameResponse && message.address !== null) {
      return JoinGameResponse.master(
        this.translated(transport, message.address, message.roomName),
        message.roomName,
        message.token,
        message.nodeId,
      ).via(message.travel)
    }

    if (
      message instanceof JoinRandomGameResponse &&
      message.address !== null &&
      message.roomName !== null
    ) {
      return JoinRandomGameResponse.success(
        this.translated(transport, message.address, message.roomName),
        message.roomName,
        message.nodeId,
        message.token,
      ).via(message.travel)
    }

    return message
  }

  /**
   * The same listener on the shard that owns a room
   * @param transport transport id of the client
   * @param address a Game Server address of any shard
   * @param answered room name in the answer, or null
   */
  private translated(
    transport: number,
    address: string,
    answered: string | null,
  ): string {
    const room = answered ?? this.asked
    if (this.directory === null || room === null) return address

    return this.directory.translate(
      'game',
      transport,
      address,
      this.mover.ownerOf(`${MasterRouter.SCOPE}${room}`),
    )
  }
}
