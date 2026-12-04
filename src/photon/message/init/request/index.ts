import { ByteBuf } from '@netifyjs/netify'

import { PhotonDictionary } from '../../../binary/dictionary/index.ts'
import { Kind } from '../../../binary/kind/index.ts'
import type { BinaryProtocol } from '../../../binary/protocol/index.ts'
import { Shape } from '../../../binary/shape/index.ts'
import { PhotonValue } from '../../../binary/value/index.ts'
import { BinaryInit, InitFlag } from '../../../crypto/init/binary/index.ts'
import { HttpInit } from '../../../crypto/init/http/index.ts'
import type { WebSocketNegotiation } from '../../../websocket/negotiation/index.ts'
import {
  Subprotocol,
  type SubprotocolName,
} from '../../../websocket/subprotocol/index.ts'
import { Dialect } from '../../dialect/index.ts'
import { ClassicInit } from '../classic/index.ts'
import { InitForm, type InitFormId } from '../form/index.ts'

/**
 * What a client says about itself
 */
export type InitFields = {
  /**
   * Serialisation the connection speaks
   */
  readonly protocol: SubprotocolName

  /**
   * Id of the game, or null
   */
  readonly application: string | null

  /**
   * Dotted version of the client library, 4.1.8.17 by default
   */
  readonly clientVersion?: string | null

  /**
   * Shifted id of the client SDK, 30 by default
   */
  readonly sdk?: number | null

  /**
   * Whether the server address is IPv6, false by default
   */
  readonly ipv6?: boolean

  /**
   * Address the client connects to
   */
  readonly host?: string | null

  /**
   * The token from the Name Server, or null
   */
  readonly token?: PhotonValue | null

  /**
   * Custom init object of a version 3 init, or null
   */
  readonly custom?: PhotonValue | null
}

/**
 * How a client introduced itself, whatever form it used
 * @class
 */
export class InitRequest {
  /**
   * Library version a stock PUN 2 client announces
   */
  public static readonly CLIENT_VERSION: string = '4.1.8.17'

  /**
   * Shifted SDK id a stock PUN 2 client announces
   */
  public static readonly SDK: number = 30

  /**
   * Which form the client used
   */
  public readonly form: InitFormId

  /**
   * Serialisation the connection speaks
   */
  public readonly protocol: SubprotocolName

  /**
   * Id of the game, or null
   */
  public readonly application: string | null

  /**
   * Dotted version of the client library, or null
   */
  public readonly clientVersion: string | null

  /**
   * Shifted id of the client SDK, or null
   */
  public readonly sdk: number | null

  /**
   * Whether the client reached the server over IPv6
   */
  public readonly ipv6: boolean

  /**
   * Address the client connected to, or null
   */
  public readonly host: string | null

  /**
   * The token the client brought, or null
   */
  public readonly token: PhotonValue | null

  /**
   * Custom init object of a version 3 init, or null
   */
  public readonly custom: PhotonValue | null

  /**
   * @param form which form the client used
   * @param fields what the client says about itself
   */
  private constructor(form: InitFormId, fields: InitFields) {
    this.form = form
    this.protocol = fields.protocol
    this.application = fields.application
    this.clientVersion = fields.clientVersion ?? null
    this.sdk = fields.sdk ?? null
    this.ipv6 = fields.ipv6 ?? false
    this.host = fields.host ?? null
    this.token = fields.token ?? null
    this.custom = fields.custom ?? null
  }

  /**
   * Whether a message is an init request of any form
   * @param bytes the message as the transport delivered it
   */
  public static matches(bytes: Uint8Array): boolean {
    return (
      ClassicInit.matches(bytes) ||
      HttpInit.matches(bytes) ||
      BinaryInit.matches(bytes)
    )
  }

  /**
   * Reads an init request of any form
   * @param bytes the message as the transport delivered it
   */
  public static parse(bytes: Uint8Array): InitRequest {
    if (HttpInit.matches(bytes)) return InitRequest.posted(bytes)
    if (BinaryInit.matches(bytes)) return InitRequest.versioned(bytes)

    const init = ClassicInit.parse(bytes)
    const protocol = init.major === 1 ? Dialect.versioned(init.minor) : null
    if (protocol === null) throw new Error('Protocol version is unknown')

    return new InitRequest(InitForm.CLASSIC, {
      protocol,
      application: init.application,
      clientVersion: init.clientVersion(),
      sdk: init.sdk,
      ipv6: init.ipv6,
    })
  }

  /**
   * The 41 byte init of a client without a token
   * @param fields what the client says about itself
   */
  public static classic(fields: InitFields): InitRequest {
    return new InitRequest(InitForm.CLASSIC, InitRequest.stock(fields))
  }

  /**
   * The init of a client that brings a token
   * @param fields what the client says about itself
   */
  public static tokened(fields: InitFields): InitRequest {
    return new InitRequest(InitForm.HTTP, InitRequest.stock(fields))
  }

  /**
   * The version 3 init
   * @param fields what the client says about itself
   */
  public static binary(fields: InitFields): InitRequest {
    return new InitRequest(InitForm.BINARY, InitRequest.stock(fields))
  }

  /**
   * The init of a WebSocket client that sends no message for it
   * @param fields what the client says about itself
   */
  public static addressed(fields: InitFields): InitRequest {
    return new InitRequest(InitForm.UPGRADE, InitRequest.stock(fields))
  }

  /**
   * What a WebSocket client said in its upgrade alone
   * @param negotiation what the upgrade settled
   */
  public static upgraded(negotiation: WebSocketNegotiation): InitRequest {
    return new InitRequest(InitForm.UPGRADE, {
      protocol: negotiation.subprotocol,
      application: negotiation.query.app,
      clientVersion: negotiation.query.libversion,
      sdk: negotiation.query.sid,
      ipv6: negotiation.query.ipv6,
    })
  }

  /**
   * Fields with a stock client's version and SDK filled in
   * @param fields what the client says about itself
   */
  private static stock(fields: InitFields): InitFields {
    return {
      ...fields,
      clientVersion: fields.clientVersion ?? InitRequest.CLIENT_VERSION,
      sdk: fields.sdk ?? InitRequest.SDK,
    }
  }

  /**
   * Reads the init shaped like an HTTP request
   * @param bytes the message as the transport delivered it
   */
  private static posted(bytes: Uint8Array): InitRequest {
    const init = HttpInit.parse(bytes)
    const protocol = Dialect.named(init.protocol())
    if (protocol === null) throw new Error('Protocol version is unknown')

    return new InitRequest(InitForm.HTTP, {
      protocol,
      application: init.application(),
      clientVersion: init.clientVersion(),
      sdk: init.sdk(),
      ipv6: init.ipv6(),
      host: init.host(),
      token:
        init.body.length === 0
          ? null
          : InitRequest.serialiser(protocol).readValue(ByteBuf.wrap(init.body)),
    })
  }

  /**
   * Reads the version 3 init
   * @param bytes the message as the transport delivered it
   */
  private static versioned(bytes: Uint8Array): InitRequest {
    const init = BinaryInit.parse(bytes)
    const protocol = Dialect.versioned(init.protocol)
    if (protocol === null) throw new Error('Protocol version is unknown')

    const table =
      init.parameters.length === 0
        ? null
        : InitRequest.serialiser(protocol).readValue(
            ByteBuf.wrap(init.parameters),
          )
    const custom =
      table?.kind === Kind.DICTIONARY
        ? (table.data as PhotonDictionary).get(BinaryInit.CUSTOM_OBJECT)
        : null

    return new InitRequest(InitForm.BINARY, {
      protocol,
      application: init.application,
      clientVersion: init.version.join('.'),
      sdk: init.sdk,
      ipv6: init.ipv6(),
      token: init.token === null ? null : PhotonValue.bytes(init.token),
      custom: custom instanceof PhotonValue ? custom : null,
    })
  }

  /**
   * The serialiser of a binary protocol
   * @param protocol what the connection speaks
   */
  private static serialiser(protocol: SubprotocolName): BinaryProtocol {
    const serialiser = Dialect.of(protocol)
    if (serialiser === null) throw new Error('Protocol is not binary')

    return serialiser
  }

  /**
   * One value as the protocol writes it
   * @param protocol what the connection speaks
   * @param value what to write
   */
  private static serialised(
    protocol: SubprotocolName,
    value: PhotonValue,
  ): Uint8Array {
    const buffer = ByteBuf.allocate(64)
    InitRequest.serialiser(protocol).writeValue(value, buffer)

    return buffer.readBytes(buffer.readableBytes)
  }

  /**
   * The four numbers of the client library version
   */
  private numbers(): number[] {
    return (this.clientVersion ?? InitRequest.CLIENT_VERSION)
      .split('.')
      .map<number>(Number)
  }

  /**
   * The request as it goes on the wire, or null
   */
  public bytes(): Uint8Array | null {
    switch (this.form) {
      case InitForm.CLASSIC:
        return this.block()
      case InitForm.HTTP:
        return this.post()
      case InitForm.BINARY:
        return this.third()
      default:
        return null
    }
  }

  /**
   * The 41 byte block
   */
  private block(): Uint8Array {
    return ClassicInit.of({
      major: 1,
      minor: Dialect.minor(this.protocol),
      sdk: this.sdk ?? InitRequest.SDK,
      version: this.numbers(),
      ipv6: this.ipv6,
      application: this.application ?? '',
    }).bytes()
  }

  /**
   * The text block with the token behind it
   */
  private post(): Uint8Array {
    return HttpInit.of({
      application: this.application ?? '',
      clientVersion: this.clientVersion ?? InitRequest.CLIENT_VERSION,
      protocol: this.protocol,
      sdk: this.sdk ?? InitRequest.SDK,
      ipv6: this.ipv6,
      host: this.host ?? '',
      body:
        this.token === null
          ? new Uint8Array(0)
          : InitRequest.serialised(this.protocol, this.token),
    }).bytes()
  }

  /**
   * The version 3 block
   */
  private third(): Uint8Array {
    const table = PhotonDictionary.of(Shape.byte(), Shape.any())
    if (this.custom !== null) table.set(BinaryInit.CUSTOM_OBJECT, this.custom)

    return BinaryInit.of({
      flags: this.ipv6 ? InitFlag.IPV6 : 0,
      protocol: this.protocol === Subprotocol.GP_BINARY_V18 ? 18 : 16,
      version: Uint8Array.from(this.numbers()),
      sdk: this.sdk ?? InitRequest.SDK,
      application: this.application ?? '',
      token: this.token?.raw() ?? null,
      parameters: InitRequest.serialised(
        this.protocol,
        PhotonValue.dictionary(table),
      ),
    }).bytes()
  }
}
