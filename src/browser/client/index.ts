import { DecoderError } from '@netifyjs/netify/errors'

import { Arrive, Move } from '../../handoff/packets/index.ts'
import { Hello, Refused, Welcome } from '../../handshake/packets/index.ts'
import { RpcReply, RpcRequest } from '../../rpc/packets/index.ts'
import type { SchemaType } from '../../schema/index.ts'
import type { BrowserHandshakeOptions, BrowserWire } from '../terms/index.ts'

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
 * Structural contract matching standard browser WebSocket instances
 */
export type BrowserSocket = {
  /**
   * Controls binary message payload type
   */
  binaryType: string

  /**
   * Current socket lifecycle state
   */
  readonly readyState: number

  /**
   * Sends a text or binary message
   * @param data encoded wire payload
   */
  send(data: string | Uint8Array): void

  /**
   * Closes the underlying socket
   * @param code optional WebSocket close status code
   * @param reason optional close reason text
   */
  close(code?: number, reason?: string): void

  /**
   * Open lifecycle handler
   */
  onopen: ((event: never) => void) | null

  /**
   * Inbound message handler
   */
  onmessage: ((event: never) => void) | null

  /**
   * Socket error handler
   */
  onerror: ((event: never) => void) | null

  /**
   * Close lifecycle handler
   */
  onclose: ((event: never) => void) | null
}

/**
 * Constructor creating a browser-compatible WebSocket
 */
export type BrowserSocketConstructor = new (
  url: string,
  protocols?: string | string[],
) => BrowserSocket

/**
 * Automatic reconnect configuration for ProtocolClient
 */
export type BrowserReconnectOptions = {
  /**
   * Whether to reconnect after unexpected disconnects, true by default
   */
  readonly enabled?: boolean

  /**
   * Delay in ms before the first reconnect attempt, 250 by default
   */
  readonly initialDelay?: number

  /**
   * Maximum backoff delay in ms between reconnect attempts, 10000 by default
   */
  readonly maxDelay?: number

  /**
   * Maximum consecutive reconnect attempts, 0 for unlimited
   */
  readonly maxAttempts?: number
}

/**
 * Per-call options for ProtocolClient.ask
 */
export type BrowserAskOptions = {
  /**
   * Timeout in ms before this request rejects
   */
  readonly timeout?: number

  /**
   * Signal cancelling this request early
   */
  readonly signal?: AbortSignal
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
 * Resolved reconnect settings kept on the client
 */
type ReconnectConfig = {
  /**
   * Whether automatic reconnection is active
   */
  readonly enabled: boolean

  /**
   * Base delay in ms
   */
  readonly initialDelay: number

  /**
   * Maximum delay in ms
   */
  readonly maxDelay: number

  /**
   * Maximum attempts, or 0 for unlimited
   */
  readonly maxAttempts: number
}

/**
 * Resolved handshake terms kept on the client
 */
type HandshakeConfig = {
  /**
   * Lowest offered version
   */
  readonly oldest: number

  /**
   * Highest offered version
   */
  readonly newest: number

  /**
   * Set of every offered version
   */
  readonly versions: ReadonlySet<number>

  /**
   * Offered feature names in order
   */
  readonly features: readonly string[]

  /**
   * Offered feature names as a set
   */
  readonly featureSet: ReadonlySet<string>
}

/**
 * Pending RPC request waiting for a reply
 */
type PendingCall = {
  /**
   * Resolves with the decoded reply packet
   */
  readonly resolve: (value: unknown) => void

  /**
   * Rejects with an error
   */
  readonly reject: (reason: Error) => void

  /**
   * Monotonic expiration timestamp in ms
   */
  readonly deadline: number

  /**
   * Optional caller abort signal
   */
  readonly signal: AbortSignal | null

  /**
   * Bound abort listener attached to signal, or null
   */
  readonly onAbort: (() => void) | null
}

/**
 * Packet listener callback
 */
type PacketListener = (packet: object) => void

/**
 * Close event listener callback
 */
type CloseListener = (code: number, reason: string) => void

/**
 * Handshake completion listener callback
 */
type HandshakeListener = (version: number, features: readonly string[]) => void

/**
 * Zero-dependency browser WebSocket client speaking Netify protocols
 * @class
 */
export class ProtocolClient {
  /**
   * Standard WebSocket OPEN readyState value
   */
  private static readonly openState: number = 1

  /**
   * Default RPC timeout in ms
   */
  private static readonly defaultRpcTimeout: number = 5000

  /**
   * Longest timeout supported by signed 32-bit timers, in ms
   */
  private static readonly maxTimeout: number = 2_147_483_647

  /**
   * Default cap on concurrent pending RPC requests
   */
  private static readonly defaultMaxPendingRpc: number = 1024

  /**
   * Maximum features permitted by the handshake schema
   */
  private static readonly maxFeatures: number = 32

  /**
   * Pattern every handshake feature name must match
   */
  private static readonly featurePattern: RegExp = /^[a-z0-9_.-]{1,32}$/

  /**
   * Shared UTF-8 encoder for fallback text RPC envelopes
   */
  private static readonly textEncoder: TextEncoder =
    /* @__PURE__ */ new TextEncoder()

  /**
   * Characters disallowed in raw Move hostnames
   */
  private static readonly forbiddenHost: RegExp = /[\s/?#@\\]/

  /**
   * Active wire protocol
   */
  private readonly protocol: BrowserWire

  /**
   * Optional WebSocket subprotocols
   */
  private readonly subprotocols: string | string[] | undefined

  /**
   * Reconnect configuration
   */
  private readonly reconnect: ReconnectConfig

  /**
   * Handshake terms, or null
   */
  private readonly handshake: HandshakeConfig | null

  /**
   * Default RPC timeout in ms
   */
  private readonly rpcTimeout: number

  /**
   * Cap on concurrent in-flight RPC requests
   */
  private readonly maxPendingRpc: number

  /**
   * Maximum encoded RPC request body size in bytes, or null
   */
  private readonly maxRpcBody: number | null

  /**
   * Custom shard URL resolver, or null
   */
  private readonly resolveShardUrl:
    ((host: string, port: number) => string) | null

  /**
   * Whether default shard handoff may switch hosts
   */
  private readonly allowCrossHostMove: boolean

  /**
   * Whether shard handoff may downgrade wss to ws
   */
  private readonly allowDowngrade: boolean

  /**
   * WebSocket constructor
   */
  private readonly socketFactory: BrowserSocketConstructor

  /**
   * Packet listeners keyed by packet constructor
   */
  private readonly packetListeners: Map<unknown, Set<PacketListener>>

  /**
   * Open lifecycle listeners
   */
  private readonly openListeners: Set<() => void>

  /**
   * Close lifecycle listeners
   */
  private readonly closeListeners: Set<CloseListener>

  /**
   * Error listeners
   */
  private readonly errorListeners: Set<(error: Error) => void>

  /**
   * Handshake completion listeners
   */
  private readonly handshakeListeners: Set<HandshakeListener>

  /**
   * In-flight RPC calls keyed by correlation id
   */
  private readonly pendingRpc: Map<number, PendingCall>

  /**
   * Current target WebSocket URL
   */
  private url: string

  /**
   * Active WebSocket instance, or null
   */
  private socket: BrowserSocket | null

  /**
   * Whether handshake has succeeded or none is configured
   */
  private greeted: boolean

  /**
   * Negotiated handshake version, or null
   */
  private agreedVersion: number | null

  /**
   * Negotiated handshake features
   */
  private agreedFeatures: ReadonlySet<string>

  /**
   * Pending shard handoff token to present after connecting, or null
   */
  private pendingMoveToken: string | null

  /**
   * Whether the client has been permanently closed
   */
  private closed: boolean

  /**
   * Consecutive reconnect attempts since the last ready connection
   */
  private attempts: number

  /**
   * Active reconnect backoff timer, or null
   */
  private reconnectTimer: ReturnType<typeof setTimeout> | null

  /**
   * Shared RPC timeout sweeper timer, or null
   */
  private rpcTimer: ReturnType<typeof setTimeout> | null

  /**
   * Monotonic deadline for which rpcTimer is armed
   */
  private rpcTimerAt: number

  /**
   * Last allocated RPC correlation id
   */
  private nextRpcId: number

  /**
   * Lazily created readiness deferred, or null
   */
  private readyDeferred: PromiseWithResolvers<undefined> | null

  /**
   * @param url initial WebSocket URL
   * @param options validated client options
   * @param reconnect resolved reconnect settings
   * @param handshake resolved handshake terms, or null
   * @param rpcTimeout default RPC timeout in ms
   * @param maxPendingRpc maximum pending RPC requests
   * @param socketFactory WebSocket constructor
   */
  private constructor(
    url: string,
    options: ProtocolClientOptions,
    reconnect: ReconnectConfig,
    handshake: HandshakeConfig | null,
    rpcTimeout: number,
    maxPendingRpc: number,
    socketFactory: BrowserSocketConstructor,
  ) {
    this.protocol = options.protocol
    this.subprotocols = options.protocols
    this.reconnect = reconnect
    this.handshake = handshake
    this.rpcTimeout = rpcTimeout
    this.maxPendingRpc = maxPendingRpc
    this.maxRpcBody = options.protocol.rpcOptions?.maxBody ?? null
    this.resolveShardUrl = options.resolveShardUrl ?? null
    this.allowCrossHostMove = options.allowCrossHostMove ?? false
    this.allowDowngrade = options.allowDowngrade ?? false
    this.socketFactory = socketFactory
    this.packetListeners = new Map<unknown, Set<PacketListener>>()
    this.openListeners = new Set<() => void>()
    this.closeListeners = new Set<CloseListener>()
    this.errorListeners = new Set<(error: Error) => void>()
    this.handshakeListeners = new Set<HandshakeListener>()
    this.pendingRpc = new Map<number, PendingCall>()
    this.url = url
    this.socket = null
    this.greeted = false
    this.agreedVersion = null
    this.agreedFeatures = new Set<string>()
    this.pendingMoveToken = null
    this.closed = false
    this.attempts = 0
    this.reconnectTimer = null
    this.rpcTimer = null
    this.rpcTimerAt = Number.POSITIVE_INFINITY
    this.nextRpcId = 0
    this.readyDeferred = null

    if (this.handshake !== null) this.protocol.enableHandshake()
    if (this.resolveShardUrl !== null) this.protocol.enableHandoff()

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
    const reconnect = ProtocolClient.resolveReconnect(options.reconnect)
    const handshakeInput =
      options.handshake ?? options.protocol.handshakeOptions ?? null
    const handshake =
      handshakeInput === null
        ? null
        : ProtocolClient.resolveHandshake(handshakeInput)
    const rpcTimeout =
      options.rpcTimeout ??
      options.protocol.rpcOptions?.timeout ??
      ProtocolClient.defaultRpcTimeout
    const maxPendingRpc =
      options.maxPendingRpc ??
      options.protocol.rpcOptions?.maxPending ??
      ProtocolClient.defaultMaxPendingRpc
    const maxRpcBody = options.protocol.rpcOptions?.maxBody ?? null
    const globalSocket = (
      globalThis as { readonly WebSocket?: BrowserSocketConstructor }
    ).WebSocket
    const socketFactory = options.webSocket ?? globalSocket

    const reason = ProtocolClient.refusal(
      url,
      reconnect,
      rpcTimeout,
      maxPendingRpc,
      maxRpcBody,
      socketFactory,
    )
    if (reason !== null || socketFactory === undefined) {
      throw new Error(reason ?? 'WebSocket is unavailable')
    }

    return new ProtocolClient(
      url,
      options,
      reconnect,
      handshake,
      Math.min(rpcTimeout, ProtocolClient.maxTimeout),
      maxPendingRpc,
      socketFactory,
    )
  }

  /**
   * Whether the socket is open and any configured handshake has succeeded
   */
  public get connected(): boolean {
    return (
      !this.closed &&
      this.socket !== null &&
      this.socket.readyState === ProtocolClient.openState &&
      this.greeted
    )
  }

  /**
   * Negotiated handshake version, or null
   */
  public get version(): number | null {
    return this.agreedVersion
  }

  /**
   * Negotiated handshake features
   */
  public get features(): ReadonlySet<string> {
    return this.agreedFeatures
  }

  /**
   * Whether a handshake feature was agreed with the server
   * @param feature feature name to check
   */
  public has(feature: string): boolean {
    return this.agreedFeatures.has(feature)
  }

  /**
   * Resolves once the connection is open and any handshake has completed
   */
  public get ready(): Promise<void> {
    if (this.connected) return Promise.resolve()
    if (this.closed) return Promise.reject(new Error('Client closed'))

    this.readyDeferred ??= Promise.withResolvers<undefined>()
    return this.readyDeferred.promise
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
    let set = this.packetListeners.get(type)
    if (set === undefined) {
      set = new Set<PacketListener>()
      this.packetListeners.set(type, set)
    }

    const wrapped = listener as PacketListener
    set.add(wrapped)

    return (): void => {
      set.delete(wrapped)
      if (set.size === 0) this.packetListeners.delete(type)
    }
  }

  /**
   * Subscribes to connection open events
   * @param listener callback invoked once ready
   */
  public onOpen(listener: () => void): () => void {
    this.openListeners.add(listener)

    return (): void => {
      this.openListeners.delete(listener)
    }
  }

  /**
   * Subscribes to socket close events
   * @param listener callback invoked with close code and reason
   */
  public onClose(listener: CloseListener): () => void {
    this.closeListeners.add(listener)

    return (): void => {
      this.closeListeners.delete(listener)
    }
  }

  /**
   * Subscribes to protocol and socket errors
   * @param listener callback invoked with each error
   */
  public onError(listener: (error: Error) => void): () => void {
    this.errorListeners.add(listener)

    return (): void => {
      this.errorListeners.delete(listener)
    }
  }

  /**
   * Subscribes to handshake completion events
   * @param listener callback invoked with agreed version and features
   */
  public onHandshake(listener: HandshakeListener): () => void {
    this.handshakeListeners.add(listener)

    return (): void => {
      this.handshakeListeners.delete(listener)
    }
  }

  /**
   * Encodes and sends a packet over the active connection
   * @param packet outbound packet instance
   */
  public send(packet: object): void {
    if (!this.connected || this.socket === null) {
      throw new Error('Client is not connected')
    }

    const encoded = this.protocol.encode(packet)
    this.socket.send(encoded)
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
    if (!this.connected || this.socket === null) {
      return Promise.reject(new Error('Client is not connected'))
    }

    const signal = options.signal ?? null
    if (signal?.aborted) {
      const reason: unknown = signal.reason
      return Promise.reject(
        reason instanceof Error ? reason : new Error('Request aborted'),
      )
    }

    const rawTimeout = options.timeout ?? this.rpcTimeout
    if (!Number.isFinite(rawTimeout) || rawTimeout <= 0) {
      return Promise.reject(new Error('Timeout is invalid'))
    }

    const timeout = Math.min(rawTimeout, ProtocolClient.maxTimeout)
    if (this.pendingRpc.size >= this.maxPendingRpc) {
      return Promise.reject(new Error('Too many pending requests'))
    }

    let body: Uint8Array
    let envelope: RpcRequest
    let encoded: string | Uint8Array
    let id: number
    try {
      this.protocol.enableRpc()
      body = this.encodeRpcInner(packet)
      if (
        (this.maxRpcBody !== null && body.length > this.maxRpcBody) ||
        body.length > 0xffffffff
      ) {
        return Promise.reject(new Error('Request is too large'))
      }

      id = this.allocateRpcId()
      envelope = RpcRequest.of({ id, body })
      encoded = this.protocol.encode(envelope)
    } catch (cause) {
      return Promise.reject(
        cause instanceof Error
          ? cause
          : new Error('Encoding failed', { cause }),
      )
    }

    const deferred = Promise.withResolvers<R>()
    const deadline = performance.now() + timeout
    let onAbort: (() => void) | null = null

    if (signal !== null) {
      onAbort = (): void => {
        const removed = this.pendingRpc.get(id)
        if (removed === undefined) return

        this.pendingRpc.delete(id)
        if (this.pendingRpc.size === 0) this.clearRpcTimer()

        const reason: unknown = signal.reason
        removed.reject(
          reason instanceof Error ? reason : new Error('Request aborted'),
        )
      }
      signal.addEventListener('abort', onAbort, {
        /**
         * Fires at most once
         */
        once: true,
      })
    }

    this.pendingRpc.set(id, {
      /**
       * Resolves caller with decoded reply packet
       */
      resolve: deferred.resolve as (value: unknown) => void,
      /**
       * Rejects caller on failure
       */
      reject: deferred.reject,
      /**
       * Monotonic expiration timestamp in ms
       */
      deadline,
      /**
       * Optional caller abort signal
       */
      signal,
      /**
       * Bound abort listener, or null
       */
      onAbort,
    })
    this.armRpcTimer(deadline)

    try {
      this.socket.send(encoded)
    } catch (cause) {
      const removed = this.pendingRpc.get(id)
      if (removed !== undefined) {
        this.pendingRpc.delete(id)
        ProtocolClient.detachAbort(removed)
        if (this.pendingRpc.size === 0) this.clearRpcTimer()
      }

      return Promise.reject(
        cause instanceof Error ? cause : new Error('Send failed', { cause }),
      )
    }

    return deferred.promise
  }

  /**
   * Permanently closes the client, cancels reconnects and rejects pending RPC calls
   * @param code optional WebSocket close status code
   * @param reason optional close reason text
   */
  public close(code?: number, reason?: string): void {
    if (this.closed) return

    this.closed = true
    this.clearReconnectTimer()
    this.abortPending('Client closed')
    this.rejectReady(new Error('Client closed'))

    const active = this.socket
    this.socket = null
    this.greeted = false
    this.agreedVersion = null
    this.agreedFeatures = new Set<string>()
    this.pendingMoveToken = null

    if (active !== null) {
      this.detachSocket(active)
      if (reason !== undefined && code !== undefined) active.close(code, reason)
      else if (code !== undefined) active.close(code)
      else active.close()
    }
  }

  /**
   * Opens a fresh WebSocket to the current URL and wires its handlers
   * @param initial whether this is the initial connect call
   */
  private openSocket(initial = false): void {
    if (this.closed) return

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
      this.socket = null
      this.greeted = false
      this.emitError(error)
      if (!this.isClosed() && !this.scheduleReconnect()) {
        this.rejectReady(error)
      }

      return
    }

    socket.binaryType = 'arraybuffer'

    this.socket = socket
    this.greeted = false
    this.agreedVersion = null
    this.agreedFeatures = new Set<string>()

    socket.onopen = (): void => {
      if (this.socket !== socket || this.closed) return

      this.handleOpen(socket)
    }

    socket.onmessage = (event: BrowserMessageEvent): void => {
      if (this.socket !== socket || this.closed) return

      this.handleMessage(socket, event.data)
    }

    socket.onerror = (): void => {
      if (this.socket !== socket || this.closed) return

      this.emitError(new Error('WebSocket error'))
    }

    socket.onclose = (event: BrowserCloseEvent): void => {
      if (this.socket !== socket) return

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
        const hello = Hello.of({
          newest: this.handshake.newest,
          oldest: this.handshake.oldest,
          features: [...this.handshake.features],
        })
        socket.send(this.protocol.encode(hello))
      } catch (cause) {
        const error =
          cause instanceof Error
            ? cause
            : new Error('Handshake failed', { cause })
        this.emitError(error)
        this.rejectReady(error)
        socket.close(1002, 'Handshake failed')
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
    if (this.pendingMoveToken !== null) {
      const token = this.pendingMoveToken
      this.pendingMoveToken = null
      try {
        socket.send(this.protocol.encode(Arrive.of({ token })))
      } catch (cause) {
        const error =
          cause instanceof Error
            ? cause
            : new Error('Arrival failed', { cause })
        this.emitError(error)
        this.rejectReady(error)
        socket.close(1002, 'Arrival failed')
        return false
      }
    }

    this.greeted = true
    this.attempts = 0
    this.resolveReady()

    for (const listener of [...this.openListeners]) {
      if (this.closed || this.socket !== socket) return false
      listener()
    }

    return !this.closed && this.socket === socket
  }

  /**
   * Decodes and routes an inbound WebSocket message
   * @param socket active socket instance
   * @param raw raw message payload
   */
  private handleMessage(socket: BrowserSocket, raw: unknown): void {
    const payload = ProtocolClient.normalisePayload(raw)
    if (payload === null) {
      this.failMessage(
        socket,
        new DecoderError('Message payload is unsupported'),
      )
      return
    }

    if (!this.protocol.binary && typeof payload !== 'string') {
      this.failMessage(socket, new DecoderError('Message is not text'))
      return
    }

    let packet: object
    try {
      packet = this.protocol.decode(payload)
    } catch (cause) {
      this.failMessage(
        socket,
        cause instanceof Error
          ? cause
          : new DecoderError('Decoding failed', { cause }),
      )
      return
    }

    if (!this.greeted) {
      this.handleHandshakePacket(socket, packet)
      return
    }

    if (packet instanceof RpcReply) {
      this.settleRpc(packet)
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
      this.emitError(error)
      socket.close(1002, 'Handshake is repeated')
      return
    }

    this.emitPacket(packet)
  }

  /**
   * Reports a message decode failure and aborts an unfinished handshake
   * @param socket active socket instance
   * @param error decoding error to report
   */
  private failMessage(socket: BrowserSocket, error: Error): void {
    this.emitError(error)
    if (!this.greeted && !this.closed && this.socket === socket) {
      this.rejectReady(error)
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
      if (!terms.versions.has(packet.version)) {
        const error = new Error('Version is unexpected')
        this.closed = true
        this.emitError(error)
        this.rejectReady(error)
        this.detachSocket(socket)
        this.socket = null
        socket.close(1002, 'Version is unexpected')
        return
      }

      for (const feature of packet.features) {
        if (!terms.featureSet.has(feature)) {
          const error = new Error('Feature is unexpected')
          this.closed = true
          this.emitError(error)
          this.rejectReady(error)
          this.detachSocket(socket)
          this.socket = null
          socket.close(1002, 'Feature is unexpected')
          return
        }
      }

      this.agreedVersion = packet.version
      this.agreedFeatures = new Set<string>(packet.features)
      if (!this.markReady(socket)) return

      for (const listener of [...this.handshakeListeners]) {
        if (this.closed || this.socket !== socket) return
        listener(packet.version, packet.features)
      }

      return
    }

    if (packet instanceof Refused) {
      this.emitPacket(packet)
      if (this.closed || this.socket !== socket) return

      const error = new Error(
        packet.reason.length > 0 ? packet.reason : 'Version is refused',
        { cause: packet },
      )
      this.closed = true
      this.clearReconnectTimer()
      this.detachSocket(socket)
      this.socket = null
      this.emitError(error)
      this.rejectReady(error)
      socket.close(1000, 'Version refused')
      return
    }

    const error = new Error('Welcome is missing')
    this.emitError(error)
    this.rejectReady(error)
    socket.close(1002, 'Welcome is missing')
  }

  /**
   * Redirects the client to another shard upon receiving a Move packet
   * @param socket current shard socket
   * @param move shard target and token
   */
  private handleMove(socket: BrowserSocket, move: Move): void {
    let nextUrl: string
    try {
      if (!Number.isInteger(move.port) || move.port < 1 || move.port > 65535) {
        throw new Error('Shard port is invalid')
      }

      const rawUrl =
        this.resolveShardUrl !== null
          ? this.resolveShardUrl(move.host, move.port)
          : ProtocolClient.defaultShardUrl(
              this.url,
              move.host,
              move.port,
              this.allowCrossHostMove,
            )
      nextUrl = ProtocolClient.validateShardUrl(
        this.url,
        rawUrl,
        this.allowDowngrade,
      )
    } catch (cause) {
      this.emitError(
        cause instanceof Error
          ? cause
          : new Error('Shard URL is invalid', { cause }),
      )
      return
    }

    this.abortPending('Connection moved')
    this.clearReconnectTimer()
    this.detachSocket(socket)
    this.socket = null
    this.greeted = false
    this.agreedVersion = null
    this.agreedFeatures = new Set<string>()
    socket.close(1000, 'Moved')

    this.emitPacket(move)
    if (this.isClosed() || this.hasSocket()) return

    this.pendingMoveToken = move.token
    this.url = nextUrl
    this.openSocket()
  }

  /**
   * Whether the client has been closed by a re-entrant listener
   */
  private isClosed(): boolean {
    return this.closed
  }

  /**
   * Whether a replacement socket is currently attached
   */
  private hasSocket(): boolean {
    return this.socket !== null
  }

  /**
   * Cleans up after a socket closes and schedules reconnection if enabled
   * @param code WebSocket close status code
   * @param reason close reason text
   */
  private handleClose(code: number, reason: string): void {
    this.socket = null
    this.greeted = false
    this.agreedVersion = null
    this.agreedFeatures = new Set<string>()
    this.abortPending('Connection closed')

    for (const listener of [...this.closeListeners]) listener(code, reason)

    if (this.closed) return
    if (this.scheduleReconnect()) return

    this.rejectReady(new Error('Connection closed'))
  }

  /**
   * Schedules the next reconnect attempt with capped exponential backoff
   */
  private scheduleReconnect(): boolean {
    if (
      !this.reconnect.enabled ||
      (this.reconnect.maxAttempts !== 0 &&
        this.attempts >= this.reconnect.maxAttempts)
    ) {
      return false
    }

    const rawDelay =
      this.reconnect.initialDelay === 0
        ? 0
        : Math.min(
            this.reconnect.maxDelay,
            this.reconnect.initialDelay * 2 ** this.attempts,
          )
    const delay = Math.min(rawDelay, ProtocolClient.maxTimeout)
    this.attempts += 1
    this.reconnectTimer = setTimeout((): void => {
      this.reconnectTimer = null
      this.openSocket()
    }, delay)
    return true
  }

  /**
   * Resolves or rejects a pending RPC call from an incoming reply envelope
   * @param reply correlation reply envelope
   */
  private settleRpc(reply: RpcReply): void {
    const entry = this.pendingRpc.get(reply.id)
    if (entry === undefined) return

    this.pendingRpc.delete(reply.id)
    ProtocolClient.detachAbort(entry)
    if (this.pendingRpc.size === 0) this.clearRpcTimer()

    if (!reply.ok) {
      entry.reject(
        new Error(reply.error.length > 0 ? reply.error : 'Request failed'),
      )
      return
    }

    let decoded: object
    try {
      decoded =
        this.protocol.decodeInner !== undefined
          ? this.protocol.decodeInner(reply.body)
          : this.protocol.decode(reply.body)
    } catch (cause) {
      entry.reject(
        cause instanceof DecoderError
          ? cause
          : new DecoderError('Decoding failed', { cause }),
      )
      return
    }

    if (
      decoded instanceof RpcRequest ||
      decoded instanceof RpcReply ||
      decoded instanceof Hello ||
      decoded instanceof Welcome ||
      decoded instanceof Refused ||
      decoded instanceof Move ||
      decoded instanceof Arrive
    ) {
      entry.reject(new Error('Reply is invalid'))
      return
    }

    entry.resolve(decoded)
  }

  /**
   * Encodes an inner RPC request packet into bytes
   * @param packet outbound request packet
   */
  private encodeRpcInner(packet: object): Uint8Array {
    if (this.protocol.encodeInner !== undefined) {
      return this.protocol.encodeInner(packet)
    }

    const encoded = this.protocol.encode(packet)
    if (encoded instanceof Uint8Array) return encoded

    return ProtocolClient.textEncoder.encode(encoded)
  }

  /**
   * Picks the next unused non-zero uint32 RPC id
   */
  private allocateRpcId(): number {
    let id = (this.nextRpcId + 1) >>> 0
    if (id === 0) id = 1
    while (this.pendingRpc.has(id)) {
      id = (id + 1) >>> 0
      if (id === 0) id = 1
    }

    this.nextRpcId = id
    return id
  }

  /**
   * Arms the shared RPC timeout sweeper if a deadline is earlier than scheduled
   * @param deadline monotonic expiration timestamp in ms
   */
  private armRpcTimer(deadline: number): void {
    if (this.rpcTimer !== null && deadline >= this.rpcTimerAt) return

    this.clearRpcTimer()
    this.rpcTimerAt = deadline
    const wait = Math.min(
      Math.max(1, Math.ceil(deadline - performance.now())),
      ProtocolClient.maxTimeout,
    )
    this.rpcTimer = setTimeout((): void => {
      this.sweepRpc()
    }, wait)
  }

  /**
   * Rejects expired RPC calls and re-arms the sweeper for the earliest remaining call
   */
  private sweepRpc(): void {
    this.rpcTimer = null
    this.rpcTimerAt = Number.POSITIVE_INFINITY

    const now = performance.now()
    const expired: PendingCall[] = []
    let earliest = Number.POSITIVE_INFINITY

    for (const [id, entry] of this.pendingRpc) {
      if (entry.deadline <= now) {
        this.pendingRpc.delete(id)
        expired.push(entry)
      } else if (entry.deadline < earliest) {
        earliest = entry.deadline
      }
    }

    if (earliest < Number.POSITIVE_INFINITY) this.armRpcTimer(earliest)

    for (const entry of expired) {
      ProtocolClient.detachAbort(entry)
      entry.reject(new Error('Request timed out'))
    }
  }

  /**
   * Cancels the active RPC sweeper timer
   */
  private clearRpcTimer(): void {
    if (this.rpcTimer !== null) {
      clearTimeout(this.rpcTimer)
      this.rpcTimer = null
    }

    this.rpcTimerAt = Number.POSITIVE_INFINITY
  }

  /**
   * Cancels the active reconnect timer
   */
  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  /**
   * Rejects every pending RPC call with one error message
   * @param reason failure message
   */
  private abortPending(reason: string): void {
    if (this.pendingRpc.size === 0) return

    this.clearRpcTimer()
    const entries = [...this.pendingRpc.values()]
    this.pendingRpc.clear()

    const error = new Error(reason)
    for (const entry of entries) {
      ProtocolClient.detachAbort(entry)
      entry.reject(error)
    }
  }

  /**
   * Dispatches a decoded packet to registered class listeners
   * @param packet decoded inbound packet
   */
  private emitPacket(packet: object): void {
    const listeners = this.packetListeners.get(packet.constructor)
    if (listeners === undefined) return

    for (const listener of [...listeners]) listener(packet)
  }

  /**
   * Notifies registered error listeners
   * @param error failure to report
   */
  private emitError(error: Error): void {
    for (const listener of [...this.errorListeners]) listener(error)
  }

  /**
   * Resolves the pending readiness promise, if one exists
   */
  private resolveReady(): void {
    const deferred = this.readyDeferred
    if (deferred === null) return

    this.readyDeferred = null
    deferred.resolve(undefined)
  }

  /**
   * Rejects the pending readiness promise, if one exists
   * @param error failure reason
   */
  private rejectReady(error: Error): void {
    const deferred = this.readyDeferred
    if (deferred === null) return

    this.readyDeferred = null
    deferred.reject(error)
  }

  /**
   * Detaches all event callbacks from a socket before discarding it
   * @param socket socket to clear
   */
  private detachSocket(socket: BrowserSocket): void {
    socket.onopen = null
    socket.onmessage = null
    socket.onerror = null
    socket.onclose = null
  }

  /**
   * Removes an abort listener from a settled RPC call
   * @param entry pending call entry
   */
  private static detachAbort(entry: PendingCall): void {
    if (entry.signal !== null && entry.onAbort !== null) {
      entry.signal.removeEventListener('abort', entry.onAbort)
    }
  }

  /**
   * Converts WebSocket message data into string or Uint8Array, or null
   * @param raw event data from WebSocket
   */
  private static normalisePayload(raw: unknown): string | Uint8Array | null {
    if (typeof raw === 'string') return raw
    if (raw instanceof Uint8Array) return raw
    if (raw instanceof ArrayBuffer) return new Uint8Array(raw)
    if (ArrayBuffer.isView(raw)) {
      return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
    }

    return null
  }

  /**
   * Builds a shard WebSocket URL while preserving the active scheme and path
   * @param currentUrl current WebSocket URL
   * @param host host from Move, or empty to reuse current host
   * @param port port from Move
   * @param allowCrossHostMove whether switching to another host is permitted
   */
  private static defaultShardUrl(
    currentUrl: string,
    host: string,
    port: number,
    allowCrossHostMove: boolean,
  ): string {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Shard port is invalid')
    }

    const current = new URL(currentUrl)
    const next = new URL(currentUrl)
    const defaultPort = current.protocol === 'wss:' ? 443 : 80
    const expectedPort = port === defaultPort ? '' : String(port)

    if (host.length > 0) {
      if (ProtocolClient.forbiddenHost.test(host)) {
        throw new Error('Shard host is invalid')
      }

      const candidate =
        host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
      let probe: URL
      try {
        probe = new URL(`${current.protocol}//${candidate}:${String(port)}`)
      } catch (cause) {
        throw new Error('Shard host is invalid', { cause })
      }

      if (
        probe.username.length > 0 ||
        probe.password.length > 0 ||
        probe.pathname !== '/' ||
        probe.search.length > 0 ||
        probe.hash.length > 0 ||
        probe.hostname.length === 0 ||
        probe.port !== expectedPort
      ) {
        throw new Error('Shard host is invalid')
      }

      if (!allowCrossHostMove && probe.hostname !== current.hostname) {
        throw new Error('Shard host is refused')
      }

      next.hostname = probe.hostname
      if (next.hostname !== probe.hostname) {
        throw new Error('Shard host is invalid')
      }
    }

    next.port = String(port)
    return next.toString()
  }

  /**
   * Checks a resolved shard URL scheme and TLS downgrade rules
   * @param currentUrl active WebSocket URL
   * @param nextUrl resolved target URL
   * @param allowDowngrade whether wss to ws downgrade is permitted
   */
  private static validateShardUrl(
    currentUrl: string,
    nextUrl: string,
    allowDowngrade: boolean,
  ): string {
    let parsed: URL
    try {
      parsed = new URL(nextUrl)
    } catch (cause) {
      throw new Error('Shard URL is invalid', { cause })
    }

    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      throw new Error('Shard URL is invalid')
    }

    const current = new URL(currentUrl)
    if (
      !allowDowngrade &&
      current.protocol === 'wss:' &&
      parsed.protocol === 'ws:'
    ) {
      throw new Error('Shard URL downgrade is refused')
    }

    return parsed.toString()
  }

  /**
   * Normalises boolean or partial reconnect options
   * @param options caller reconnect setting
   */
  private static resolveReconnect(
    options: BrowserReconnectOptions | boolean | undefined,
  ): ReconnectConfig {
    if (options === false) {
      return {
        enabled: false,
        initialDelay: 250,
        maxDelay: 10_000,
        maxAttempts: 0,
      }
    }

    if (options === true || options === undefined) {
      return {
        enabled: true,
        initialDelay: 250,
        maxDelay: 10_000,
        maxAttempts: 0,
      }
    }

    return {
      enabled: options.enabled ?? true,
      initialDelay: options.initialDelay ?? 250,
      maxDelay: options.maxDelay ?? 10_000,
      maxAttempts: options.maxAttempts ?? 0,
    }
  }

  /**
   * Normalises handshake options
   * @param options caller handshake configuration
   */
  private static resolveHandshake(
    options: BrowserHandshakeOptions,
  ): HandshakeConfig {
    const versions = options.versions
    if (versions.length === 0) throw new Error('Version is invalid')

    let oldest = Number.POSITIVE_INFINITY
    let newest = Number.NEGATIVE_INFINITY
    const allowed = new Set<number>()
    for (const version of versions) {
      if (!Number.isInteger(version) || version < 0 || version > 0xffff) {
        throw new Error('Version is invalid')
      }

      if (version < oldest) oldest = version
      if (version > newest) newest = version
      allowed.add(version)
    }

    if (allowed.size !== newest - oldest + 1) {
      throw new Error('Versions must be contiguous')
    }

    const features = options.features ?? []
    if (features.length > ProtocolClient.maxFeatures) {
      throw new Error('Too many features')
    }

    const featureSet = new Set<string>(features)
    if (featureSet.size !== features.length) {
      throw new Error('Feature is repeated')
    }

    for (const feature of features) {
      if (!ProtocolClient.featurePattern.test(feature)) {
        throw new Error('Feature is invalid')
      }
    }

    return {
      oldest,
      newest,
      versions: allowed,
      features: [...features],
      featureSet,
    }
  }

  /**
   * Why client options cannot be used, or null
   * @param url target WebSocket URL
   * @param reconnect resolved reconnect settings
   * @param rpcTimeout default RPC timeout in ms
   * @param maxPendingRpc maximum concurrent RPC requests
   * @param maxRpcBody maximum RPC body size in bytes, or null
   * @param socketFactory WebSocket constructor
   */
  private static refusal(
    url: string,
    reconnect: ReconnectConfig,
    rpcTimeout: number,
    maxPendingRpc: number,
    maxRpcBody: number | null,
    socketFactory: BrowserSocketConstructor | undefined,
  ): string | null {
    if (url.length === 0) return 'URL is invalid'

    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return 'URL is invalid'
    }

    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      return 'URL is invalid'
    }

    if (socketFactory === undefined) return 'WebSocket is unavailable'

    if (
      !Number.isFinite(reconnect.initialDelay) ||
      reconnect.initialDelay < 0
    ) {
      return 'Reconnect delay is invalid'
    }

    if (
      !Number.isFinite(reconnect.maxDelay) ||
      reconnect.maxDelay < reconnect.initialDelay
    ) {
      return 'Reconnect max delay is invalid'
    }

    if (!Number.isInteger(reconnect.maxAttempts) || reconnect.maxAttempts < 0) {
      return 'Reconnect attempts is invalid'
    }

    if (!Number.isFinite(rpcTimeout) || rpcTimeout <= 0) {
      return 'RPC timeout is invalid'
    }

    if (!Number.isInteger(maxPendingRpc) || maxPendingRpc < 1) {
      return 'RPC max pending is invalid'
    }

    if (
      maxRpcBody !== null &&
      (!Number.isSafeInteger(maxRpcBody) || maxRpcBody < 1)
    ) {
      return 'RPC body limit is invalid'
    }

    return null
  }
}
