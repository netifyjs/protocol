import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import { Packet } from '../../../../packet/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import { BinaryFieldInspector } from '../inspect/index.ts'
import type { PacketMaker } from '../maker/index.ts'
import type { Read } from '../read/index.ts'
import type { BrowserBinaryReader } from '../reader/index.ts'
import { BinaryFieldReaders } from '../readers/index.ts'
import type { ShapeResolver } from '../resolver/index.ts'
import type { BinaryUnit } from '../unit/index.ts'
import type { Write } from '../write/index.ts'
import type { BrowserBinaryWriter } from '../writer/index.ts'
import { BinaryFieldWriters } from '../writers/index.ts'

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
   * @param type packet class to compile
   */
  private constructor(type: SchemaType<P>) {
    this.type = type
    this.make = Packet.maker<P>(type) as PacketMaker<P> | null
    this.names = []
    this.reads = []
    this.writes = []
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

    const resolve: ShapeResolver = (
      nested: SchemaType<unknown>,
    ): BinaryUnit<unknown> => BrowserBinaryShape.of<unknown>(nested, known)

    for (const entry of type.schema.entries) {
      shape.names.push(entry.name)
      shape.reads.push(BinaryFieldReaders.compile(entry.field, resolve))
      shape.writes.push(BinaryFieldWriters.compile(entry.field, resolve))
    }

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
}
