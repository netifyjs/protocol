import { type Channel, type ChannelSetup } from '@netifyjs/netify'

import { QuietWatch } from '../../message/watch/index.ts'
import { PacketDispatcher } from '../../../dispatch/dispatcher/index.ts'
import { Applications } from '../../application/index.ts'
import { CustomAuthenticator } from '../../authentication/authenticator/index.ts'
import { TokenGate } from '../../authentication/gate/index.ts'
import { TokenKeys } from '../../authentication/keys/index.ts'
import { BalancingCodec } from '../../balancing/codec/index.ts'
import { ServerRole } from '../../balancing/role/index.ts'
import {
  type MessageServerOptions,
  MessagePipeline,
} from '../../message/pipeline/index.ts'
import type { MasterFeed } from '../../registry/index.ts'
import { Timers } from '../../timers/index.ts'
import { MasterApplication } from '../application/index.ts'
import { OperationGate } from '../gate/index.ts'
import { MasterHandler } from '../handler/index.ts'
import type { MasterPeer } from '../peer/index.ts'
import { RedirectHandler } from '../redirect/index.ts'
import { type MasterServerConfig, MasterSettings } from '../settings/index.ts'

/**
 * A Photon Master Server, ready to mount on any transport
 * @class
 */
export class MasterServer {
  /**
   * Pipeline name of the idle watch
   */
  public static readonly idle: string = 'photon:idle'

  /**
   * Where Game Servers report to
   */
  public readonly feed: MasterFeed

  /**
   * Every setting with its default filled in
   */
  private readonly settings: MasterSettings

  /**
   * Holds every timer of the server
   */
  private readonly timers: Timers

  /**
   * Lobbies and games of the server
   */
  private readonly application: MasterApplication

  /**
   * Checks the tokens clients bring
   */
  public readonly tokens: TokenGate

  /**
   * Serves every operation
   */
  private readonly handler: MasterHandler

  /**
   * @param config keys, limits and intervals
   */
  private constructor(config: MasterServerConfig) {
    const settings = new MasterSettings(config)
    const timers = new Timers()
    const application = new MasterApplication(settings, timers)
    const authenticator = new CustomAuthenticator(settings.authentication)
    const authority = TokenKeys.authority(
      settings.token,
      TokenKeys.MASTER,
      config.clock,
    )

    this.settings = settings
    this.timers = timers
    this.application = application
    this.feed = application
    this.tokens = new TokenGate(authority, authenticator.enabled)
    this.handler = new MasterHandler({
      /**
       * Lobbies, games, statistics and settings
       */
      application,
      /**
       * Checks the tokens clients bring
       */
      gate: this.tokens,
      /**
       * Issues tokens for logins without one
       */
      authority,
      /**
       * Runs custom authentication
       */
      authenticator,
      /**
       * Checks app ids and versions of logins without a token
       */
      applications: new Applications(settings.applications),
    })
  }

  /**
   * A Master with its own lobbies, games and timers
   * @param config keys, limits and intervals
   */
  public static of(config: MasterServerConfig = {}): MasterServer {
    return new MasterServer(config)
  }

  /**
   * A dispatcher with every Master operation
   */
  public dispatcher(): PacketDispatcher<MasterPeer> {
    return PacketDispatcher.of<MasterPeer>().add<MasterHandler>(this.handler)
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
   * Stops every timer and closes every lobby
   */
  public shutdown(): void {
    this.timers.shutdown()
    this.application.shutdown()
  }

  /**
   * Adds the gate, the codec and the operations to a connection
   * @param watched whether quiet connections are dropped
   */
  public setup(watched: boolean): ChannelSetup {
    return (channel: Channel): void => {
      const inactivity = this.settings.inactivityTimeout
      if (watched && inactivity > 0) {
        channel.pipeline.addFirst<QuietWatch>(
          MasterServer.idle,
          new QuietWatch(inactivity),
        )
      }

      const redirect = this.settings.redirect
      if (redirect !== null) {
        channel.pipeline.addLast<RedirectHandler>(
          'photon:redirect',
          new RedirectHandler(redirect),
        )
        return
      }

      channel.pipeline
        .addLast<OperationGate>(
          'photon:gate',
          new OperationGate(this.settings, this.timers),
        )
        .addLast<BalancingCodec>(
          'photon:balancing',
          BalancingCodec.of(ServerRole.MASTER),
        )
        .addLast<PacketDispatcher<MasterPeer>>(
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
      maxMessageSize: this.settings.maxMessageSize,
      /**
       * Lets clients in by the token of their init request
       */
      gate: this.tokens.init,
    }
  }
}
