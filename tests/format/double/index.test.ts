import { expect, test } from 'bun:test'
import { ByteBuf } from '@netifyjs/netify'

import {
  BinaryProtocol,
  Field,
  MessagePackProtocol,
  Packet,
} from '../../../src/index.ts'

/**
 * Doubles of every size
 * @class
 */
class Numbers extends Packet.of({
  values: Field.list<number>(Field.float64()),
}) {}

test('carries doubles of every size exactly', (): void => {
  const values = [0, -0, 5e-324, 2.225073858507201e-308, 1 / 3]
  for (let power = -1074; power <= 1023; power++) {
    values.push(2 ** power, -(2 ** power) * (1 + Math.random() * 0.99))
  }

  values.push(Number.MAX_VALUE, -Number.MAX_VALUE, Number.MIN_VALUE)
  const finite = values.filter((value: number): boolean =>
    Number.isFinite(value),
  )
  const protocols = [
    BinaryProtocol.of({ length: 4, opcode: 1 }).add<Numbers>(1, Numbers),
    BinaryProtocol.of({ length: 4, opcode: 1, endian: 'little' }).add<Numbers>(
      1,
      Numbers,
    ),
    MessagePackProtocol.of().add<Numbers>('numbers', Numbers),
  ]
  for (const protocol of protocols) {
    const wire =
      protocol.encode(Numbers.of({ values: finite })) ?? new Uint8Array()
    const packet = protocol.decode(ByteBuf.wrap(wire)) as Numbers
    expect<boolean>(
      packet.values.every((value: number, index: number): boolean =>
        Object.is(value, finite[index]),
      ),
    ).toBe(true)
    expect<number>(packet.values.length).toBe(finite.length)
  }
})
