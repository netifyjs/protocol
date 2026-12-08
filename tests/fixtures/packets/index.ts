import { Channel, type ChannelHandler } from '@netifyjs/netify'

import {
  Field,
  Packet,
  PacketDispatcher,
  on,
  type Session,
} from '../../../src/index.ts'
import type { Notes } from '../tally/index.ts'
import { Wire } from '../wire/index.ts'

/**
 * A line said in a room
 * @class
 */
export class Chat extends Packet.of({
  room: Field.uint16(),
  text: Field.string({ max: 64 }),
}) {}

/**
 * Every kind of field at once
 * @class
 */
export class Sample extends Packet.of({
  int8: Field.int8(),
  uint8: Field.uint8(),
  flag: Field.boolean(),
  int16: Field.int16(),
  uint16: Field.uint16(),
  int32: Field.int32(),
  uint32: Field.uint32(),
  int64: Field.int64(),
  uint64: Field.uint64(),
  float32: Field.float32(),
  float64: Field.float64(),
  varuint: Field.varuint(),
  varint: Field.varint(),
  text: Field.string({ prefix: 1 }),
  blob: Field.bytes({ prefix: 4 }),
  colour: Field.choice<'red' | 'green'>(['red', 'green']),
  scores: Field.list<number>(Field.uint16(), { max: 4 }),
  reply: Field.optional<Chat>(Field.packet<Chat>(Chat)),
}) {}

/**
 * A value for every field of a sample
 */
export const values: ConstructorParameters<typeof Sample>[0] = {
  int8: -5,
  uint8: 250,
  flag: true,
  int16: -300,
  uint16: 60000,
  int32: -70000,
  uint32: 4000000000,
  int64: -(2n ** 40n),
  uint64: 2n ** 63n,
  float32: 1.5,
  float64: Math.PI,
  varuint: 2 ** 40,
  varint: -12345,
  text: 'héllo 🎮 <&>\n',
  blob: new Uint8Array([9, 8, 7]),
  colour: 'green',
  scores: [1, 2, 3],
  reply: Chat.of({ room: 3, text: 'inner' }),
}

/**
 * One sample with a value in every field
 */
export const sample: Sample = Sample.of(values)

/**
 * Shouts lines back and echoes samples
 * @class
 */
export class Echo {
  /**
   * Says a line back in capitals
   * @param session who said it
   * @param packet their line
   */
  @on<Chat>(Chat)
  public chat(session: Session, packet: Chat): void {
    session.send(
      Chat.of({ room: packet.room, text: packet.text.toUpperCase() }),
    )
  }

  /**
   * Sends a sample straight back
   * @param session who sent it
   * @param packet their sample
   */
  @on<Sample>(Sample)
  public sample(session: Session, packet: Sample): void {
    session.send(packet)
  }
}

/**
 * A server channel on a socket that keeps what it's sent, echoing packets
 * @param codec the protocol's codec for this connection
 * @param notes where pipeline failures end up
 */
export const serve = (
  codec: ChannelHandler,
  notes: Notes,
): { channel: Channel; wire: Wire } => {
  const wire = new Wire()
  const channel = new Channel(wire, {
    /**
     * Keeps failures out of the test output
     */
    logger: notes,
  })
  channel.pipeline
    .addLast<ChannelHandler>('codec', codec)
    .addLast<PacketDispatcher>(
      'echo',
      PacketDispatcher.of().add<Echo>(new Echo()),
    )
  channel.activate()

  return { channel, wire }
}

/**
 * Feeds bytes in a few at a time and waits for the replies
 * @param channel the server end
 * @param bytes everything the client sent
 * @param step bytes per read
 */
export const trickle = async (
  channel: Channel,
  bytes: Uint8Array,
  step: number,
): Promise<void> => {
  for (let at = 0; at < bytes.length; at += step) {
    channel.receiveBytes(bytes.slice(at, at + step))
  }

  await channel.flushed()
}

/**
 * Joins encoded packets into one stream
 * @param parts each packet's bytes, or null
 */
export const joined = (...parts: (Uint8Array | null)[]): Uint8Array => {
  const bytes: number[] = []

  for (const part of parts) {
    if (part === null) throw new Error('Packet did not encode')
    bytes.push(...part)
  }

  return new Uint8Array(bytes)
}
