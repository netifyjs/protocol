import { describe, expect, test } from 'bun:test'

import { AuthParameter } from '../../../../src/photon/crypto/code/index.ts'
import { EncryptionData } from '../../../../src/photon/crypto/data/index.ts'
import { AuthErrorCode } from '../../../../src/photon/crypto/error/index.ts'
import { EncryptionMode } from '../../../../src/photon/crypto/mode/index.ts'
import { OnceGate } from '../../../../src/photon/crypto/once/gate/index.ts'
import { OnceReply } from '../../../../src/photon/crypto/once/reply/index.ts'
import { ConnectionProtocol } from '../../../../src/photon/crypto/protocol/index.ts'

describe('Photon authenticate once', (): void => {
  test('turns away clear requests and the closed GCM mode', (): void => {
    const gate = new OnceGate()
    const payload = {
      expectedProtocol: ConnectionProtocol.UDP,
      encryptionMode: EncryptionMode.PAYLOAD,
    }
    const gcm = { ...payload, encryptionMode: EncryptionMode.DATAGRAM_GCM }

    expect<(string | number | null | undefined)[]>([
      gate.refusal(payload, true)?.code ?? null,
      gate.refusal(payload, false)?.code,
      gate.refusal(payload, false)?.message,
      gate.refusal(gcm, true)?.code,
      gate.refusal(gcm, true)?.message,
    ]).toEqual([
      null,
      AuthErrorCode.INVALID_AUTHENTICATION,
      'AuthOnce can not be used over unsecure channel',
      AuthErrorCode.OPERATION_INVALID,
      'Requested encryption mode is not supported by server. RequestedMode=13',
    ])
    expect<number>(gate.encryption(payload).mode).toBe(EncryptionMode.PAYLOAD)
    expect<() => EncryptionData>((): EncryptionData =>
      gate.encryption(gcm),
    ).toThrow('Encryption mode is not supported')
  })

  test('builds the dictionary of each mode and checks one that comes back', (): void => {
    const payload = EncryptionData.payload()
    const datagram = EncryptionData.datagram()

    expect<number[][]>([
      [...payload.entries().keys()],
      [...datagram.entries().keys()],
      [...EncryptionData.randomised().entries().keys()],
    ]).toEqual([
      [0, 1],
      [0, 1, 2],
      [0, 1, 2],
    ])
    expect<number[]>([
      payload.encryptionSecret.length,
      datagram.authSecret?.length ?? 0,
    ]).toEqual([32, 32])
    expect<EncryptionData | null>(
      EncryptionData.parse(datagram.entries()),
    ).toEqual(datagram)
    expect<(string | null)[]>([
      EncryptionData.fault(new Map<number, unknown>([[0, 99]])),
      EncryptionData.fault(new Map<number, unknown>([[0, 0]])),
      EncryptionData.fault(
        new Map<number, unknown>([
          [0, 10],
          [1, new Uint8Array(32)],
        ]),
      ),
      EncryptionData.fault(
        new Map<number, unknown>([
          [0, 0],
          [1, new Uint8Array(16)],
        ]),
      ),
    ]).toEqual([
      'Unknown Encryption mode 99',
      'Encryption secret is missing',
      'Auth secret is missing',
      'Encryption secret is missing',
    ])
    expect<EncryptionData | null>(EncryptionData.generate(13)).toBeNull()
  })

  test('fills the response parameters of each server', (): void => {
    const encryptionData = EncryptionData.payload()
    const reply = OnceReply.nameServer({
      address: '127.0.0.1:5055',
      token: 'sealed',
      userId: 'player',
      encryptionData,
      data: null,
      nickname: 'Nick',
    })

    expect<[number, unknown][]>([...reply.parameters]).toEqual([
      [AuthParameter.ADDRESS, '127.0.0.1:5055'],
      [AuthParameter.TOKEN, 'sealed'],
      [AuthParameter.USER_ID, 'player'],
      [AuthParameter.ENCRYPTION_DATA, encryptionData.entries()],
      [AuthParameter.NICKNAME, 'Nick'],
    ])
    expect<[number, unknown][][]>([
      [...OnceReply.master('renewed').parameters],
      [...OnceReply.game().parameters],
    ]).toEqual([
      [
        [223, 0],
        [221, 'renewed'],
      ],
      [[223, 0]],
    ])
  })
})
