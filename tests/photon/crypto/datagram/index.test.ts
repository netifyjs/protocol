import { createHmac, randomBytes } from 'node:crypto'

import { describe, expect, test } from 'bun:test'

import { HmacDatagramSeal } from '../../../../src/photon/crypto/datagram/index.ts'

describe('Photon datagram seal', (): void => {
  test('lays a datagram out as vector, ciphertext and MAC', (): void => {
    const authSecret = randomBytes(32)
    const seal = new HmacDatagramSeal(randomBytes(32), authSecret)
    const header = Buffer.from([0x12, 0x34, 1, 9, 8, 7, 6])
    const block = Buffer.from([
      2, 0, 0, 0, 5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ])
    const datagram = Buffer.concat([header, seal.seal(header, block)])

    expect<number>(datagram.length).toBe(7 + 16 + 32 + 32)
    expect<Uint8Array>(datagram.subarray(-32)).toEqual(
      createHmac('sha256', authSecret)
        .update(datagram.subarray(0, -32))
        .digest(),
    )
    expect<Uint8Array | null>(seal.open(datagram)).toEqual(block)
    expect<Uint8Array>(seal.seal(header, block)).not.toEqual(
      datagram.subarray(7),
    )
  })

  test('drops datagrams that were changed, cut or sealed with other keys', (): void => {
    const seal = new HmacDatagramSeal(randomBytes(32), randomBytes(32))
    const header = Buffer.from([0, 1, 1, 0, 0, 0, 42])
    const datagram = Buffer.concat([
      header,
      seal.seal(header, Buffer.from('commands')),
    ])

    for (const index of [0, 6, 7, 23, datagram.length - 1]) {
      const changed = Buffer.from(datagram)
      changed[index] = (changed[index] ?? 0) ^ 1
      expect<Uint8Array | null>(seal.open(changed)).toBeNull()
    }

    expect<Uint8Array | null>(seal.open(datagram.subarray(0, 40))).toBeNull()
    expect<Uint8Array | null>(
      new HmacDatagramSeal(randomBytes(32), randomBytes(32)).open(datagram),
    ).toBeNull()
    expect<() => HmacDatagramSeal>(
      (): HmacDatagramSeal =>
        new HmacDatagramSeal(randomBytes(32), randomBytes(8)),
    ).toThrow('Secret is the wrong length')
  })
})
