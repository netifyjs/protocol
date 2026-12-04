import { FormatRegistry } from '../../../format/index.ts'
import {
  type DirectWriter,
  Protocol,
  type Role,
} from '../../../protocol/index.ts'
import { Catalogue } from '../catalogue/index.ts'
import { SmartFoxProCodec } from '../codec/index.ts'
import { JsonFormat } from '../format/extension/json/index.ts'
import { ObjectFormat } from '../format/extension/object/index.ts'
import { RawFormat } from '../format/extension/raw/index.ts'
import type { SystemFormat } from '../format/system/index.ts'
import { JsonReply } from '../packet/extension/json/reply/index.ts'
import { JsonRequest } from '../packet/extension/json/request/index.ts'
import { ObjectReply } from '../packet/extension/object/reply/index.ts'
import { ObjectRequest } from '../packet/extension/object/request/index.ts'
import { RawReply } from '../packet/extension/raw/reply/index.ts'
import { RawRequest } from '../packet/extension/raw/request/index.ts'
import { PolicyFile } from '../packet/frame/policy/file/index.ts'
import { PolicyRequest } from '../packet/frame/policy/request/index.ts'
import { UnknownFrame } from '../packet/frame/unknown/index.ts'
import { VersionAccepted } from '../packet/version/accepted/index.ts'
import { VersionRequest } from '../packet/version/request/index.ts'
import { XmlReader } from '../xml/reader/index.ts'
import { XmlWriter } from '../xml/writer/index.ts'

/**
 * Settings for SmartFoxPro
 */
export type SmartFoxProOptions = {
  /**
   * Character between raw message fields, a percent sign by default
   */
  readonly separator?: string

  /**
   * Longest message taken in bytes, 4096 on a server and 1 MiB on a client
   */
  readonly maxFrameLength?: number

  /**
   * Policy sent to Flash Player, or null to pass its requests on
   */
  readonly policy?: string | null

  /**
   * Accepts version checks without asking a handler, on by default
   */
  readonly version?: boolean
}

/**
 * The SmartFoxServer Pro protocol, built once and shared by every connection
 * @class
 */
export class SmartFoxPro extends Protocol {
  /**
   * Lets Flash clients from anywhere reach any port
   */
  public static readonly defaultPolicy: string =
    "<cross-domain-policy><allow-access-from domain='*' to-ports='*' /></cross-domain-policy>"

  /**
   * Longest message a server takes unless told otherwise
   */
  public static readonly serverMaxFrameLength: number = 4096

  /**
   * Longest message a client takes unless told otherwise
   */
  public static readonly clientMaxFrameLength: number = 1024 * 1024

  /**
   * Longest message taken
   */
  public readonly maxFrameLength: number

  /**
   * System formats for what arrives, by action
   */
  private readonly inbound: FormatRegistry<string, SystemFormat>

  /**
   * System formats for what gets sent, by packet class
   */
  private readonly outbound: FormatRegistry<string, SystemFormat>

  /**
   * Separator delimited messages
   */
  private readonly raw: RawFormat

  /**
   * JSON extension messages
   */
  private readonly json: JsonFormat

  /**
   * XML extension messages
   */
  private readonly object: ObjectFormat

  /**
   * Builds every outgoing XML message
   */
  private readonly writer: XmlWriter

  /**
   * Turns message text into bytes
   */
  private readonly encoder: TextEncoder

  /**
   * First character of a raw message
   */
  private readonly separatorCode: number

  /**
   * Policy sent to Flash Player, or null
   */
  private readonly policy: string | null

  /**
   * Whether version checks are accepted here
   */
  private readonly versioned: boolean

  /**
   * @param role which end this is
   * @param options separator, limits and automatic answers
   */
  private constructor(role: Role, options: SmartFoxProOptions) {
    super(role)

    const reason = SmartFoxPro.refusal(options)
    if (reason !== null) throw new RangeError(reason)

    const separator = options.separator ?? '%'
    const catalogue = new Catalogue()
    const server = role === 'server'

    this.maxFrameLength =
      options.maxFrameLength ??
      (server
        ? SmartFoxPro.serverMaxFrameLength
        : SmartFoxPro.clientMaxFrameLength)
    this.inbound = new FormatRegistry<string, SystemFormat>()
    this.outbound = new FormatRegistry<string, SystemFormat>()
    this.raw = new RawFormat(separator)
    this.json = new JsonFormat()
    this.object = new ObjectFormat()
    this.writer = new XmlWriter()
    this.encoder = new TextEncoder()
    this.separatorCode = separator.charCodeAt(0)
    this.policy =
      options.policy === undefined ? SmartFoxPro.defaultPolicy : options.policy
    this.versioned = options.version ?? true

    for (const format of server ? catalogue.requests() : catalogue.replies()) {
      this.reads(format)
    }

    for (const format of server ? catalogue.replies() : catalogue.requests()) {
      this.writes(format)
    }
  }

  /**
   * The protocol as a server speaks it
   * @param options separator, limits and automatic answers
   */
  public static server(options: SmartFoxProOptions = {}): SmartFoxPro {
    return new SmartFoxPro('server', options)
  }

  /**
   * The protocol as a client speaks it
   * @param options separator and limits
   */
  public static client(options: SmartFoxProOptions = {}): SmartFoxPro {
    return new SmartFoxPro('client', options)
  }

  /**
   * What's wrong with the options, or null
   * @param options what the caller passed in
   */
  private static refusal(options: SmartFoxProOptions): string | null {
    const separator = options.separator ?? '%'
    if (separator.length !== 1 || separator === '<' || separator === '{') {
      return 'Separator is invalid'
    }

    const limit = options.maxFrameLength ?? SmartFoxPro.serverMaxFrameLength
    if (!Number.isInteger(limit) || limit <= 0) return 'Frame limit is invalid'

    return null
  }

  /**
   * Teaches the protocol a system message it can receive
   * @param format how the message reads
   */
  public reads(format: SystemFormat): this {
    this.inbound.add(format.action, format.type, format)

    return this
  }

  /**
   * Teaches the protocol a system message it can send
   * @param format how the message writes
   */
  public writes(format: SystemFormat): this {
    this.outbound.add(format.action, format.type, format)

    return this
  }

  /**
   * A fresh pipeline handler for one connection
   */
  public override codec(): SmartFoxProCodec {
    return new SmartFoxProCodec(this)
  }

  /**
   * A packet's bytes with the zero byte on the end, or null for anything else
   * @param packet what's being sent
   */
  public override encode(packet: unknown): Uint8Array | null {
    const size = this.measure(packet)
    if (size >= 0) {
      const plain = new Uint8Array(size)
      if (this.write(packet, plain, 0) === size) return plain
    }

    const text = this.text(packet)

    return text === null ? null : this.encoder.encode(`${text}\0`)
  }

  /**
   * Writes raw replies straight into a socket's outbound bytes
   */
  public override straight(): DirectWriter {
    return this
  }

  /**
   * Bytes a raw reply takes when it's written straight in, or -1
   * @param packet what's being sent
   */
  public measure(packet: unknown): number {
    return packet instanceof RawReply ? this.raw.replySize(packet) : -1
  }

  /**
   * Writes a raw reply and says how many bytes it took, or -1
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public write(packet: unknown, target: Uint8Array, offset: number): number {
    return packet instanceof RawReply
      ? this.raw.writeBytes(packet, target, offset)
      : -1
  }

  /**
   * A packet's message text, or null for anything else
   * @param packet what's being sent
   */
  public text(packet: unknown): string | null {
    if (typeof packet !== 'object' || packet === null) return null

    const format = this.outbound.typed(packet)
    if (format !== null) return this.system(format, packet)

    if (packet instanceof RawReply) return this.raw.writeReply(packet)
    if (packet instanceof RawRequest) return this.raw.writeRequest(packet)
    if (packet instanceof JsonReply) return this.json.writeReply(packet)
    if (packet instanceof JsonRequest) return this.json.writeRequest(packet)
    if (packet instanceof ObjectReply) {
      this.object.writeReply(packet, this.writer)
      return this.writer.finish()
    }

    if (packet instanceof ObjectRequest) {
      this.object.writeRequest(packet, this.writer)
      return this.writer.finish()
    }

    return packet instanceof PolicyFile ||
      packet instanceof UnknownFrame ||
      packet instanceof PolicyRequest
      ? packet.text
      : null
  }

  /**
   * The packet a message holds
   * @param text one message, without its zero byte
   */
  public decode(text: string): object {
    const code = text.charCodeAt(0)
    const server = this.role === 'server'

    if (code === this.separatorCode) {
      const packet = server
        ? this.raw.readRequest(text)
        : this.raw.readReply(text)
      return packet ?? UnknownFrame.of(text)
    }

    if (code === 123) {
      const packet = server
        ? this.json.readRequest(text)
        : this.json.readReply(text)
      return packet ?? UnknownFrame.of(text)
    }

    return code === 60 ? this.markup(text) : UnknownFrame.of(text)
  }

  /**
   * What the protocol answers by itself, or null
   * @param packet something that just arrived
   */
  public answer(packet: object): object | null {
    if (this.role !== 'server') return null
    if (this.versioned && packet instanceof VersionRequest) {
      return VersionAccepted.of()
    }

    return this.policy !== null && packet instanceof PolicyRequest
      ? PolicyFile.of(this.policy)
      : null
  }

  /**
   * The packet an XML message holds
   * @param text one XML message
   */
  private markup(text: string): object {
    if (text.startsWith('<policy-file-request')) return PolicyRequest.of(text)

    const root = XmlReader.parse(text)
    const body = root === null ? null : root.child('body')
    if (root?.name !== 'msg' || body === null || body.missing) {
      return UnknownFrame.of(text)
    }

    const action = body.attribute('action')
    switch (root.attribute('t')) {
      case 'sys':
        return this.inbound.keyed(action)?.read(body) ?? UnknownFrame.of(text)
      case 'xt':
        return this.extension(action, body) ?? UnknownFrame.of(text)
      default:
        return UnknownFrame.of(text)
    }
  }

  /**
   * The packet an XML extension message holds, or null
   * @param action xtReq from clients, xtRes from servers
   * @param body the message body
   */
  private extension(action: string, body: XmlReader): object | null {
    if (this.role === 'server') {
      return action === 'xtReq' ? this.object.readRequest(body) : null
    }

    return action === 'xtRes' ? this.object.readReply(body) : null
  }

  /**
   * The text of a system message
   * @param format how the packet writes
   * @param packet what's being sent
   */
  private system(format: SystemFormat, packet: object): string {
    const writer = this.writer

    writer
      .open('msg')
      .attribute('t', 'sys')
      .open('body')
      .attribute('action', format.action)
    format.write(packet, writer)

    return writer.end().end().finish()
  }
}
