import { Arrive, Move } from '../../../shards/handoff/packets/index.ts'
import {
  Hello,
  Refused,
  Welcome,
} from '../../../session/handshake/packets/index.ts'
import { RpcReply } from '../../../session/rpc/packets/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import type { BrowserWire } from '../../terms/wire/index.ts'
import type { BrowserAskOptions } from '../ask/index.ts'
import type { CloseListener } from '../closed/index.ts'
import { ClientConfig } from '../config/index.ts'
import type { BrowserSocketConstructor } from '../constructor/index.ts'
import { ClientEvents } from '../events/index.ts'
import type { HandshakeListener } from '../greeted/index.ts'
import type { HandshakeTerms } from '../handshake/index.ts'
import { PayloadDecoder } from '../payload/index.ts'
import { ReadyGate } from '../ready/index.ts'
import type { ReconnectBackoff } from '../retry/index.ts'
import { ClientRpc } from '../rpc/index.ts'
import { ClientSession } from '../session/index.ts'
import { ShardTarget } from '../shard/index.ts'
import type { BrowserSocket } from '../socket/index.ts'
import type { BrowserHandshakeOptions } from '../../terms/handshake/index.ts'
import type { BrowserReconnectOptions } from '../reconnect/index.ts'

/**
 * Minimal close event shape received from a WebSocket
 */
export type BrowserCloseEvent = {
  /**
   * WebSocket close status code
   */
  readonly code?: number

  /**
   * WebSocket close reason text
   */
  readonly reason?: string
}

/**
 * Minimal message event shape received from a WebSocket
 */
export type BrowserMessageEvent = {
  /**
   * Inbound message payload
   */
  readonly data: unknown
}

/**
 * Configuration for ProtocolClient.connect
 */
export type ProtocolClientOptions = {
  /**
   * Browser wire protocol encoding and decoding frames
   */
  readonly protocol: BrowserWire

  /**
   * Optional WebSocket subprotocols passed to the constructor
   */
  readonly protocols?: string | string[]

  /**
   * Reconnect behaviour after unexpected disconnects
   */
  readonly reconnect?: BrowserReconnectOptions | boolean

  /**
   * Optional handshake versions and features negotiated on open
   */
  readonly handshake?: BrowserHandshakeOptions

  /**
   * Default RPC timeout in ms, 5000 by default
   */
  readonly rpcTimeout?: number

  /**
   * Maximum concurrent in-flight RPC requests, 1024 by default
   */
  readonly maxPendingRpc?: number

  /**
   * Maps a shard handoff host and port into a WebSocket URL
   * @param host target host from Move
   * @param port target port from Move
   */
  readonly resolveShardUrl?: (host: string, port: number) => string

  /**
   * Allows default shard handoff to a different host, false by default
   */
  readonly allowCrossHostMove?: boolean

  /**
   * Allows shard handoff from wss to ws, false by default
   */
  readonly allowDowngrade?: boolean

  /**
   * Custom WebSocket constructor, globalThis.WebSocket by default
   */
  readonly webSocket?: BrowserSocketConstructor
}

/**
 * Zero-dependency browser WebSocket client speaking Netify protocols
 * @class
 */
export class ProtocolClient {
  /**
   * Active wire protocol
   */
  private readonly protocol: BrowserWire

  /**
   * Optional WebSocket subprotocols
   */
  private readonly subprotocols: string | string[] | undefined

  /**
   * Reconnect backoff state and timer
   */
  private readonly reconnect: ReconnectBackoff

  /**
   * Handshake terms, or null
   */
  private readonly handshake: HandshakeTerms | null

  /**
   * Correlated RPC request manager
   */
  private readonly rpc: ClientRpc

  /**
   * Shard handoff URL resolver
   */
  private readonly shard: ShardTarget

  /**
   * WebSocket constructor
   */
  private readonly socketFactory: BrowserSocketConstructor

  /**
   * Packet and lifecycle listener registry
   */
  private readonly events: ClientEvents

  /**
   * Pending readiness promise gate
   */
  private readonly gate: ReadyGate

  /**
   * Active socket, handshake agreement and move token state
   */
  private readonly session: ClientSession

  /**
   * Current target WebSocket URL
   */
  private url: string

  /**
   * @param url initial WebSocket URL
   * @param options validated client options
   * @param config resolved client configuration
   */
  private constructor(
    url: string,
    options: ProtocolClientOptions,
    config: ClientConfig,
  ) {
    this.protocol = options.protocol
    this.subprotocols = options.protocols
    this.reconnect = config.reconnect
    this.handshake = config.handshake
    this.rpc = new ClientRpc(
      options.protocol,
      config.rpcTimeout,
      config.maxPendingRpc,
      options.protocol.rpcOptions?.maxBody ?? null,
    )
    this.shard = new ShardTarget(
      options.resolveShardUrl ?? null,
      options.allowCrossHostMove ?? false,
      options.allowDowngrade ?? false,
    )
    this.socketFactory = config.socketFactory
    this.events = new ClientEvents()
    this.gate = new ReadyGate()
    this.session = new ClientSession()
    this.url = url

    if (this.handshake !== null) this.protocol.enableHandshake()
    if (this.shard.custom) this.protocol.enableHandoff()

    this.openSocket(true)
  }

  /**
   * Opens a browser client connection to a Netify WebSocket server
   * @param url target WebSocket URL
   * @param options protocol and client settings
   */
  public static connect(
    url: string,
    options: ProtocolClientOptions,
  ): ProtocolClient {
    const config = ClientConfig.resolve(url, options)
    return new ProtocolClient(url, options, config)
  }

  /**
   * Whether the socket is open and any configured handshake has succeeded
   */
  public get connected(): boolean {
    return this.session.connected
  }

  /**
   * Negotiated handshake version, or null
   */
  public get version(): number | null {
    return this.session.version
  }

  /**
   * Negotiated handshake features
   */
  public get features(): ReadonlySet<string> {
    return this.session.features
  }

  /**
   * Whether a handshake feature was agreed with the server
   * @param feature feature name to check
   */
  public has(feature: string): boolean {
    return this.session.has(feature)
  }

  /**
   * Resolves once the connection is open and any handshake has completed
   */
  public get ready(): Promise<void> {
    if (this.session.connected) return Promise.resolve()
    if (this.session.isClosed())
      return Promise.reject(new Error('Client closed'))

    return this.gate.wait()
  }

  /**
   * Subscribes to inbound packets of one class and returns an unsubscribe callback
   * @param type packet class to listen for
   * @param listener callback invoked with each decoded packet
   */
  public on<P extends object>(
    type: SchemaType<P>,
    listener: (packet: P) => void,
  ): () => void {
    return this.events.on<P>(type, listener)
  }

  /**
   * Subscribes to connection open events
   * @param listener callback invoked once ready
   */
  public onOpen(listener: () => void): () => void {
    return this.events.onOpen(listener)
  }

  /**
   * Subscribes to socket close events
   * @param listener callback invoked with close code and reason
   */
  public onClose(listener: CloseListener): () => void {
    return this.events.onClose(listener)
  }

  /**
   * Subscribes to protocol and socket errors
   * @param listener callback invoked with each error
   */
  public onError(listener: (error: Error) => void): () => void {
    return this.events.onError(listener)
  }

  /**
   * Subscribes to handshake completion events
   * @param listener callback invoked with agreed version and features
   */
  public onHandshake(listener: HandshakeListener): () => void {
    return this.events.onHandshake(listener)
  }

  /**
   * Encodes and sends a packet over the active connection
   * @param packet outbound packet instance
   */
  public send(packet: object): void {
    const socket = this.session.active
    if (!this.session.connected || socket === null) {
      throw new Error('Client is not connected')
    }

    socket.send(this.protocol.encode(packet))
  }

  /**
   * Sends a correlated RPC request and resolves with the decoded reply packet
   * @param packet outbound request packet
   * @param options optional timeout and abort signal
   */
  public ask<R extends object>(
    packet: object,
    options: BrowserAskOptions = {},
  ): Promise<R> {
    const socket = this.session.active
    if (!this.session.connected || socket === null) {
      return Promise.reject(new Error('Client is not connected'))
    }

    return this.rpc.ask<R>(socket, packet, options)
  }

  /**
   * Permanently closes the client, cancels reconnects and rejects pending RPC calls
   * @param code optional WebSocket close status code
   * @param reason optional close reason text
   */
  public close(code?: number, reason?: string): void {
    if (this.session.isClosed()) return

    this.session.markClosed()
    this.reconnect.cancel()
    this.rpc.abortAll('Client closed')
    this.gate.reject(new Error('Client closed'))

    const active = this.session.close()
    if (active !== null) ClientSession.closeSocket(active, code, reason)
  }

  /**
   * Opens a fresh WebSocket to the current URL and wires its handlers
   * @param initial whether this is the initial connect call
   */
  private openSocket(initial = false): void {
    if (this.session.isClosed()) return

    let socket: BrowserSocket
    try {
      socket =
        this.subprotocols === undefined
          ? new this.socketFactory(this.url)
          : new this.socketFactory(this.url, this.subprotocols)
    } catch (cause) {
      if (initial) throw cause

      const error =
        cause instanceof Error
          ? cause
          : new Error('WebSocket open failed', { cause })
      this.session.clearOpenFailure()
      this.events.emitError(error)
      if (!this.session.isClosed() && !this.scheduleReconnect()) {
        this.gate.reject(error)
      }

      return
    }

    this.session.attach(socket)

    socket.onopen = (): void => {
      if (!this.session.isCurrent(socket)) return

      this.handleOpen(socket)
    }

    socket.onmessage = (event: BrowserMessageEvent): void => {
      if (!this.session.isCurrent(socket)) return

      this.handleMessage(socket, event.data)
    }

    socket.onerror = (): void => {
      if (!this.session.isCurrent(socket)) return

      this.events.emitError(new Error('WebSocket error'))
    }

    socket.onclose = (event: BrowserCloseEvent): void => {
      if (!this.session.isCurrent(socket)) return

      this.handleClose(event.code ?? 1005, event.reason ?? '')
    }
  }

  /**
   * Handles a newly opened socket, initiating handshake or marking ready
   * @param socket active socket instance
   */
  private handleOpen(socket: BrowserSocket): void {
    if (this.handshake !== null) {
      try {
        socket.send(this.protocol.encode(this.handshake.hello()))
      } catch (cause) {
        const error =
          cause instanceof Error
            ? cause
            : new Error('Handshake failed', { cause })
        this.events.emitError(error)
        if (this.session.isCurrent(socket)) {
          this.gate.reject(error)
          socket.close(1002, 'Handshake failed')
        }
      }

      return
    }

    this.markReady(socket)
  }

  /**
   * Marks the active connection ready, sending any pending move token
   * @param socket active socket instance
   */
  private markReady(socket: BrowserSocket): boolean {
    const token = this.session.takeMoveToken()
    if (token !== null) {
      try {
        socket.send(this.protocol.encode(Arrive.of({ token })))
      } catch (cause) {
        const error =
          cause instanceof Error
            ? cause
            : new Error('Arrival failed', { cause })
        this.events.emitError(error)
        if (this.session.isCurrent(socket)) {
          this.gate.reject(error)
          socket.close(1002, 'Arrival failed')
        }

        return false
      }
    }

    this.session.markGreeted()
    this.reconnect.reset()
    this.gate.resolve()

    return this.events.emitOpen((): boolean => this.session.isCurrent(socket))
  }

  /**
   * Decodes and routes an inbound WebSocket message
   * @param socket active socket instance
   * @param raw raw message payload
   */
  private handleMessage(socket: BrowserSocket, raw: unknown): void {
    let packet: object
    try {
      packet = PayloadDecoder.decode(this.protocol, raw)
    } catch (cause) {
      this.failMessage(
        socket,
        cause instanceof Error
          ? cause
          : new Error('Decoding failed', { cause }),
      )
      return
    }

    if (!this.session.isGreeted) {
      this.handleHandshakePacket(socket, packet)
      return
    }

    if (packet instanceof RpcReply) {
      this.rpc.settle(packet)
      return
    }

    if (packet instanceof Move) {
      this.handleMove(socket, packet)
      return
    }

    if (
      packet instanceof Hello ||
      packet instanceof Welcome ||
      packet instanceof Refused
    ) {
      const error = new Error('Handshake is repeated')
      this.events.emitError(error)
      if (this.session.isCurrent(socket)) {
        socket.close(1002, 'Handshake is repeated')
      }

      return
    }

    this.events.emitPacket(packet)
  }

  /**
   * Reports a message decode failure and aborts an unfinished handshake
   * @param socket active socket instance
   * @param error decoding error to report
   */
  private failMessage(socket: BrowserSocket, error: Error): void {
    this.events.emitError(error)
    if (!this.session.isGreeted && this.session.isCurrent(socket)) {
      this.gate.reject(error)
      socket.close(1002, 'Handshake failed')
    }
  }

  /**
   * Handles the server's Welcome or Refused response before traffic opens
   * @param socket active socket instance
   * @param packet decoded first packet from the server
   */
  private handleHandshakePacket(socket: BrowserSocket, packet: object): void {
    const terms = this.handshake
    if (terms === null) return

    if (packet instanceof Welcome) {
      const reason = terms.refusal(packet)
      if (reason !== null) {
        const error = new Error(reason)
        this.reconnect.cancel()
        this.session.failPermanently(socket)
        this.events.emitError(error)
        this.gate.reject(error)
        socket.close(1002, reason)
        return
      }

      this.session.agree(packet.version, packet.features)
      if (!this.markReady(socket)) return

      this.events.emitHandshake(packet.version, packet.features, (): boolean =>
        this.session.isCurrent(socket),
      )
      return
    }

    if (packet instanceof Refused) {
      this.events.emitPacket(packet)
      if (!this.session.isCurrent(socket)) return

      const error = new Error(
        packet.reason.length > 0 ? packet.reason : 'Version is refused',
        { cause: packet },
      )
      this.reconnect.cancel()
      this.session.failPermanently(socket)
      this.events.emitError(error)
      this.gate.reject(error)
      socket.close(1000, 'Version refused')
      return
    }

    const error = new Error('Welcome is missing')
    this.events.emitError(error)
    if (this.session.isCurrent(socket)) {
      this.gate.reject(error)
      socket.close(1002, 'Welcome is missing')
    }
  }

  /**
   * Redirects the client to another shard upon receiving a Move packet
   * @param socket current shard socket
   * @param move shard target and token
   */
  private handleMove(socket: BrowserSocket, move: Move): void {
    let nextUrl: string
    try {
      nextUrl = this.shard.resolve(this.url, move.host, move.port)
    } catch (cause) {
      this.events.emitError(
        cause instanceof Error
          ? cause
          : new Error('Shard URL is invalid', { cause }),
      )
      return
    }

    this.rpc.abortAll('Connection moved')
    this.reconnect.cancel()
    ClientSession.detach(socket)
    this.session.reset()
    socket.close(1000, 'Moved')

    this.events.emitPacket(move)
    if (this.session.isClosed() || this.session.hasSocket()) return

    this.session.queueMove(move.token)
    this.url = nextUrl
    this.openSocket()
  }

  /**
   * Cleans up after a socket closes and schedules reconnection if enabled
   * @param code WebSocket close status code
   * @param reason close reason text
   */
  private handleClose(code: number, reason: string): void {
    this.session.reset()
    this.rpc.abortAll('Connection closed')

    this.events.emitClose(code, reason)

    if (this.session.isClosed()) return
    if (this.scheduleReconnect()) return

    this.gate.reject(new Error('Connection closed'))
  }

  /**
   * Schedules the next reconnect attempt
   */
  private scheduleReconnect(): boolean {
    return this.reconnect.schedule((): void => {
      this.openSocket()
    })
  }
}
