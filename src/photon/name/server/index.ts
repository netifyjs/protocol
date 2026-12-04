import { type Channel, type ChannelSetup } from '@netifyjs/netify'

import { QuietWatch } from '../../message/watch/index.ts'
import { PacketDispatcher } from '../../../dispatch/dispatcher/index.ts'
import { Applications } from '../../application/index.ts'
import { CustomAuthenticator } from '../../authentication/authenticator/index.ts'
import { TokenKeys } from '../../authentication/keys/index.ts'
import { BalancingCodec } from '../../balancing/codec/index.ts'
import { ServerRole } from '../../balancing/role/index.ts'
import { OnceGate } from '../../crypto/once/gate/index.ts'
import {
  type MessageServerOptions,
  MessagePipeline,
} from '../../message/pipeline/index.ts'
import { Timers } from '../../timers/index.ts'
import type { NameServerConfig } from '../config/index.ts'
import { NameHandler } from '../handler/index.ts'
import type { NamePeer } from '../peer/index.ts'
import { RegionDirectory } from '../regions/index.ts'

/**
 * A Photon Name Server, ready to mount on any transport
 * @class
 */
export class NameServer {
  /**
   * Quiet time before a client is dropped unless told otherwise, in ms
   */
  public static readonly INACTIVITY: number = 10_000

  /**
   * Longest message unless told otherwise, in bytes
   */
  public static readonly MESSAGE_SIZE: number = 512_000

  /**
   * Pipeline name of the idle watch
   */
  public static readonly idle: string = 'photon:idle'

  /**
   * Answers every operation
   */
  private readonly handler: NameHandler

  /**
   * Hangs up on failed logins
   */
  private readonly timers: Timers

  /**
   * Quiet time before a TCP or WebSocket client is dropped in ms
   */
  private readonly inactivity: number

  /**
   * Longest message in bytes
   */
  private readonly maxMessageSize: number

  /**
   * @param config regions, keys and limits
   */
  private constructor(config: NameServerConfig) {
    const authority = TokenKeys.authority(
      config.token,
      TokenKeys.NAME,
      config.clock,
    )
    if (authority === null) throw new Error('Token key is missing')

    const random = config.random ?? Math.random

    this.timers = new Timers()
    this.inactivity = config.inactivityTimeout ?? NameServer.INACTIVITY
    this.maxMessageSize = config.maxMessageSize ?? NameServer.MESSAGE_SIZE
    this.handler = new NameHandler({
      /**
       * Every Master by region
       */
      directory: new RegionDirectory(config.nodes, config.ports, random),
      /**
       * Issues the tokens
       */
      authority,
      /**
       * Decides on authenticate once requests
       */
      once: new OnceGate(config.encryptionModes),
      /**
       * Checks app ids and versions
       */
      applications: new Applications(config.applications),
      /**
       * Runs custom authentication
       */
      authenticator: new CustomAuthenticator(config.authentication),
      /**
       * Hangs up on failed logins
       */
      timers: this.timers,
      /**
       * Off unless asked for
       */
      requireSecureConnection: config.requireSecureConnection ?? false,
      /**
       * Photon's stock 3 seconds
       */
      minDisconnectTime: config.minDisconnectTime ?? 3000,
      /**
       * Photon's stock 10 seconds
       */
      maxDisconnectTime: config.maxDisconnectTime ?? 10_000,
      /**
       * Picks Masters and waits
       */
      random,
    })
  }

  /**
   * A Name Server with its own regions and timers
   * @param config regions, keys and limits
   */
  public static of(config: NameServerConfig): NameServer {
    return new NameServer(config)
  }

  /**
   * A dispatcher with every Name Server operation
   */
  public dispatcher(): PacketDispatcher<NamePeer> {
    return PacketDispatcher.of<NamePeer>().add<NameHandler>(this.handler)
  }

  /**
   * What a TCP listener's connections need
   */
  public tcp(): ChannelSetup {
    return MessagePipeline.tcpServer(this.setup(true), this.options())
  }

  /**
   * What each connection of a reliable UDP listener needs
   */
  public udp(): ChannelSetup {
    return MessagePipeline.udpServer(this.setup(false), this.options())
  }

  /**
   * What a WebSocket listener's connections need
   * @param secure whether connections arrive over TLS
   */
  public webSocket(secure = false): ChannelSetup {
    return MessagePipeline.webSocketServer(this.setup(true), {
      ...this.options(),
      /**
       * Decides the transport clients are counted as
       */
      secure,
    })
  }

  /**
   * Stops every timer
   */
  public shutdown(): void {
    this.timers.shutdown()
  }

  /**
   * Adds the codec and the operations to a connection
   * @param watched whether quiet connections are dropped
   */
  private setup(watched: boolean): ChannelSetup {
    return (channel: Channel): void => {
      if (watched && this.inactivity > 0) {
        channel.pipeline.addFirst<QuietWatch>(
          NameServer.idle,
          new QuietWatch(this.inactivity),
        )
      }

      channel.pipeline
        .addLast<BalancingCodec>(
          'photon:balancing',
          BalancingCodec.of(ServerRole.NAME),
        )
        .addLast<PacketDispatcher<NamePeer>>(
          'photon:dispatcher',
          this.dispatcher(),
        )
    }
  }

  /**
   * Settings for the message layer
   */
  private options(): MessageServerOptions {
    return {
      /**
       * Larger messages are refused
       */
      maxMessageSize: this.maxMessageSize,
    }
  }
}
