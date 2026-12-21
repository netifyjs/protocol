import { spyOn } from 'bun:test'
import { ByteBuf, Runtime } from '@netifyjs/netify'

import { BinaryShape } from '../../../../src/format/binary/shape/index.ts'
import {
  BrowserProtocol,
  type BrowserBinaryProtocol,
  type BrowserJsonProtocol,
  type BrowserMessagePackProtocol,
} from '../../../../src/browser/index.ts'
import { Compiled } from '../../../../src/format/compiled/index.ts'
import {
  BinaryProtocol,
  JsonProtocol,
  MessagePackProtocol,
  Packet,
  PacketReader,
  PacketWriter,
  XmlProtocol,
  type SchemaType,
} from '../../../../src/index.ts'
import { JsonByteReader } from '../../../../src/format/json/read/compiler/index.ts'
import { JsonByteWriter } from '../../../../src/format/json/write/compiler/index.ts'
import { MessagePackReader } from '../../../../src/format/msgpack/reader/index.ts'
import { MessagePackShape } from '../../../../src/format/msgpack/shape/index.ts'
import { MessagePackWriter } from '../../../../src/format/msgpack/writer/index.ts'
import { TreeFields, TreeShape } from '../../../../src/format/tree/index.ts'
import {
  XmlReadCompiler,
  XmlWriteCompiler,
} from '../../../../src/format/xml/index.ts'
import { XmlShape } from '../../../../src/format/xml/shape/index.ts'
import type { ParityRoute } from '../route/index.ts'

/**
 * Every path an encoding has through the library
 * @class
 */
export class ParityRoutes {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Binary paths
   * @param type packet under test
   */
  public static binary(type: SchemaType<object>): readonly ParityRoute[] {
    const server = BinaryProtocol.of({ length: 2, opcode: 1 }).add(1, type)
    const shape = BinaryShape.of<object>(type)
    const writer = new PacketWriter(65_536, 'big')
    const reader = new PacketReader('big')
    const browser = (): BrowserBinaryProtocol =>
      BrowserProtocol.binary({ length: 2, opcode: 1 }).add(1, type)

    return [
      {
        name: 'server',
        encode: (packet: object): Uint8Array =>
          ParityRoutes.present<Uint8Array>(server.encode(packet)),
        decode: (bytes: Uint8Array): unknown =>
          server.decode(ByteBuf.wrap(bytes)),
      },
      {
        name: 'interpreted',
        encode: (packet: object): Uint8Array => {
          writer.start(3)
          shape.write(packet, writer)
          writer.put(0, 2, writer.length - 2)
          writer.put(2, 1, 1)
          return writer.copy()
        },
        decode: (bytes: Uint8Array): unknown => {
          const input = ByteBuf.wrap(bytes)
          input.readerIndex = 3
          reader.begin(input, bytes.length)
          return shape.read(reader)
        },
      },
      ...ParityRoutes.browser(browser),
    ]
  }

  /**
   * MessagePack paths
   * @param type packet under test
   */
  public static msgpack(type: SchemaType<object>): readonly ParityRoute[] {
    const server = MessagePackProtocol.of().add('it', type)
    const shape = TreeShape.of<object>(type, {
      text: false,
      bigints: true,
      bytes: true,
    })
    const writer = new MessagePackWriter()
    const reader = new MessagePackReader()
    const browser = (): BrowserMessagePackProtocol =>
      BrowserProtocol.msgpack().add('it', type)

    return [
      {
        name: 'server',
        encode: (packet: object): Uint8Array =>
          ParityRoutes.present<Uint8Array>(server.message(packet)),
        decode: (bytes: Uint8Array): unknown => server.read(bytes),
      },
      {
        name: 'interpreted',
        encode: (packet: object): Uint8Array =>
          writer.write(ParityRoutes.record(shape, packet)).slice(),
        decode: (bytes: Uint8Array): unknown =>
          shape.read(reader.read(bytes), 'type'),
      },
      ...ParityRoutes.browser(browser),
    ]
  }

  /**
   * JSON paths
   * @param type packet under test
   */
  public static json(type: SchemaType<object>): readonly ParityRoute[] {
    const server = JsonProtocol.of().add('it', type)
    const shape = TreeShape.of<object>(type, {
      text: false,
      bigints: false,
      bytes: false,
    })
    const text = (protocol: BrowserJsonProtocol): BrowserJsonProtocol =>
      protocol.add('it', type)
    const plain = text(BrowserProtocol.json())
    const strict = ParityRoutes.withoutCodegen<BrowserJsonProtocol>(
      (): BrowserJsonProtocol => text(BrowserProtocol.json()),
    )

    return [
      {
        name: 'server',
        encode: (packet: object): Uint8Array =>
          ParityRoutes.present<Uint8Array>(server.encode(packet)),
        decode: (bytes: Uint8Array): unknown =>
          server.decode(ByteBuf.wrap(bytes)),
      },
      {
        name: 'interpreted',
        encode: (packet: object): Uint8Array =>
          Buffer.from(
            `${JSON.stringify(ParityRoutes.record(shape, packet))}\n`,
          ),
        decode: (bytes: Uint8Array): unknown =>
          shape.read(JSON.parse(Buffer.from(bytes).toString()), 'type'),
      },
      ...[plain, strict].map(
        (protocol: BrowserJsonProtocol, index: number): ParityRoute => ({
          name: index === 0 ? 'browser' : 'browser without codegen',
          encode: (packet: object): Uint8Array =>
            Buffer.from(`${protocol.encode(packet)}\n`),
          decode: (bytes: Uint8Array): unknown =>
            protocol.decode(Buffer.from(bytes).toString()),
        }),
      ),
    ]
  }

  /**
   * XML paths
   * @param type packet under test
   */
  public static xml(type: SchemaType<object>): readonly ParityRoute[] {
    const server = XmlProtocol.of().add('it', type)
    const elements = XmlShape.of(type)
    const shape = TreeShape.of<object>(type, {
      text: true,
      bigints: false,
      bytes: false,
    })

    return [
      {
        name: 'server',
        encode: (packet: object): Uint8Array =>
          ParityRoutes.present<Uint8Array>(server.encode(packet)),
        decode: (bytes: Uint8Array): unknown =>
          server.decode(ByteBuf.wrap(bytes)),
      },
      {
        name: 'interpreted',
        encode: (packet: object): Uint8Array => {
          const values: Record<string, unknown> = {}
          shape.write(packet, values)
          return Buffer.from(`${XmlShape.write('it', values)}\0`)
        },
        decode: (bytes: Uint8Array): unknown => {
          const text = Buffer.from(bytes).toString().slice(0, -1)
          const root = Runtime.current.parseXml(text)['it']
          return shape.read(elements.read(ParityRoutes.present(root ?? null)))
        },
      },
    ]
  }

  /**
   * Paths that only run compiled code
   * @param type packet under test
   */
  public static compiled(type: SchemaType<object>): readonly ParityRoute[] {
    const bytes = Runtime.current.bytes
    const json = new TreeFields({ text: false, bigints: false, bytes: false })
    const xml = new TreeFields({ text: true, bigints: false, bytes: false })
    const pack = MessagePackShape.of<object>(
      'type',
      'it',
      type,
      new TreeFields({ text: false, bigints: true, bytes: true }),
    )
    if (pack === null) throw new Error('Nothing was compiled')

    const shape = BinaryShape.of<object>(type)
    const write = shape.compileFastWrite(2, 1, 1, 65_535)
    const read = shape.compileFastRead()

    return [
      {
        name: 'binary',
        encode: (packet: object): Uint8Array => {
          const target = new Uint8Array(3 + shape.bound(packet))
          return target.slice(0, write(packet, target, 0))
        },
        decode: (bytes: Uint8Array): unknown => read(bytes, 3, bytes.length),
      },
      ParityRoutes.direct(
        'json',
        '{"type":"it"'.length,
        JsonByteReader.compile<object>(type, bytes, json),
        JsonByteWriter.compile<object>('type', 'it', 0x0a, type, bytes, json),
      ),
      ParityRoutes.direct(
        'xml',
        '<it>'.length,
        XmlReadCompiler.compile<object>('it', type, xml),
        XmlWriteCompiler.compile<object>('it', 0x0a, type, xml),
      ),
      {
        name: 'msgpack',
        encode: (packet: object): Uint8Array => {
          const target = new Uint8Array(
            Math.max(pack.fixedBound, pack.bound(packet)),
          )
          return target.slice(0, pack.write(packet, target, 0))
        },
        decode: (body: Uint8Array): unknown =>
          pack.read(body, '#-type-it'.length, body.length),
      },
    ]
  }

  /**
   * A compiled text reader and writer as a route
   * @param name what to call it
   * @param start length of the opening
   * @param read reads what's after the opening
   * @param pair sizes and writes a packet
   */
  private static direct(
    name: string,
    start: number,
    read: (bytes: Uint8Array, start: number, end: number) => object | null,
    pair: {
      readonly bound: (packet: object) => number
      readonly write: (
        packet: object,
        target: Uint8Array,
        offset: number,
      ) => number
    },
  ): ParityRoute {
    return {
      name,
      encode: (packet: object): Uint8Array => {
        const target = new Uint8Array(pair.bound(packet))
        return target.slice(0, pair.write(packet, target, 0))
      },
      decode: (bytes: Uint8Array): unknown =>
        read(bytes, start, bytes.length - 1),
    }
  }

  /**
   * Browser paths with and without codegen
   * @param make a fresh protocol
   */
  private static browser(
    make: () => BrowserBinaryProtocol | BrowserMessagePackProtocol,
  ): readonly ParityRoute[] {
    const plain = make()
    const strict = ParityRoutes.withoutCodegen<typeof plain>(make)

    return [plain, strict].map(
      (protocol: typeof plain, index: number): ParityRoute => ({
        name: index === 0 ? 'browser' : 'browser without codegen',
        encode: (packet: object): Uint8Array => protocol.encode(packet).slice(),
        decode: (bytes: Uint8Array): unknown => protocol.decode(bytes),
      }),
    )
  }

  /**
   * Builds something under a policy that blocks codegen
   * @param make the thing to build
   */
  private static withoutCodegen<T>(make: () => T): T {
    const build = spyOn(Compiled, 'tryBuild').mockReturnValue(null)
    const maker = spyOn(Packet, 'maker').mockReturnValue(null)
    try {
      return make()
    } finally {
      build.mockRestore()
      maker.mockRestore()
    }
  }

  /**
   * Tree of a packet with its name on it
   * @param shape layout to follow
   * @param packet values to write
   */
  private static record(
    shape: TreeShape<object>,
    packet: object,
  ): Record<string, unknown> {
    const target: Record<string, unknown> = { type: 'it' }
    shape.write(packet, target)
    return target
  }

  /**
   * Insists on a value
   * @param value something that should be there
   */
  private static present<T>(value: T | null): T {
    if (value === null) throw new Error('Nothing came back')

    return value
  }
}
