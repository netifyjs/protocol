import { describe, expect, test } from 'bun:test'

import { PhotonValue } from '../../../../src/photon/binary/value/index.ts'
import { InitForm } from '../../../../src/photon/message/init/form/index.ts'
import { InitRequest } from '../../../../src/photon/message/init/request/index.ts'
import { Subprotocol } from '../../../../src/photon/websocket/subprotocol/index.ts'

/**
 * Spaced upper case hex
 * @param bytes what to print
 */
const hex = (bytes: Uint8Array | null): string =>
  [...(bytes ?? [])]
    .map<string>((byte: number): string =>
      byte.toString(16).padStart(2, '0').toUpperCase(),
    )
    .join(' ')

/**
 * What a parsed init carried
 * @param init how a client introduced itself
 */
const carried = (init: InitRequest): unknown[] => [
  init.form,
  init.protocol,
  init.application,
  init.clientVersion,
  init.sdk,
  init.ipv6,
  init.token,
]

describe('Photon init requests', (): void => {
  test('writes and reads the 41 byte block', (): void => {
    const init = InitRequest.classic({
      protocol: Subprotocol.GP_BINARY_V18,
      application: 'NameServer',
    })
    const historic = Uint8Array.from([
      ...[0xf3, 0x00, 0x01, 0x06, 0x01, 0x84, 0x00, 0x00, 0x07],
      ...Buffer.from('d7f49297-b86f-4fd1-8e6d-7e068415'),
    ])

    expect<string>(hex(init.bytes())).toBe(
      'F3 00 01 08 1E 41 08 11 00 4E 61 6D 65 53 65 72 76 65 72' +
        ' 00'.repeat(22),
    )
    expect<unknown[]>([
      carried(InitRequest.parse(init.bytes() ?? new Uint8Array(0))),
      carried(InitRequest.parse(historic)),
    ]).toEqual([
      [
        InitForm.CLASSIC,
        Subprotocol.GP_BINARY_V18,
        'NameServer',
        '4.1.8.17',
        30,
        false,
        null,
      ],
      [
        InitForm.CLASSIC,
        Subprotocol.GP_BINARY_V16,
        'd7f49297-b86f-4fd1-8e6d-7e068415',
        '0.4.0.0',
        1,
        true,
        null,
      ],
    ])
  })

  test('reads the token out of the text form and the version 3 block', (): void => {
    const posted = InitRequest.tokened({
      protocol: Subprotocol.GP_BINARY_V18,
      application: 'my-app',
      ipv6: true,
      host: 'master.example.com:4530',
      token: PhotonValue.string('sealed'),
    })
    const third = InitRequest.binary({
      protocol: Subprotocol.GP_BINARY_V16,
      application: '',
      token: PhotonValue.bytes(Uint8Array.of(1, 2, 3)),
      custom: PhotonValue.string('hello'),
    })
    const text = Buffer.from(posted.bytes() ?? []).toString('latin1')
    const read = InitRequest.parse(third.bytes() ?? new Uint8Array(0))

    expect<boolean>(
      text.startsWith(
        'POST /?init=&app=my-app&clientversion=4.1.8.17' +
          '&protocol=GpBinaryV18&sid=30&&IPv6 HTTP/1.1\r\n' +
          'Host: master.example.com:4530\r\nContent-Length: ',
      ),
    ).toBe(true)
    expect<unknown[]>([
      carried(InitRequest.parse(posted.bytes() ?? new Uint8Array(0))),
      carried(read),
      read.custom,
    ]).toEqual([
      [
        InitForm.HTTP,
        Subprotocol.GP_BINARY_V18,
        'my-app',
        '4.1.8.17',
        30,
        true,
        PhotonValue.string('sealed'),
      ],
      [
        InitForm.BINARY,
        Subprotocol.GP_BINARY_V16,
        'Master',
        '4.1.8.17',
        30,
        false,
        PhotonValue.bytes(Uint8Array.of(1, 2, 3)),
      ],
      PhotonValue.string('hello'),
    ])
  })

  test('refuses blocks it cannot read', (): void => {
    const unknown = Uint8Array.from({ length: 41 }, (_: unknown, at: number) =>
      at === 0 ? 0xf3 : at === 2 ? 1 : at === 3 ? 7 : 0,
    )

    expect<unknown[]>([
      InitRequest.matches(Uint8Array.of(0xf3, 0x02, 230)),
      InitRequest.matches(Uint8Array.of(0xf5)),
    ]).toEqual([false, true])
    expect((): InitRequest => InitRequest.parse(unknown)).toThrow(
      'Protocol version is unknown',
    )
    expect((): InitRequest =>
      InitRequest.parse(Uint8Array.of(0xf3, 0, 1, 8)),
    ).toThrow('Init is cut short')
    expect((): InitRequest =>
      InitRequest.parse(Buffer.from('POST /?init=&app=x HTTP/1.1\r\n\r\n')),
    ).toThrow('Protocol version is unknown')
  })
})
