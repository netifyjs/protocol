import { createHash } from 'node:crypto'

import { describe, expect, test } from 'bun:test'

import { KeyExchange } from '../../../../src/photon/crypto/exchange/index.ts'
import { EncryptionMethod } from '../../../../src/photon/crypto/method/index.ts'
import { PayloadCipher } from '../../../../src/photon/crypto/payload/index.ts'

const prime = BigInt(`0x${Buffer.from(KeyExchange.PRIME).toString('hex')}`)

const power = (base: bigint, exponent: bigint): bigint => {
  let result = 1n
  let square = base % prime

  for (let bits = exponent; bits > 0n; bits >>= 1n) {
    if ((bits & 1n) === 1n) result = (result * square) % prime
    square = (square * square) % prime
  }

  return result
}

const bytes = (value: bigint): Uint8Array => {
  const digits = value.toString(16)

  return Buffer.from(digits.length % 2 === 0 ? digits : `0${digits}`, 'hex')
}

describe('Photon key exchange', (): void => {
  test('both sides of a random exchange end up with one key', (): void => {
    const client = KeyExchange.generate()
    const server = KeyExchange.generate()
    const padded = Buffer.concat([Buffer.from([0]), client.publicKey()])

    expect<number>(client.publicKey()[0] ?? 0).not.toBe(0)
    expect<Uint8Array>(server.secret(padded)).toEqual(
      client.secret(server.publicKey()),
    )

    const body = Buffer.from('authenticate')
    expect<Uint8Array>(
      client
        .cipher(server.publicKey())
        .decrypt(server.cipher(client.publicKey()).encrypt(body)),
    ).toEqual(body)
    expect<Uint8Array>(
      client
        .cipher(server.publicKey(), EncryptionMethod.MD5_ISO10126)
        .decrypt(
          server
            .cipher(client.publicKey(), EncryptionMethod.MD5_ISO10126)
            .encrypt(body),
        ),
    ).toEqual(body)
  })

  test('hashes the shared secret at its shortest length', (): void => {
    const first = 0x0123456789abcdef0123456789abcdef01234567n
    const second = 1033n
    const shared = power(power(22n, first), second)
    const client = KeyExchange.of(bytes(first))
    const server = KeyExchange.of(bytes(second))

    expect<Uint8Array>(client.publicKey()).toEqual(bytes(power(22n, first)))
    expect<Uint8Array>(server.publicKey()).toEqual(bytes(power(22n, second)))
    expect<number>(bytes(shared).length).toBe(95)
    expect<Uint8Array>(server.secret(client.publicKey())).toEqual(bytes(shared))

    const expected = PayloadCipher.of(
      createHash('sha256').update(bytes(shared)).digest(),
    )
    const body = Buffer.from('fixed vector')
    expect<Uint8Array>(server.cipher(client.publicKey()).encrypt(body)).toEqual(
      expected.encrypt(body),
    )
  })

  test('turns down public keys outside the group', (): void => {
    const server = KeyExchange.generate()

    for (const key of [0n, 1n, prime - 1n, prime, prime + 5n]) {
      expect<() => Uint8Array>((): Uint8Array =>
        server.secret(bytes(key)),
      ).toThrow('Public key is')
    }

    expect<() => Uint8Array>((): Uint8Array =>
      server.secret(new Uint8Array(0)),
    ).toThrow('Public key is too small')
    expect<() => KeyExchange>((): KeyExchange =>
      KeyExchange.of(Buffer.from([1])),
    ).toThrow('Exponent is out of range')
  })
})
