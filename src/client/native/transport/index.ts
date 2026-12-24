import { ByteBuf, DecoderError, EncoderError } from '@netifyjs/netify'

import type { Protocol } from '../../../protocol/index.ts'
import type { ResumeLimits } from '../../../session/resume/limits/index.ts'
import type { EntityKinds } from '../../../sync/kinds/index.ts'
import { HandshakeTerms } from '../../handshake/index.ts'
import type { ClientLink, LinkEvents } from '../../link/index.ts'
import type { ClientRpcTerms } from '../../terms/index.ts'
import type { ClientTransport } from '../../transport/index.ts'
import type { NativeClientOptions } from '../options/index.ts'
import { ReliableLink } from '../reliable/index.ts'
import { StreamLink } from '../stream/index.ts'

/**
 * Reaches servers over TCP, TLS, WebSocket and reliable UDP
 * @class
 */
export class NativeTransport implements ClientTransport {
  /**
   * Milliseconds a connection may take to open by default
   */
  private static readonly defaultTimeout: number = 10_000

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
   * RPC limits from the protocol, or null
   */
  public readonly rpc: ClientRpcTerms | null

  /**
   * How much to keep for a dropped connection, or null
   */
  public readonly resume: ResumeLimits | null

  /**
   * Entity classes both ends know, or null
   */
  public readonly entities: EntityKinds | null

  /**
   * Whether the protocol lets moves lead to another host
   */
  public readonly crossesHosts: boolean

  /**
   * Turns packets into bytes
   */
  private readonly protocol: Protocol

  /**
   * Settings from the caller
   */
  private readonly options: NativeClientOptions

  /**
   * Milliseconds a connection may take to open
   */
  private readonly timeout: number

  /**
   * @param options settings from the caller
   */
  public constructor(options: NativeClientOptions) {
    const { protocol } = options
    const terms = protocol.handshake

    this.schemes = ['tcp:', 'tls:', 'ws:', 'wss:', 'udp:']
    this.secure = new Set<string>(
      NativeTransport.securesUdp(options)
        ? ['tls:', 'wss:', 'udp:']
        : ['tls:', 'wss:'],
    )
    this.handshake =
      terms === null
        ? null
        : HandshakeTerms.between(terms.oldest, terms.newest, [
            ...terms.features,
          ])
    this.rpc = protocol.calls
    this.resume = protocol.resume?.limits ?? null
    this.entities = protocol.entities
    this.crossesHosts = protocol.handoff?.allowCrossHostMove ?? false
    this.protocol = protocol
    this.options = options
    this.timeout = options.connectTimeout ?? NativeTransport.defaultTimeout

    const reason = this.refusal()
    if (reason !== null) throw new Error(reason)
  }

  /**
   * Starts a connection
   * @param url server address
   * @param events where the link reports
   */
  public open(url: string, events: LinkEvents): ClientLink {
    const target = new URL(url)
    const framed = target.protocol === 'ws:' || target.protocol === 'wss:'
    if (target.port === '' && !framed) throw new Error('URL needs a port')

    return target.protocol === 'udp:'
      ? new ReliableLink(target, this.options, events, this.timeout)
      : new StreamLink(target, this.options, events, this.timeout)
  }

  /**
   * Encodes the packet inside a request
   * @param packet outbound request
   */
  public encodeBody(packet: object): Uint8Array {
    const bytes = this.protocol.encodeInner(packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    return bytes
  }

  /**
   * Decodes the packet inside a reply
   * @param bytes reply body
   */
  public decodeBody(bytes: Uint8Array): object {
    const input = ByteBuf.wrap(bytes)
    const packet = this.protocol.decodeInner(input)
    if (packet === null || input.readableBytes > 0) {
      throw new DecoderError('Reply is invalid')
    }

    return packet
  }

  /**
   * Makes sure requests can be sent
   */
  public enableRpc(): void {
    if (this.protocol.calls === null) this.protocol.rpc()
  }

  /**
   * Makes sure moves between shards can be followed
   */
  public enableHandoff(): void {
    if (this.protocol.handoff === null) this.protocol.sharded()
  }

  /**
   * Whether datagrams are encrypted
   * @param options settings from the caller
   */
  private static securesUdp(options: NativeClientOptions): boolean {
    return (options.reliable?.encryption ?? false) !== false
  }

  /**
   * Why a client can't run on this, or null
   */
  private refusal(): string | null {
    if (this.protocol.role !== 'client') return 'Protocol is not for clients'
    if (!Number.isFinite(this.timeout) || this.timeout <= 0) {
      return 'Connect timeout is invalid'
    }

    return null
  }
}
