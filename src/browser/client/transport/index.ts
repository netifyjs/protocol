import { HandshakeTerms } from '../../../client/handshake/index.ts'
import type { ClientLink, LinkEvents } from '../../../client/link/index.ts'
import type { ClientOptions } from '../../../client/options/index.ts'
import type { ClientRpcTerms } from '../../../client/terms/index.ts'
import type { ClientTransport } from '../../../client/transport/index.ts'
import { resumeFeature } from '../../../session/resume/feature/index.ts'
import { returnFeature } from '../../../session/resume/return/index.ts'
import type { ResumeLimits } from '../../../session/resume/limits/index.ts'
import { syncFeature } from '../../../sync/feature/index.ts'
import type { EntityKinds } from '../../../sync/kinds/index.ts'
import type { BrowserHandshakeOptions } from '../../terms/handshake/index.ts'
import type { BrowserWire } from '../../terms/wire/index.ts'
import type { BrowserSocketConstructor } from '../constructor/index.ts'
import { SocketLink } from '../link/index.ts'

/**
 * Settings for a client on a browser protocol
 */
export type BrowserClientOptions = {
  /**
   * Browser wire protocol encoding and decoding frames
   */
  readonly protocol: BrowserWire

  /**
   * WebSocket subprotocols to offer
   */
  readonly protocols?: string | string[]

  /**
   * Versions and features to offer on connect
   */
  readonly handshake?: BrowserHandshakeOptions

  /**
   * WebSocket constructor, the global one by default
   */
  readonly webSocket?: BrowserSocketConstructor
} & ClientOptions

/**
 * Reaches servers through a standard WebSocket
 * @class
 */
export class SocketTransport implements ClientTransport {
  /**
   * Encodes bodies for protocols without their own way
   */
  private static readonly encoder: TextEncoder =
    /* @__PURE__ */ new TextEncoder()

  /**
   * URL schemes it can reach
   */
  public readonly schemes: readonly string[]

  /**
   * The ones that encrypt
   */
  public readonly secure: ReadonlySet<string>

  /**
   * Versions to offer on connect, or null
   */
  public readonly handshake: HandshakeTerms | null

  /**
   * Whether the protocol lets moves lead to another host
   */
  public readonly crossesHosts: boolean

  /**
   * Turns packets into messages
   */
  private readonly protocol: BrowserWire

  /**
   * WebSocket subprotocols to offer
   */
  private readonly subprotocols: string | string[] | undefined

  /**
   * Creates the sockets
   */
  private readonly socketFactory: BrowserSocketConstructor

  /**
   * @param options settings from the caller
   */
  public constructor(options: BrowserClientOptions) {
    const terms = options.handshake ?? options.protocol.handshakeOptions ?? null
    const globals = globalThis as {
      readonly WebSocket?: BrowserSocketConstructor
    }

    const socketFactory = options.webSocket ?? globals.WebSocket
    if (socketFactory === undefined) throw new Error('WebSocket is unavailable')

    this.schemes = ['ws:', 'wss:']
    this.secure = new Set<string>(['wss:'])
    this.handshake =
      terms === null
        ? null
        : HandshakeTerms.resolve(SocketTransport.offer(terms, options.protocol))
    this.crossesHosts = false
    this.protocol = options.protocol
    this.subprotocols = options.protocols
    this.socketFactory = socketFactory

    if (this.handshake !== null) this.protocol.enableHandshake()
  }

  /**
   * How much to keep for a dropped connection, or null
   */
  public get resume(): ResumeLimits | null {
    return this.protocol.resumeLimits ?? null
  }

  /**
   * Entity classes both ends know, or null
   */
  public get entities(): EntityKinds | null {
    return this.protocol.entityKinds ?? null
  }

  /**
   * RPC limits from the protocol, or null
   */
  public get rpc(): ClientRpcTerms | null {
    return this.protocol.rpcOptions ?? null
  }

  /**
   * Starts a connection
   * @param url server address
   * @param events where the link reports
   */
  public open(url: string, events: LinkEvents): ClientLink {
    const socket =
      this.subprotocols === undefined
        ? new this.socketFactory(url)
        : new this.socketFactory(url, this.subprotocols)

    return new SocketLink(this.protocol, socket, events)
  }

  /**
   * Encodes the packet inside a request
   * @param packet outbound request
   */
  public encodeBody(packet: object): Uint8Array {
    const inner = this.protocol.encodeInner?.(packet)
    if (inner !== undefined) return inner

    const encoded = this.protocol.encode(packet)
    if (encoded instanceof Uint8Array) return encoded

    return SocketTransport.encoder.encode(encoded)
  }

  /**
   * Decodes the packet inside a reply
   * @param bytes reply body
   */
  public decodeBody(bytes: Uint8Array): object {
    return this.protocol.decodeInner?.(bytes) ?? this.protocol.decode(bytes)
  }

  /**
   * Makes sure requests can be sent
   */
  public enableRpc(): void {
    this.protocol.enableRpc()
  }

  /**
   * Makes sure moves between shards can be followed
   */
  public enableHandoff(): void {
    this.protocol.enableHandoff()
  }

  /**
   * Adds the resume feature to the handshake of a resumable protocol
   * @param terms versions and features from the caller
   * @param protocol wire protocol
   */
  private static offer(
    terms: BrowserHandshakeOptions,
    protocol: BrowserWire,
  ): BrowserHandshakeOptions {
    const features = [...(terms.features ?? [])]
    if ((protocol.resumeLimits ?? null) !== null) {
      features.push(resumeFeature, returnFeature)
    }

    if ((protocol.entityKinds ?? null) !== null) features.push(syncFeature)

    return { ...terms, features }
  }
}
