import { expect, test } from 'bun:test'

import { Field, Packet, type PacketAttempt } from '../../src/index.ts'

/**
 * Packet with field rules, packet rules and defaulted fields
 * @class
 */
class Order extends Packet.of(
  {
    name: Field.string({ min: 1, max: 16 }),
    low: Field.uint8().check((value: number): string | null =>
      value % 2 === 0 ? null : 'Number is odd',
    ),
    high: Field.default<number>(Field.uint8({ max: 100 }), 10),
    tags: Field.default<readonly string[]>(
      Field.list<string>(Field.string({ max: 8 }), { max: 4 }),
      [],
    ),
  },
  {
    check: (packet: {
      readonly low: number
      readonly high: number
    }): string | null =>
      packet.low <= packet.high ? null : 'Range is backwards',
  },
) {}

test('validates raw inputs and builds packets with validate and tryOf', (): void => {
  const input = Object.freeze({ name: 'sword', low: 4 })

  expect<string | null>(Order.validate(input)).toBeNull()

  const built: PacketAttempt<Order> = Order.tryOf<Order>(input)
  expect<boolean>(built.ok).toBe(true)
  if (built.ok) {
    expect<boolean>(built.packet instanceof Order).toBe(true)
    expect<Order>(built.packet).toEqual(
      Order.of({ name: 'sword', low: 4, high: 10, tags: [] }),
    )
  }

  expect<boolean>('high' in input).toBe(false)
  expect<boolean>('tags' in input).toBe(false)

  const cases: readonly (readonly [unknown, string])[] = [
    [null, 'Packet is invalid'],
    [undefined, 'Packet is invalid'],
    [42, 'Packet is invalid'],
    ['text', 'Packet is invalid'],
    [[], 'Packet is invalid'],
    [{ low: 4 }, 'Text is invalid'],
    [{ name: '', low: 4 }, 'Text is too short'],
    [{ name: 'sword', low: 3 }, 'Number is odd'],
    [{ name: 'sword', low: 12 }, 'Range is backwards'],
    [{ name: 'sword', low: 4, high: 2 }, 'Range is backwards'],
    [{ name: 'sword', low: 4, high: 200 }, 'Number is out of range'],
  ]

  for (const [candidate, reason] of cases) {
    expect<string | null>(Order.validate(candidate)).toBe(reason)
    expect<PacketAttempt<Order>>(Order.tryOf<Order>(candidate)).toEqual({
      /**
       * Validation failed
       */
      ok: false,
      /**
       * First refusal message
       */
      reason,
    })
  }

  let reads = 0
  const shifting = {
    /**
     * Returns valid text on first read and invalid text on subsequent reads
     */
    get name(): string {
      reads += 1
      return reads === 1 ? 'axe' : ''
    },
    /**
     * Valid even number
     */
    low: 2,
  }
  const singleRead: PacketAttempt<Order> = Order.tryOf<Order>(shifting)
  expect<number>(reads).toBe(1)
  expect<boolean>(singleRead.ok).toBe(true)
  if (singleRead.ok) expect<string>(singleRead.packet.name).toBe('axe')

  const inherited: unknown = Object.create({ name: 'spoof', low: 2 })
  expect<string | null>(Order.validate(inherited)).toBe('Text is invalid')
  expect<PacketAttempt<Order>>(Order.tryOf<Order>(inherited)).toEqual({
    /**
     * Validation failed
     */
    ok: false,
    /**
     * Prototype properties are ignored
     */
    reason: 'Text is invalid',
  })
})

test('shares one compiled constructor between protocols', (): void => {
  /**
   * Plain packet with nothing in its body
   * @class
   */
  class Point extends Packet.of({ x: Field.uint8(), y: Field.uint8() }) {}

  /**
   * Packet with a member of its own
   * @class
   */
  class Named extends Packet.of({ x: Field.uint8() }) {
    /**
     * Label for logs
     */
    public readonly label: string = 'named'
  }

  expect<unknown>(Packet.maker(Point)).toBeFunction()
  expect<unknown>(Packet.maker(Point)).toBe(Packet.maker(Point))
  expect<unknown>(Packet.maker(Named)).toBeNull()
})
