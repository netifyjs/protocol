import { describe, expect, test } from 'bun:test'

import { EncryptionData } from '../../../../src/photon/crypto/data/index.ts'
import { AuthErrorCode } from '../../../../src/photon/crypto/error/index.ts'
import { TokenAuthority } from '../../../../src/photon/crypto/token/authority/index.ts'
import type { AuthToken } from '../../../../src/photon/crypto/token/record/index.ts'
import { SealedTokenCodec } from '../../../../src/photon/crypto/token/sealed/index.ts'

describe('Photon authentication tokens', (): void => {
  test('carries every field through the sealed text', (): void => {
    const codec = new SealedTokenCodec('token key', 'hmac key')
    const authority = new TokenAuthority(
      codec,
      'NS:test',
      1800,
      (): number => 1000,
    )
    const token = authority.issue({
      applicationId: 'app',
      applicationVersion: '1.0_2.40',
      userId: 'player',
      authCookie: { level: 7, blob: Uint8Array.from([1, 2, 3]) },
      flags: 5,
      encryptionData: EncryptionData.randomised(),
      finalExpireAt: 9_000_000,
      customAuthProvider: 2,
      noTokenAuthOnMaster: true,
    })
    const text = authority.seal(token, false)
    const bytes = Buffer.from(text, 'base64')

    expect<number>(token.expireAt).toBe(1_801_000)
    expect<number[]>([bytes[0] ?? 0, (bytes.length - 49) % 16]).toEqual([2, 0])
    expect<AuthToken | null>(authority.verify(text).token).toEqual(token)
    expect<AuthToken | null>(codec.openBytes(codec.sealBytes(token))).toEqual(
      token,
    )
    expect<string>(authority.seal(token, false)).not.toBe(text)
  })

  test('refuses tokens that were changed, forged, expired or left out', (): void => {
    let now = 0
    const codec = new SealedTokenCodec('token key', 'hmac key')
    const authority = new TokenAuthority(
      codec,
      'MS:test',
      60,
      (): number => now,
    )
    const text = authority.seal(authority.issue({ userId: 'player' }), false)

    for (const index of [0, 1, 20, 40]) {
      const changed = Buffer.from(text, 'base64')
      changed[index] = (changed[index] ?? 0) ^ 1
      expect<AuthToken | null>(
        codec.open(changed.toString('base64')),
      ).toBeNull()
    }

    expect<AuthToken | null>(
      new SealedTokenCodec('token key', 'other key').open(text),
    ).toBeNull()
    expect<number[]>([
      authority.verify('not a token').refusal?.code ?? 0,
      authority.verify(null).refusal?.code ?? 0,
      authority.admit('').refusal?.code ?? 0,
    ]).toEqual([
      AuthErrorCode.INVALID_AUTHENTICATION,
      AuthErrorCode.INVALID_AUTHENTICATION,
      AuthErrorCode.INVALID_AUTHENTICATION,
    ])

    now = 60_001
    expect<(string | number | undefined)[]>([
      authority.verify(text).refusal?.code,
      authority.verify(text).refusal?.message,
      authority.admit(text).refusal?.code,
    ]).toEqual([
      AuthErrorCode.AUTHENTICATION_TOKEN_EXPIRED,
      'Authentication token expired',
      AuthErrorCode.INVALID_AUTHENTICATION,
    ])
  })

  test('renews up to the final expiry and tells a Game Server to resend', (): void => {
    let now = 0
    const authority = new TokenAuthority(
      new SealedTokenCodec('token key', 'hmac key'),
      'GS:test',
      90,
      (): number => now,
    )
    const open = authority.issue({ userId: 'player' })
    const capped = authority.issue({ userId: 'player', finalExpireAt: 100_000 })

    now = 50_000
    expect<boolean[]>([authority.stale(open), authority.stale(capped)]).toEqual(
      [false, false],
    )
    expect<number[]>([
      authority.renew(open).expireAt,
      authority.renew(capped).expireAt,
      authority.verify(authority.seal(capped, true)).token?.expireAt ?? 0,
    ]).toEqual([140_000, 100_000, 100_000])

    now = 60_000
    expect<boolean[]>([
      authority.stale(open),
      authority.sameSession(open, authority.renew(open)),
      authority.sameSession(open, capped),
    ]).toEqual([true, true, false])
  })
})
