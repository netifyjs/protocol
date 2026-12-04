import { describe, expect, test } from 'bun:test'

import { PayloadCipher } from '../../../../src/photon/crypto/payload/index.ts'

describe('Photon payload cipher', (): void => {
  test('matches the AES-256 reference block and reads its own output', (): void => {
    const key = Uint8Array.from(
      { length: 32 },
      (_: unknown, index: number): number => index,
    )
    const cipher = PayloadCipher.issued(key)
    const block = Buffer.from('00112233445566778899aabbccddeeff', 'hex')
    const sealed = cipher.encrypt(block)

    expect<string>(Buffer.from(sealed).toString('hex')).toStartWith(
      '8ea2b7ca516745bfeafc49904b496089',
    )
    expect<number>(sealed.length).toBe(32)
    expect<Uint8Array>(cipher.decrypt(sealed)).toEqual(block)
    expect<Uint8Array>(cipher.encrypt(block)).toEqual(sealed)
    expect<() => Uint8Array>((): Uint8Array =>
      cipher.decrypt(sealed.subarray(0, 20)),
    ).toThrow('Decryption failed')
    expect<() => PayloadCipher>((): PayloadCipher =>
      PayloadCipher.of(new Uint8Array(16)),
    ).toThrow('Key is the wrong length')
  })

  test('encrypts everything after the message header and sets the flag', (): void => {
    const cipher = PayloadCipher.exchanged(Buffer.from('shared secret'))
    const message = Buffer.from([0xf3, 0x02, 230, 0, 1, 2, 3])
    const sealed = cipher.seal(message)

    expect<number[]>([...sealed.subarray(0, 2)]).toEqual([0xf3, 0x82])
    expect<number>(sealed.length).toBe(18)
    expect<Uint8Array>(sealed.subarray(2)).toEqual(
      cipher.encrypt(message.subarray(2)),
    )
    expect<Uint8Array>(cipher.open(sealed)).toEqual(message)
    expect<Uint8Array>(cipher.open(message)).toBe(message)
  })
})
