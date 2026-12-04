/* eslint-disable @typescript-eslint/no-extraneous-class */
import type { Channel, ChannelSetup } from '@netifyjs/netify'

import {
  ConnectionProtocol,
  type ConnectionProtocolId,
} from '../../crypto/protocol/index.ts'
import { SocketInit } from '../../crypto/init/socket/index.ts'
import { TcpClientCodec } from '../../tcp/client/index.ts'
import type { ServerClock } from '../../tcp/clock/index.ts'
import { TcpServerCodec } from '../../tcp/server/index.ts'
import { WebSocketBridge } from '../../websocket/bridge/index.ts'
import { WebSocketNegotiation } from '../../websocket/negotiation/index.ts'
import {
  Subprotocol,
  type SubprotocolName,
} from '../../websocket/subprotocol/index.ts'
import { BinaryFormat } from '../binary/index.ts'
import { MessageClientHandler } from '../client/index.ts'
import { type InitFields, InitRequest } from '../init/request/index.ts'
import { InternalOperations } from '../internal/index.ts'
import { JsonFormat } from '../json/format/index.ts'
import { PhotonPeer } from '../peer/index.ts'
import { type InitGate, MessageServerHandler } from '../server/index.ts'

/**
 * Settings for the server end of a connection
 */
export type MessageServerOptions = {
  /**
   * Stamps ping answers
   */
  readonly clock?: ServerClock

  /**
   * Reads the token of an init request
   */
  readonly gate?: InitGate

  /**
   * Longest message in bytes
   */
  readonly maxMessageSize?: number

  /**
   * Subprotocols a WebSocket server agrees to
   */
  readonly subprotocols?: readonly SubprotocolName[]

  /**
   * Whether WebSocket connections arrive over TLS
   */
  readonly secure?: boolean
}

/**
 * Settings for the client end of a connection
 */
export type MessageClientOptions = {
  /**
   * Longest message in bytes
   */
  readonly maxMessageSize?: number

  /**
   * Whether a WebSocket connection runs over TLS
   */
  readonly secure?: boolean
}

/**
 * Puts a transport and the message layer under an application's handlers
 * @class
 */
export class MessagePipeline {
  /**
   * Pipeline name of the TCP codec
   */
  public static readonly transport: string = 'photon:tcp'

  /**
   * Pipeline name of the message handler
   */
  public static readonly handler: string = 'photon:message'

  /**
   * What a TCP server's connections need below the application
   * @param setup adds the application's handlers
   * @param options clock, token gate and frame limit
   */
  public static tcpServer(
    setup: ChannelSetup,
    options: MessageServerOptions = {},
  ): ChannelSetup {
    return async (channel: Channel): Promise<void> => {
      channel.pipeline.addLast<TcpServerCodec>(
        MessagePipeline.transport,
        new TcpServerCodec(MessagePipeline.framing(options)),
      )
      MessagePipeline.serve(channel, ConnectionProtocol.TCP, options)

      await setup(channel)
    }
  }

  /**
   * What a WebSocket server's connections need below the application
   * @param setup adds the application's handlers
   * @param options clock, token gate, message limit and subprotocols
   */
  public static webSocketServer(
    setup: ChannelSetup,
    options: MessageServerOptions = {},
  ): ChannelSetup {
    return WebSocketBridge.listener(async (channel: Channel): Promise<void> => {
      MessagePipeline.serve(
        channel,
        MessagePipeline.socket(options.secure),
        options,
      )

      await setup(channel)
    }, MessagePipeline.bridging(options))
  }

  /**
   * What each connection of a reliable UDP server needs below the application
   * @param setup adds the application's handlers
   * @param options clock and token gate
   */
  public static udpServer(
    setup: ChannelSetup,
    options: MessageServerOptions = {},
  ): ChannelSetup {
    return async (channel: Channel): Promise<void> => {
      MessagePipeline.serve(channel, ConnectionProtocol.UDP, options)

      await setup(channel)
    }
  }

  /**
   * What a TCP client needs below its own handlers
   * @param init how the client introduces itself
   * @param setup adds the client's handlers
   * @param options frame limit
   */
  public static tcpClient(
    init: InitRequest | InitFields,
    setup: ChannelSetup,
    options: MessageClientOptions = {},
  ): ChannelSetup {
    return async (channel: Channel): Promise<void> => {
      channel.pipeline.addLast<TcpClientCodec>(
        MessagePipeline.transport,
        new TcpClientCodec(MessagePipeline.framing(options)),
      )
      MessagePipeline.dial(
        channel,
        ConnectionProtocol.TCP,
        MessagePipeline.framed(init),
      )

      await setup(channel)
    }
  }

  /**
   * What a WebSocket client needs below its own handlers
   * @param address server address without a path
   * @param init how the client introduces itself
   * @param setup adds the client's handlers
   * @param options message limit and whether TLS is on
   */
  public static webSocketClient(
    address: string,
    init: InitRequest | InitFields,
    setup: ChannelSetup,
    options: MessageClientOptions = {},
  ): ChannelSetup {
    const request = MessagePipeline.addressed(init)

    return WebSocketBridge.connector(
      `${address}${MessagePipeline.target(request)}`,
      request.protocol,
      async (channel: Channel): Promise<void> => {
        MessagePipeline.dial(
          channel,
          MessagePipeline.socket(options.secure),
          request,
        )

        await setup(channel)
      },
      MessagePipeline.bridging(options),
    )
  }

  /**
   * What a reliable UDP client needs below its own handlers
   * @param init how the client introduces itself
   * @param setup adds the client's handlers
   */
  public static udpClient(
    init: InitRequest | InitFields,
    setup: ChannelSetup,
  ): ChannelSetup {
    return async (channel: Channel): Promise<void> => {
      MessagePipeline.dial(
        channel,
        ConnectionProtocol.UDP,
        MessagePipeline.framed(init),
      )

      await setup(channel)
    }
  }

  /**
   * Adds the server end of the message layer to a connection
   * @param channel the connection
   * @param transport transport the connection arrived on
   * @param options clock and token gate
   */
  private static serve(
    channel: Channel,
    transport: ConnectionProtocolId,
    options: MessageServerOptions,
  ): void {
    const upgrade = WebSocketNegotiation.on(channel)

    channel.pipeline.addLast<MessageServerHandler>(
      MessagePipeline.handler,
      new MessageServerHandler(
        PhotonPeer.open(channel, transport),
        upgrade?.json === true ? new JsonFormat() : BinaryFormat.server(),
        new InternalOperations(options.clock),
        options.gate ?? null,
        upgrade,
      ),
    )
  }

  /**
   * Adds the client end of the message layer to a connection
   * @param channel the connection
   * @param transport transport the connection runs on
   * @param init how the client introduces itself
   */
  private static dial(
    channel: Channel,
    transport: ConnectionProtocolId,
    init: InitRequest,
  ): void {
    channel.pipeline.addLast<MessageClientHandler>(
      MessagePipeline.handler,
      new MessageClientHandler(
        PhotonPeer.open(channel, transport),
        init.protocol === Subprotocol.JSON
          ? new JsonFormat()
          : BinaryFormat.client(),
        init,
      ),
    )
  }

  /**
   * The init request a TCP or UDP client sends
   * @param init a ready request, or what the client says about itself
   */
  private static framed(init: InitRequest | InitFields): InitRequest {
    if (init instanceof InitRequest) return init

    return init.token == null
      ? InitRequest.classic(init)
      : InitRequest.tokened(init)
  }

  /**
   * The init request a WebSocket client sends or leaves in its address
   * @param init a ready request, or what the client says about itself
   */
  private static addressed(init: InitRequest | InitFields): InitRequest {
    if (init instanceof InitRequest) return init

    return init.token == null
      ? InitRequest.addressed(init)
      : InitRequest.tokened(init)
  }

  /**
   * Path and query a WebSocket client upgrades on
   * @param init how the client introduces itself
   */
  private static target(init: InitRequest): string {
    if (init.protocol === Subprotocol.JSON) {
      return `/${init.application ?? ''}?libversion=${init.clientVersion ?? ''}`
    }

    return new SocketInit(
      init.clientVersion,
      init.sdk,
      init.application,
      init.ipv6,
      init.bytes() !== null,
    ).target()
  }

  /**
   * The transport number of a WebSocket connection
   * @param secure whether it runs over TLS
   */
  private static socket(secure: boolean | undefined): ConnectionProtocolId {
    return secure === true
      ? ConnectionProtocol.WEB_SOCKET_SECURE
      : ConnectionProtocol.WEB_SOCKET
  }

  /**
   * Settings for a TCP codec
   * @param options clock and frame limit
   */
  private static framing(
    options: MessageServerOptions & MessageClientOptions,
  ): { maxFrameSize?: number; clock?: ServerClock } {
    return {
      ...(options.maxMessageSize === undefined
        ? {}
        : { maxFrameSize: options.maxMessageSize }),
      ...(options.clock === undefined ? {} : { clock: options.clock }),
    }
  }

  /**
   * Settings for a WebSocket bridge
   * @param options message limit and subprotocols
   */
  private static bridging(
    options: MessageServerOptions & MessageClientOptions,
  ): { maxMessageSize?: number; subprotocols?: readonly SubprotocolName[] } {
    return {
      ...(options.maxMessageSize === undefined
        ? {}
        : { maxMessageSize: options.maxMessageSize }),
      ...(options.subprotocols === undefined
        ? {}
        : { subprotocols: options.subprotocols }),
    }
  }
}
