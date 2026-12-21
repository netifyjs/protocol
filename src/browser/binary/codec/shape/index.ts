import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import { BinaryFieldInspector } from '../../../../format/bytes/inspect/index.ts'
import type { Read } from '../../../../format/bytes/read/index.ts'
import { BinaryFieldReaders } from '../../../../format/bytes/readers/index.ts'
import type { BinaryResolver } from '../../../../format/bytes/resolver/index.ts'
import type { BinaryUnit } from '../../../../format/bytes/unit/index.ts'
import type { Write } from '../../../../format/bytes/write/index.ts'
import { BinaryFieldWriters } from '../../../../format/bytes/writers/index.ts'
import { Compiled } from '../../../../format/compiled/index.ts'
import { Packet } from '../../../../packet/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import type { BrowserBinaryReader } from '../reader/index.ts'
import type { BrowserBinaryWriter } from '../writer/index.ts'

/**
 * Positional constructor for a plain Packet.of subclass
 */
export type PacketMaker<P> = new (...values: unknown[]) => P

/**
 * Compiles packet schemas into pure-Web binary readers and writers
 * @class
 */
export class BrowserBinaryShape<P> implements BinaryUnit<P> {
  /**
   * Packet class built by this shape
   */
  private readonly type: SchemaType<P>

  /**
   * Direct positional constructor for plain packet subclasses, or null
   */
  private readonly make: PacketMaker<P> | null

  /**
   * Field names in schema order
   */
  private readonly names: string[]

  /**
   * Field readers in schema order
   */
  private readonly reads: Read[]

  /**
   * Field writers in schema order
   */
  private readonly writes: Write[]

  /**
   * Compiled unrolled packet decoder, or null
   */
  private decoder: ((reader: BrowserBinaryReader) => P) | null

  /**
   * Compiled unrolled packet encoder, or null
   */
  private encoder:
    ((packet: object, writer: BrowserBinaryWriter) => void) | null

  /**
   * @param type packet class to compile
   */
  private constructor(type: SchemaType<P>) {
    this.type = type
    this.make = Packet.maker<P>(type) as PacketMaker<P> | null
    this.names = []
    this.reads = []
    this.writes = []
    this.decoder = null
    this.encoder = null
  }

  /**
   * Compiles a packet class and every nested schema it holds
   * @param type packet class
   * @param known shapes compiled so far
   */
  public static of<P>(
    type: SchemaType<P>,
    known: Map<unknown, BrowserBinaryShape<unknown>> = new Map<
      unknown,
      BrowserBinaryShape<unknown>
    >(),
  ): BrowserBinaryShape<P> {
    const found = known.get(type)
    if (found !== undefined) return found as BrowserBinaryShape<P>

    const shape = new BrowserBinaryShape<P>(type)
    known.set(type, shape)

    const resolve: BinaryResolver = (
      nested: SchemaType<unknown>,
    ): BinaryUnit<unknown> => BrowserBinaryShape.of<unknown>(nested, known)

    for (const entry of type.schema.entries) {
      shape.names.push(entry.name)
      shape.reads.push(BinaryFieldReaders.compile(entry.field, resolve))
      shape.writes.push(BinaryFieldWriters.compile(entry.field, resolve))
    }

    shape.seal()
    return shape
  }

  /**
   * Why a packet cannot be encoded on a binary wire, or null
   * @param type packet class
   */
  public static refusal(type: SchemaType<unknown>): string | null {
    return BinaryFieldInspector.refusal(type)
  }

  /**
   * Reads a full packet and checks every field and packet rule
   * @param reader active binary reader
   */
  public read(reader: BrowserBinaryReader): P {
    if (this.decoder !== null) return this.decoder(reader)

    const reads = this.reads
    const length = reads.length
    let packet: P

    if (this.make !== null) {
      const values = new Array<unknown>(length)
      for (let index = 0; index < length; index++) {
        const step = reads[index]
        if (step !== undefined) values[index] = step(reader)
      }

      packet = new this.make(...values)
    } else {
      const names = this.names
      const record: Record<string, unknown> = {}
      for (let index = 0; index < length; index++) {
        const name = names[index]
        const step = reads[index]
        if (name !== undefined && step !== undefined) {
          record[name] = step(reader)
        }
      }

      packet = this.type.from(record)
    }

    if (this.type.schema.rules.length > 0) {
      const reason = this.type.schema.breach(packet as object)
      if (reason !== null) throw new DecoderError(reason)
    }

    return packet
  }

  /**
   * Writes a full packet after checking every packet and field rule
   * @param packet instance to encode
   * @param writer active binary writer
   */
  public write(packet: object, writer: BrowserBinaryWriter): void {
    if (this.encoder !== null) {
      this.encoder(packet, writer)
      return
    }

    if (this.type.schema.rules.length > 0) {
      const reason = this.type.schema.breach(packet)
      if (reason !== null) throw new EncoderError(reason)
    }

    const record = packet as Readonly<Record<string, unknown>>
    const names = this.names
    const writes = this.writes

    for (let index = 0; index < names.length; index++) {
      const name = names[index]
      const step = writes[index]
      if (name !== undefined && step !== undefined) {
        step(record[name], writer)
      }
    }
  }

  /**
   * Compiles unrolled decoder and encoder functions with a CSP fallback
   */
  private seal(): void {
    this.decoder = this.compileRead()
    this.encoder = this.compileWrite()
  }

  /**
   * Compiles an unrolled packet reader calling the constructor directly, or null
   */
  private compileRead(): ((reader: BrowserBinaryReader) => P) | null {
    const schema = this.type.schema
    const parameters: string[] = ['type', 'schema', 'Failure']
    const values: unknown[] = [this.type, schema, DecoderError]
    if (this.make !== null) {
      parameters.push('make')
      values.push(this.make)
    }

    const steps: string[] = []
    const fields: string[] = []
    const args: string[] = []

    for (let index = 0; index < this.names.length; index++) {
      const name = this.names[index]
      const read = this.reads[index]
      if (name === undefined || read === undefined) continue

      const readName = `r${String(index)}`
      const valueName = `v${String(index)}`
      parameters.push(readName)
      values.push(read)
      steps.push(`const ${valueName} = ${readName}(reader)`)
      fields.push(`${Compiled.key(name)}: ${valueName}`)
      args.push(valueName)
    }

    const build =
      this.make === null
        ? `type.from({ ${fields.join(', ')} })`
        : `new make(${args.join(', ')})`
    if (schema.rules.length > 0) {
      steps.push(
        `const packet = ${build}`,
        'const reason = schema.breach(packet)',
        'if (reason !== null) throw new Failure(reason)',
        'return packet',
      )
    } else {
      steps.push(`return ${build}`)
    }

    return Compiled.tryBuild<(reader: BrowserBinaryReader) => P>(
      parameters,
      values,
      `return function readPacket(reader) {\n${steps.join('\n')}\n}`,
    )
  }

  /**
   * Compiles an unrolled packet writer over schema fields, or null
   */
  private compileWrite():
    ((packet: object, writer: BrowserBinaryWriter) => void) | null {
    const schema = this.type.schema
    const parameters: string[] = ['schema', 'Failure']
    const values: unknown[] = [schema, EncoderError]
    const steps: string[] = []

    if (schema.rules.length > 0) {
      steps.push(
        'const reason = schema.breach(packet)',
        'if (reason !== null) throw new Failure(reason)',
      )
    }

    for (let index = 0; index < this.names.length; index++) {
      const name = this.names[index]
      const write = this.writes[index]
      if (name === undefined || write === undefined) continue

      const writeName = `w${String(index)}`
      parameters.push(writeName)
      values.push(write)
      steps.push(`${writeName}(packet[${Compiled.key(name)}], writer)`)
    }

    return Compiled.tryBuild<
      (packet: object, writer: BrowserBinaryWriter) => void
    >(
      parameters,
      values,
      `return function writePacket(packet, writer) {\n${steps.join('\n')}\n}`,
    )
  }
}
