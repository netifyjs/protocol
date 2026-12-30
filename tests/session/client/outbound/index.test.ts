import { expect, test } from 'bun:test'
import { EmbeddedChannel, InboundHandlerAdapter } from '@netifyjs/netify'

import {
  BinaryProtocol,
  Field,
  Packet,
  Session,
  type BinaryOptions,
} from '../../../../src/index.ts'

/**
 * Where someone stands
 * @class
 */
class Spot extends Packet.of({ x: Field.varint(), y: Field.uint16() }) {}

/**
 * Something said
 * @class
 */
class Line extends Packet.of({ text: Field.string({ max: 32 }) }) {}

/**
 * Keeps the errors it hears about
 * @class
 */
class Listener extends InboundHandlerAdapter {
  /**
   * What went wrong
   */
  public readonly errors: unknown[]

  /**
   * Starts with none
   */
  public constructor() {
    super()
    this.errors = []
  }

  /**
   * Notes an error down
   * @param _context where it came from
   * @param error what went wrong
   */
  public override exceptionCaught(_context: unknown, error: unknown): void {
    this.errors.push(error)
  }
}

/**
 * Sends packets in one go and gives back what went out
 * @param packets packets in order
 * @param options extra protocol options
 */
function deliver(
  packets: readonly object[],
  options: Partial<BinaryOptions> = {},
): { sent: Buffer; apart: Buffer; errors: unknown[] } {
  const protocol = BinaryProtocol.of({ length: 2, opcode: 1, ...options })
    .add<Spot>(1, Spot)
    .add<Line>(2, Line)
  const listener = new Listener()
  const channel = EmbeddedChannel.of(protocol.codec(), listener)
  Session.of<unknown>(channel).sendMany(packets)

  const apart = packets
    .filter((packet) => !(packet instanceof Spot && packet.y > 0xffff))
    .map((packet) => protocol.encode(packet) ?? new Uint8Array())
  return {
    sent: Buffer.concat(channel.outboundMessages),
    apart: Buffer.concat(apart),
    errors: listener.errors,
  }
}

test('a batch puts the same bytes on the wire as packets sent one by one', () => {
  const spots = [1, -300, 70_000].map((x) => Spot.of({ x, y: 7 }))
  const mixed = [...spots, Line.of({ text: 'hello' }), ...spots]
  const compression = { threshold: 64 }

  for (const packets of [spots, mixed]) {
    for (const options of [
      {},
      { compression },
      { endian: 'little' as const },
    ]) {
      const { sent, apart, errors } = deliver(packets, options)
      expect(sent).toEqual(apart)
      expect(errors).toEqual([])
    }
  }
})

test('a packet that will not encode is reported and the rest of the batch goes out', () => {
  const broken = Object.assign(Spot.of({ x: 2, y: 2 }), { y: 70_000 })

  const { sent, apart, errors } = deliver([
    Spot.of({ x: 1, y: 1 }),
    broken,
    Spot.of({ x: 3, y: 3 }),
  ])
  expect(sent).toEqual(apart)
  expect(errors).toHaveLength(1)
})
