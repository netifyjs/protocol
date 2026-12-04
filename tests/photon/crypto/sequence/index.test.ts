import { describe, expect, test } from 'bun:test'

import { EncryptionData } from '../../../../src/photon/crypto/data/index.ts'
import { SequenceOffsets } from '../../../../src/photon/crypto/sequence/index.ts'

describe('Photon sequence offsets', (): void => {
  test('takes one secret byte per channel and wraps around the secret', (): void => {
    const secret = Uint8Array.from([200, 7, 255])
    const added = SequenceOffsets.added(secret, 5)
    const assigned = SequenceOffsets.assigned(secret, 5)

    expect<readonly number[]>(added.values).toEqual([200, 7, 255, 200, 7])
    expect<number[]>([added.apply(1, 3), added.apply(2, 0)]).toEqual([10, 255])
    expect<number[]>([assigned.apply(1, 3), assigned.apply(4, 9)]).toEqual([
      7, 7,
    ])
    expect<() => number>((): number => added.apply(5, 0)).toThrow(
      'Channel is out of range',
    )
  })

  test('shifts only the modes with random sequence numbers', (): void => {
    const randomised = EncryptionData.randomised()
    const offsets = SequenceOffsets.of(randomised, 3)

    expect<SequenceOffsets | null>(
      SequenceOffsets.of(EncryptionData.datagram(), 3),
    ).toBeNull()
    expect<SequenceOffsets | null>(
      SequenceOffsets.of(EncryptionData.payload(), 3),
    ).toBeNull()
    expect<boolean | undefined>(offsets?.additive).toBe(false)
    expect<readonly number[] | undefined>(offsets?.values).toEqual([
      ...randomised.encryptionSecret.subarray(0, 3),
    ])
  })
})
