import { describe, expect, test } from 'bun:test'

import { ConnectionEncryption } from '../../../../src/photon/crypto/connection/index.ts'
import { EncryptionData } from '../../../../src/photon/crypto/data/index.ts'
import { AuthErrorCode } from '../../../../src/photon/crypto/error/index.ts'
import { PayloadCipher } from '../../../../src/photon/crypto/payload/index.ts'
import { ConnectionProtocol } from '../../../../src/photon/crypto/protocol/index.ts'

describe('Photon encryption from a token', (): void => {
  test('uses the first secret as the payload key except over TLS', (): void => {
    const data = EncryptionData.payload()
    const body = Buffer.from('join')
    const tcp = ConnectionEncryption.of(data, ConnectionProtocol.TCP, 3)
    const secure = ConnectionEncryption.of(
      data,
      ConnectionProtocol.WEB_SOCKET_SECURE,
      3,
    )

    expect<Uint8Array | undefined>(tcp.cipher?.encrypt(body)).toEqual(
      PayloadCipher.of(data.encryptionSecret).encrypt(body),
    )
    expect<unknown[]>([
      tcp.seal,
      tcp.refusal,
      secure.cipher,
      secure.refusal,
    ]).toEqual([null, null, null, null])
  })

  test('seals datagrams on UDP and refuses everything it cannot set up', (): void => {
    const data = EncryptionData.randomised()
    const udp = ConnectionEncryption.of(data, ConnectionProtocol.UDP, 4)
    const header = Buffer.from([0, 1, 1, 0, 0, 0, 2])
    const block = Buffer.from('block')
    const gcm = EncryptionData.parse(
      new Map<number, unknown>([
        [0, 13],
        [1, new Uint8Array(32)],
      ]),
    )

    expect<Uint8Array | null | undefined>(
      udp.seal?.open(Buffer.concat([header, udp.seal.seal(header, block)])),
    ).toEqual(block)
    expect<number | undefined>(udp.offsets?.values.length).toBe(4)
    expect<unknown>(
      ConnectionEncryption.of(
        EncryptionData.datagram(),
        ConnectionProtocol.UDP,
        4,
      ).offsets,
    ).toBeNull()
    expect<(string | number | undefined)[]>([
      ConnectionEncryption.of(data, ConnectionProtocol.TCP, 4).refusal?.message,
      ConnectionEncryption.of(null, ConnectionProtocol.UDP, 4).refusal?.message,
      ConnectionEncryption.of(gcm, ConnectionProtocol.UDP, 4).refusal?.message,
      ConnectionEncryption.of(gcm, ConnectionProtocol.UDP, 4).refusal?.code,
    ]).toEqual([
      'Udp encryption is used for non Udp protocol',
      'Encryption data are incomplete. ErrorMsg:expected encryption data not provided',
      'Encryption data are incomplete. ErrorMsg:Unknown Encryption mode 13',
      AuthErrorCode.INVALID_ENCRYPTION_PARAMETERS,
    ])
  })
})
