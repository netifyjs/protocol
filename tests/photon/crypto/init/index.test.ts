import { describe, expect, test } from 'bun:test'

import { BinaryInit } from '../../../../src/photon/crypto/init/binary/index.ts'
import { HttpInit } from '../../../../src/photon/crypto/init/http/index.ts'
import { SocketInit } from '../../../../src/photon/crypto/init/socket/index.ts'

describe('Photon init requests with a token', (): void => {
  test('reads the POST shaped init a client writes', (): void => {
    const body = Buffer.from([115, 0, 3, 97, 98, 99])
    const block = Buffer.concat([
      Buffer.from(
        'POST /?init=&app=my-app&clientversion=4.1.8.17&protocol=GpBinaryV18&sid=30&&IPv6 HTTP/1.1\r\n' +
          'Host: 127.0.0.1:5055\r\nContent-Length: 6\r\n\r\n',
      ),
      body,
    ])
    const init = HttpInit.parse(block)

    expect<boolean>(HttpInit.matches(block)).toBe(true)
    expect<(string | number | boolean | null)[]>([
      init.method,
      init.application(),
      init.clientVersion(),
      init.protocol(),
      init.sdk(),
      init.ipv6(),
      init.host(),
      init.query.get('init'),
      init.headers.get('content-length') ?? null,
    ]).toEqual([
      'POST',
      'my-app',
      '4.1.8.17',
      'GpBinaryV18',
      30,
      true,
      '127.0.0.1:5055',
      '',
      '6',
    ])
    expect<Uint8Array>(init.body).toEqual(body)
    expect<Uint8Array>(
      HttpInit.of({
        application: 'my-app',
        clientVersion: '4.1.8.17',
        protocol: 'GpBinaryV18',
        sdk: 30,
        ipv6: true,
        host: '127.0.0.1:5055',
        body,
      }).bytes(),
    ).toEqual(block)
    expect<() => HttpInit>((): HttpInit =>
      HttpInit.parse(block.subarray(0, block.length - 1)),
    ).toThrow('Init body is cut short')
    expect<() => HttpInit>((): HttpInit =>
      HttpInit.parse(Buffer.from('PUT / HTTP/1.1\r\n\r\n')),
    ).toThrow('Init request line is invalid')
  })

  test('reads and writes the version 3 init', (): void => {
    const init = BinaryInit.of({
      flags: 2,
      protocol: 18,
      version: Uint8Array.from([4, 1, 8, 17]),
      sdk: 30,
      application: '',
      token: Uint8Array.from([9, 9]),
      parameters: Uint8Array.from([1, 2, 3]),
    })
    const block = init.bytes()

    expect<number[]>([...block]).toEqual([
      0xf5, 0, 2, 18, 4, 1, 8, 17, 30, 0, 6, 77, 97, 115, 116, 101, 114, 0, 2,
      9, 9, 1, 2, 3,
    ])
    expect<BinaryInit>(BinaryInit.parse(block)).toEqual(init)
    expect<boolean[]>([init.ipv6(), init.encrypted()]).toEqual([true, false])
    expect<() => BinaryInit>((): BinaryInit =>
      BinaryInit.parse(block.subarray(0, 19)),
    ).toThrow('Init is cut short')
  })

  test('reads the query a client appends to its WebSocket path', (): void => {
    const target = '/?libversion=4.1.8.17&sid=30&app=my-app&IPv6&xInit='
    const init = SocketInit.parse(target)

    expect<SocketInit>(init).toEqual(
      new SocketInit('4.1.8.17', 30, 'my-app', true, true),
    )
    expect<string>(init.target()).toBe(target)
    expect<boolean>(SocketInit.parse('/?libversion=4.1.8.17&sid=30').init).toBe(
      false,
    )
  })
})
