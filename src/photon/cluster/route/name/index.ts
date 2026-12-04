import {
  type Channel,
  DuplexHandlerAdapter,
  type HandlerContext,
} from '@netifyjs/netify'

import { Grant } from '../../../balancing/entity/grant/index.ts'
import { AuthenticateRequest } from '../../../balancing/packet/authenticate/request/index.ts'
import { AuthenticateResponse } from '../../../balancing/packet/authenticate/response/index.ts'
import { AuthenticateOnceRequest } from '../../../balancing/packet/once/request/index.ts'
import { AuthenticateOnceResponse } from '../../../balancing/packet/once/response/index.ts'
import { GetRegionsRequest } from '../../../balancing/packet/regions/request/index.ts'
import { GetRegionsResponse } from '../../../balancing/packet/regions/response/index.ts'
import type { Directory } from '../../directory/index.ts'
import { PhotonPeer } from '../../../message/peer/index.ts'
import type { SessionMover } from '../../mover/index.ts'

/**
 * Points a Name Server's answers at the shard of the client's application
 * @class
 */
export class NameRouter extends DuplexHandlerAdapter {
  /**
   * Pipeline name of the router
   */
  public static readonly NAME: string = 'photon:cluster:name'

  /**
   * Scope prefix of applications
   */
  public static readonly SCOPE: string = 'app:'

  /**
   * Knows which shard owns an application
   */
  private readonly mover: SessionMover

  /**
   * Addresses every shard listens on
   */
  private readonly directory: Directory

  /**
   * Application the client last named, or null
   */
  private application: string | null

  /**
   * Transport the client said it moves on with, or null
   */
  private expected: number | null

  /**
   * @param mover knows which shard owns an application
   * @param directory addresses every shard listens on
   */
  public constructor(mover: SessionMover, directory: Directory) {
    super()

    this.mover = mover
    this.directory = directory
    this.application = null
    this.expected = null
  }

  /**
   * Remembers the application a request names
   * @param context the connection
   * @param message a packet, or anything else
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (message instanceof AuthenticateRequest) {
      this.application = message.credentials?.applicationId ?? null
    } else if (message instanceof AuthenticateOnceRequest) {
      this.application = message.credentials?.applicationId ?? null
      this.expected = message.expectedProtocol
    } else if (message instanceof GetRegionsRequest) {
      this.application = message.applicationId
    }

    return context.fireChannelRead(message)
  }

  /**
   * Points an answer at the owning shard's Master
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
   * Points an answer at the owning shard's Master without waiting
   * @param context the connection
   * @param message a packet, or anything else
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    context.writeSync(this.directed(context.channel, message))

    return true
  }

  /**
   * An answer with its Master addresses swapped
   * @param channel the connection
   * @param message a packet, or anything else
   */
  private directed(channel: Channel, message: unknown): unknown {
    const transport = PhotonPeer.of(channel)?.transport
    if (transport === undefined) return message

    if (this.application === null) return message

    if (message instanceof AuthenticateResponse && message.grant !== null) {
      return AuthenticateResponse.success(
        this.granted(transport, message.grant),
      ).via(message.travel)
    }

    if (message instanceof AuthenticateOnceResponse && message.grant !== null) {
      return AuthenticateOnceResponse.success(
        this.granted(this.expected ?? transport, message.grant),
      ).via(message.travel)
    }

    if (message instanceof GetRegionsResponse && message.succeeded) {
      return GetRegionsResponse.success(
        message.regions,
        message.addresses.map<string>((address: string): string =>
          this.translated(transport, address),
        ),
      ).via(message.travel)
    }

    return message
  }

  /**
   * A grant with its Master address swapped
   * @param transport transport id the client goes on with
   * @param grant what the Name Server handed out
   */
  private granted(transport: number, grant: Grant): Grant {
    return Grant.of(
      grant.address === null ? null : this.translated(transport, grant.address),
      grant.token,
      grant.userId,
      grant.nickname,
      grant.encryptionData,
      grant.cluster,
      grant.data,
      grant.position,
      grant.reportQos,
    )
  }

  /**
   * The same listener on the shard that owns the application
   * @param transport transport id the client goes on with
   * @param address a Master address of any shard
   */
  private translated(transport: number, address: string): string {
    const owner = this.mover.ownerOf(
      `${NameRouter.SCOPE}${this.application ?? ''}`,
    )

    return this.directory.translate('master', transport, address, owner)
  }
}
