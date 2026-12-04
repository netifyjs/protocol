import { AttributeKey, type Channel } from '@netifyjs/netify'

import type { BinaryProtocol } from '../../binary/protocol/index.ts'
import type { OperationResponse } from '../../binary/response/index.ts'
import { ExchangeCode } from '../../crypto/code/index.ts'
import type { EncryptionData } from '../../crypto/data/index.ts'
import { ConnectionEncryption } from '../../crypto/connection/index.ts'
import { KeyExchange } from '../../crypto/exchange/index.ts'
import {
  EncryptionMethod,
  type EncryptionMethodId,
} from '../../crypto/method/index.ts'
import type { PayloadCipher } from '../../crypto/payload/index.ts'
import {
  ConnectionProtocol,
  type ConnectionProtocolId,
} from '../../crypto/protocol/index.ts'
import { EnetPeer } from '../../enet/peer/index.ts'
import { Subprotocol } from '../../websocket/subprotocol/index.ts'
import { Dialect } from '../dialect/index.ts'
import type { InitRequest } from '../init/request/index.ts'
import { InternalOperations } from '../internal/index.ts'
import { WireMessage } from '../wire/index.ts'

/**
 * What the message layer knows about one connection
 * @class
 */
export class PhotonPeer {
  /**
   * Where each connection keeps its peer
   */
  public static readonly key: AttributeKey<PhotonPeer> =
    new AttributeKey<PhotonPeer>('netify:protocol:photon:message:peer')

  /**
   * The connection
   */
  public readonly channel: Channel

  /**
   * Transport the connection arrived on
   */
  public readonly transport: ConnectionProtocolId

  /**
   * How the client introduced itself, or null
   */
  private introduction: InitRequest | null

  /**
   * Serialiser of a binary connection, or null
   */
  private speaks: BinaryProtocol | null

  /**
   * Cipher for flagged messages, or null
   */
  private payload: PayloadCipher | null

  /**
   * A key exchange this end started, or null
   */
  private pending: KeyExchange | null

  /**
   * Hash and padding of the exchange this end started
   */
  private method: EncryptionMethodId

  /**
   * Whether another shard holds an encrypted transport for it
   */
  private vouched: boolean

  /**
   * Whether requests go to another shard unread
   */
  private passing: boolean

  /**
   * @param channel the connection
   * @param transport transport the connection arrived on
   */
  private constructor(channel: Channel, transport: ConnectionProtocolId) {
    this.channel = channel
    this.transport = transport
    this.introduction = null
    this.speaks = null
    this.payload = null
    this.pending = null
    this.method = EncryptionMethod.SHA256_PKCS7
    this.vouched = false
    this.passing = false
  }

  /**
   * Starts keeping track of a connection
   * @param channel the connection
   * @param transport transport the connection arrived on
   */
  public static open(
    channel: Channel,
    transport: ConnectionProtocolId,
  ): PhotonPeer {
    const peer = new PhotonPeer(channel, transport)
    channel.attributes.set<PhotonPeer>(PhotonPeer.key, peer)

    return peer
  }

  /**
   * The peer of a connection, or null
   * @param channel the connection
   */
  public static of(channel: Channel): PhotonPeer | null {
    return channel.attributes.get<PhotonPeer>(PhotonPeer.key)
  }

  /**
   * How the client introduced itself, or null
   */
  public get init(): InitRequest | null {
    return this.introduction
  }

  /**
   * Serialiser of a binary connection, or null
   */
  public get serialiser(): BinaryProtocol | null {
    return this.speaks
  }

  /**
   * Cipher for flagged messages, or null
   */
  public get cipher(): PayloadCipher | null {
    return this.payload
  }

  /**
   * Whether the connection carries JSON text
   */
  public get json(): boolean {
    return this.introduction?.protocol === Subprotocol.JSON
  }

  /**
   * Whether the transport itself is encrypted
   */
  public get secure(): boolean {
    return (
      this.vouched ||
      this.transport === ConnectionProtocol.WEB_SOCKET_SECURE ||
      EnetPeer.of(this.channel)?.encrypted === true
    )
  }

  /**
   * Takes another shard's word for an encrypted transport
   */
  public vouch(): void {
    this.vouched = true
  }

  /**
   * Whether requests go to another shard unread
   */
  public get forwards(): boolean {
    return this.passing
  }

  /**
   * Leaves the reading of requests to another shard
   */
  public forward(): void {
    this.passing = true
  }

  /**
   * Whether a message sent encrypted stays private
   */
  public get confidential(): boolean {
    return this.payload !== null || this.secure
  }

  /**
   * Keeps an init request and picks the serialiser it names
   * @param init how the client introduced itself
   */
  public initialise(init: InitRequest): void {
    if (this.introduction !== null) throw new Error('Init has already arrived')

    this.introduction = init
    this.speaks = Dialect.of(init.protocol)
  }

  /**
   * Starts encrypting flagged messages
   * @param cipher cipher both ends share
   */
  public encipher(cipher: PayloadCipher): void {
    this.payload = cipher
  }

  /**
   * What a token's encryption data sets up on this connection
   * @param data mode and secrets from the token, or null
   */
  public encryption(data: EncryptionData | null): ConnectionEncryption {
    const lanes = (EnetPeer.of(this.channel)?.channels ?? 0) + 1

    return ConnectionEncryption.of(data, this.transport, lanes)
  }

  /**
   * Switches on what a token's encryption data asks for
   * @param encryption outcome of reading the token
   */
  public encrypt(encryption: ConnectionEncryption): void {
    if (encryption.refusal !== null) throw new Error('Encryption is refused')
    if (encryption.cipher !== null) this.payload = encryption.cipher
    if (encryption.seal === null) return

    const datagrams = EnetPeer.of(this.channel)
    if (datagrams === null) throw new Error('Connection is not UDP')

    datagrams.encrypt({
      /**
       * Encrypts and opens the datagrams
       */
      seal: encryption.seal,
      /**
       * Where each channel's sequence numbers start
       */
      offsets: encryption.offsets?.values ?? [0],
      /**
       * Whether the offsets replace the counters
       */
      absolute: encryption.offsets?.additive === false,
    })
  }

  /**
   * Starts a key exchange and gives the request to send
   * @param method hash and padding to ask for
   */
  public negotiate(
    method: EncryptionMethodId = EncryptionMethod.SHA256_PKCS7,
  ): WireMessage {
    const exchange = KeyExchange.generate()

    this.pending = exchange
    this.method = method

    return WireMessage.internalRequest(
      InternalOperations.exchange(exchange.publicKey(), method),
    )
  }

  /**
   * Finishes a key exchange and says whether a cipher came of it
   * @param response the server's answer
   */
  public settle(response: OperationResponse): boolean {
    const exchange = this.pending
    const key = response.parameters.get(ExchangeCode.SERVER_KEY)?.raw() ?? null

    this.pending = null
    if (exchange === null || response.returnCode !== 0) return false
    if (key === null || key.length === 0) return false

    this.payload = exchange.cipher(key, this.method)
    return true
  }
}
