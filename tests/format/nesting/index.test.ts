import { expect, test } from 'bun:test'
import { ByteBuf } from '@netifyjs/netify'

import {
  BinaryProtocol,
  Field,
  JsonProtocol,
  MessagePackProtocol,
  Packet,
  XmlProtocol,
  type FieldType,
} from '../../../src/index.ts'

/**
 * Two numbers in a packet of their own
 * @class
 */
class Point extends Packet.of({
  x: Field.float32(),
  y: Field.float32(),
}) {}

/**
 * Something with a name and two places
 * @class
 */
class Item extends Packet.of({
  name: Field.string({ max: 8 }),
  from: Field.packet<Point>(Point),
  to: Field.optional<Point>(Field.packet<Point>(Point)),
}) {}

/**
 * An item with a name of any length
 * @param name what it's called
 */
const item = (name: string): Item =>
  Item.of({
    name,
    from: Point.of({ x: 1.5, y: -2 }),
    to: name === 'b' ? null : Point.of({ x: 3, y: 4 }),
  })

test.each<number>([1, 40])(
  'carries %i nested packets in every format',
  (count: number): void => {
    const names = Array.from(
      { length: count },
      (_, index: number): string => `f${String(index)}`,
    )
    const fields = Object.fromEntries<FieldType<Item>>(
      names.map((name: string): [string, FieldType<Item>] => [
        name,
        Field.packet<Item>(Item),
      ]),
    )

    /**
     * Holds every item beside a list of them
     * @class
     */
    class Holder extends Packet.of({
      ...fields,
      list: Field.list<Item>(Field.packet<Item>(Item)),
    }) {}

    const fill = (name: string): Holder =>
      Holder.of({
        ...Object.fromEntries<Item>(
          names.map((key: string): [string, Item] => [key, item('a')]),
        ),
        list: [item('a'), item('b'), item(name)],
      })
    const protocols = [
      BinaryProtocol.of({ length: 4, opcode: 1 }).add<Holder>(1, Holder),
      MessagePackProtocol.of().add<Holder>('holder', Holder),
      JsonProtocol.of().add<Holder>('holder', Holder),
      XmlProtocol.of().add<Holder>('holder', Holder),
    ]
    for (const protocol of protocols) {
      const bytes = protocol.encode(fill('c')) ?? new Uint8Array()
      expect<unknown>(protocol.decode(ByteBuf.wrap(bytes))).toEqual(fill('c'))
      expect<() => unknown>((): unknown =>
        protocol.encode(fill('far too long')),
      ).toThrow('Text is too long')
    }
  },
)
