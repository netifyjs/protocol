import { describe, expect, test } from 'bun:test'

import { ByteBuf, DecoderError, EncoderError } from '@netifyjs/netify'

import {
  type BinaryProtocol,
  BinaryProtocolFactory,
  CustomTypes,
  EventData,
  Kind,
  OperationRequest,
  OperationResponse,
  ParameterTable,
  PhotonDictionary,
  PhotonHashtable,
  PhotonValue,
  Protocol16,
  Protocol18,
  Shape,
} from '../../../src/photon/binary/index.ts'

/**
 * Protocol 1.6
 */
const v16 = new Protocol16()

/**
 * Protocol 1.8
 */
const v18 = new Protocol18()

/**
 * Bytes from spaced hex
 * @param text hex pairs with spaces between them
 */
const bytes = (text: string): Uint8Array =>
  Uint8Array.from(
    text.split(' ').filter((pair: string): boolean => pair !== ''),
    (pair: string): number => Number.parseInt(pair, 16),
  )

/**
 * Spaced upper case hex of whatever a buffer holds
 * @param buffer what was written
 */
const hex = (buffer: ByteBuf): string =>
  [...buffer.readBytes(buffer.readableBytes)]
    .map<string>((byte: number): string =>
      byte.toString(16).padStart(2, '0').toUpperCase(),
    )
    .join(' ')

/**
 * A typed value as hex
 * @param protocol version to write with
 * @param value what to write
 */
const write = (protocol: BinaryProtocol, value: PhotonValue): string => {
  const buffer = ByteBuf.allocate(64)
  protocol.writeValue(value, buffer)

  return hex(buffer)
}

/**
 * The typed value some hex holds
 * @param protocol version to read with
 * @param text hex pairs with spaces between them
 */
const read = (protocol: BinaryProtocol, text: string): PhotonValue => {
  const buffer = ByteBuf.wrap(bytes(text))
  const value = protocol.readValue(buffer)
  expect<number>(buffer.readableBytes).toBe(0)

  return value
}

/**
 * Checks that values write to the given hex and read back to the same bytes
 * @param protocol version under test
 * @param cases values with the hex they must produce
 */
const pin = (
  protocol: BinaryProtocol,
  cases: readonly (readonly [PhotonValue, string])[],
): void => {
  for (const [value, text] of cases) {
    expect<string>(write(protocol, value)).toBe(text)
    expect<string>(write(protocol, read(protocol, text))).toBe(text)
  }
}

/**
 * A request with the two parameters the reference vectors use
 */
const parameters = (): ParameterTable =>
  ParameterTable.of()
    .set(0, PhotonValue.int(2))
    .set(4, PhotonValue.string('abc'))

/**
 * One value of every type that has the same form in both versions
 */
const everything = (): PhotonValue => {
  const table = PhotonHashtable.of()
  const put = (name: string, value: PhotonValue): void => {
    table.set(PhotonValue.string(name), value)
  }

  put('null', PhotonValue.null())
  put(
    'bools',
    PhotonValue.objects(
      [true, false].map<PhotonValue>((item: boolean): PhotonValue =>
        PhotonValue.bool(item),
      ),
    ),
  )
  put(
    'bytes',
    PhotonValue.objects(
      [0, 7, 255].map<PhotonValue>((item: number): PhotonValue =>
        PhotonValue.byte(item),
      ),
    ),
  )
  put(
    'shorts',
    PhotonValue.objects(
      [0, 12_345, -32_768].map<PhotonValue>((item: number): PhotonValue =>
        PhotonValue.short(item),
      ),
    ),
  )
  put(
    'ints',
    PhotonValue.objects(
      [
        0, 5, -5, 255, 256, -255, -256, 65_535, 65_536, -65_535, -65_536,
        2_147_483_647, -2_147_483_648,
      ].map<PhotonValue>((item: number): PhotonValue => PhotonValue.int(item)),
    ),
  )
  put(
    'longs',
    PhotonValue.objects(
      [
        0n,
        255n,
        -255n,
        65_535n,
        -65_535n,
        65_536n,
        2n ** 40n,
        2n ** 63n - 1n,
        -(2n ** 63n),
      ].map<PhotonValue>((item: bigint): PhotonValue => PhotonValue.long(item)),
    ),
  )
  put(
    'floats',
    PhotonValue.objects(
      [0, 1.5, -123.5].map<PhotonValue>((item: number): PhotonValue =>
        PhotonValue.float(item),
      ),
    ),
  )
  put(
    'doubles',
    PhotonValue.objects(
      [0, Math.PI].map<PhotonValue>((item: number): PhotonValue =>
        PhotonValue.double(item),
      ),
    ),
  )
  put(
    'strings',
    PhotonValue.objects(
      ['', 'héllo ✓'].map<PhotonValue>((item: string): PhotonValue =>
        PhotonValue.string(item),
      ),
    ),
  )
  put('raw', PhotonValue.bytes(Uint8Array.of(1, 2, 255)))
  put('none', PhotonValue.bytes(new Uint8Array(0)))
  put(
    'bool[]',
    PhotonValue.array(Shape.bool(), [
      true,
      false,
      true,
      true,
      false,
      false,
      false,
      false,
      true,
    ]),
  )
  put('short[]', PhotonValue.array(Shape.short(), [1, -2]))
  put('int[]', PhotonValue.array(Shape.int(), [1, -1, 300, 70_000]))
  put('long[]', PhotonValue.array(Shape.long(), [1n, -(2n ** 50n)]))
  put('float[]', PhotonValue.array(Shape.float(), [0.5, -2]))
  put('double[]', PhotonValue.array(Shape.double(), [0.1]))
  put('string[]', PhotonValue.array(Shape.string(), ['a', '']))
  put('empty[]', PhotonValue.array(Shape.int(), []))
  put('int[][]', PhotonValue.array(Shape.array(Shape.int()), [[1, 2], [3], []]))
  put(
    'int[][][]',
    PhotonValue.array(Shape.array(Shape.array(Shape.int())), [[[1], [2, 3]]]),
  )
  put(
    'byte[][]',
    PhotonValue.array(Shape.bytes(), [Uint8Array.of(1), Uint8Array.of(2, 3)]),
  )
  put(
    'object[][]',
    PhotonValue.array(Shape.array(Shape.any()), [
      [PhotonValue.int(1), PhotonValue.null()],
    ]),
  )
  put('nothing[][]', PhotonValue.array(Shape.array(Shape.unknown()), []))
  put(
    'hashtable[]',
    PhotonValue.array(Shape.hashtable(), [
      PhotonHashtable.of().set(PhotonValue.byte(255), PhotonValue.string('a')),
      PhotonHashtable.of(),
    ]),
  )
  put(
    'dictionary',
    PhotonValue.dictionary(
      PhotonDictionary.of(Shape.string(), Shape.int()).set('a', 1).set('b', -7),
    ),
  )
  put(
    'loose',
    PhotonValue.dictionary(
      PhotonDictionary.of(Shape.int(), Shape.any())
        .set(1, PhotonValue.string('x'))
        .set(2, PhotonValue.array(Shape.int(), [4])),
    ),
  )
  put(
    'tables',
    PhotonValue.dictionary(
      PhotonDictionary.of(Shape.byte(), Shape.hashtable()).set(
        3,
        PhotonHashtable.of().set(PhotonValue.int(1), PhotonValue.long(2)),
      ),
    ),
  )
  put(
    'dictionary[]',
    PhotonValue.array(Shape.dictionary(Shape.byte(), Shape.string()), [
      PhotonDictionary.of(Shape.byte(), Shape.string()).set(1, 'one'),
      PhotonDictionary.of(Shape.byte(), Shape.string()),
    ]),
  )
  put('vector', CustomTypes.vector3(1, 2, 3))
  put('custom', PhotonValue.custom(200, Uint8Array.of(0xaa, 0xbb)))
  put(
    'custom[]',
    PhotonValue.array(Shape.custom(86), [
      new Uint8Array(12),
      Uint8Array.of(1, 2, 3),
    ]),
  )
  put('request', PhotonValue.request(OperationRequest.of(123, parameters())))
  put(
    'response',
    PhotonValue.response(OperationResponse.of(123, -3, 'no', parameters())),
  )
  put('event', PhotonValue.event(EventData.of(20, parameters())))
  table.set(PhotonValue.byte(248), PhotonValue.int(248))
  table.set(PhotonValue.int(248), PhotonValue.byte(248))

  return PhotonValue.hashtable(table)
}

describe('GpBinary serialisation', (): void => {
  test('protocol 1.6 matches the reference bytes', (): void => {
    pin(v16, [
      [PhotonValue.null(), '2A'],
      [PhotonValue.bool(true), '6F 01'],
      [PhotonValue.byte(133), '62 85'],
      [PhotonValue.short(12_457), '6B 30 A9'],
      [PhotonValue.int(1324), '69 00 00 05 2C'],
      [PhotonValue.long(123_456_789_753_951n), '6C 00 00 70 48 86 19 30 5F'],
      [PhotonValue.float(1.25), '66 3F A0 00 00'],
      [PhotonValue.double(12.25), '64 40 28 80 00 00 00 00 00'],
      [
        PhotonValue.string('Hello World!'),
        '73 00 0C 48 65 6C 6C 6F 20 57 6F 72 6C 64 21',
      ],
      [PhotonValue.string(''), '73 00 00'],
      [PhotonValue.bytes(Uint8Array.of(3, 4, 0)), '78 00 00 00 03 03 04 00'],
      [
        PhotonValue.array(Shape.int(), [1, 2]),
        '79 00 02 69 00 00 00 01 00 00 00 02',
      ],
      [PhotonValue.array(Shape.string(), ['a']), '79 00 01 73 00 01 61'],
      [
        PhotonValue.array(Shape.array(Shape.float()), [
          [1, 2],
          [5.099_999_904_632_568, -6],
        ]),
        '79 00 02 79 00 02 66 3F 80 00 00 40 00 00 00 00 02 66 40 A3 33 33 C0 C0 00 00',
      ],
      [
        PhotonValue.objects([
          PhotonValue.int(1),
          PhotonValue.string('A'),
          PhotonValue.dictionary(
            PhotonDictionary.of(Shape.string(), Shape.string()).set(
              'abc',
              'def',
            ),
          ),
        ]),
        '7A 00 03 69 00 00 00 01 73 00 01 41 44 73 73 00 01 00 03 61 62 63 00 03 64 65 66',
      ],
      [
        PhotonValue.hashtable(
          PhotonHashtable.of()
            .set(PhotonValue.int(4), PhotonValue.float(2.299_999_952_316_284))
            .set(PhotonValue.string('a'), PhotonValue.int(2)),
        ),
        '68 00 02 69 00 00 00 04 66 40 13 33 33 73 00 01 61 69 00 00 00 02',
      ],
      [
        PhotonValue.dictionary(
          PhotonDictionary.of(Shape.string(), Shape.int()).set('a', 1),
        ),
        '44 73 69 00 01 00 01 61 00 00 00 01',
      ],
      [
        PhotonValue.dictionary(
          PhotonDictionary.of(Shape.string(), Shape.any())
            .set('2', PhotonValue.string('5'))
            .set('3', PhotonValue.int(2))
            .set('5', PhotonValue.short(5))
            .set(
              '6',
              PhotonValue.dictionary(
                PhotonDictionary.of(Shape.byte(), Shape.any()).set(
                  20,
                  PhotonValue.string('-20'),
                ),
              ),
            ),
        ),
        '44 73 00 00 04 00 01 32 73 00 01 35 00 01 33 69 00 00 00 02 00 01 35 6B 00 05 00 01 36 44 62 00 00 01 14 73 00 03 2D 32 30',
      ],
      [
        PhotonValue.array(Shape.dictionary(Shape.string(), Shape.string()), [
          PhotonDictionary.of(Shape.string(), Shape.string()).set('abc', 'def'),
          PhotonDictionary.of(Shape.string(), Shape.string()).set('5+5', '10'),
        ]),
        '79 00 02 44 73 73 00 01 00 03 61 62 63 00 03 64 65 66 00 01 00 03 35 2B 35 00 02 31 30',
      ],
      [
        CustomTypes.vector3(1, 2, 3),
        '63 56 00 0C 3F 80 00 00 40 00 00 00 40 40 00 00',
      ],
      [
        PhotonValue.request(OperationRequest.of(123, parameters())),
        '71 7B 00 02 00 69 00 00 00 02 04 73 00 03 61 62 63',
      ],
      [
        PhotonValue.response(OperationResponse.of(123, 82, null, parameters())),
        '70 7B 00 52 2A 00 02 00 69 00 00 00 02 04 73 00 03 61 62 63',
      ],
      [
        PhotonValue.response(OperationResponse.failure(123, 82, 'Good Job!')),
        '70 7B 00 52 73 00 09 47 6F 6F 64 20 4A 6F 62 21 00 00',
      ],
      [PhotonValue.event(EventData.of(20)), '65 14 00 00'],
    ])

    const response = ByteBuf.allocate(16)
    v16.writeResponse(OperationResponse.success(230), response)
    expect<string>(hex(response)).toBe('E6 00 00 2A 00 00')

    const event = ByteBuf.allocate(16)
    v16.writeEvent(
      EventData.of(
        255,
        ParameterTable.of().set(EventData.senderKey, PhotonValue.int(1)),
      ),
      event,
    )
    expect<string>(hex(event)).toBe('FF 00 01 FE 69 00 00 00 01')

    const read16 = v16.readEvent(
      ByteBuf.wrap(bytes('FF 00 01 FE 69 00 00 00 01')),
    )
    expect<number>(read16.code).toBe(255)
    expect<number | undefined>(read16.parameters.get(254)?.kind).toBe(Kind.INT)
  })

  test('protocol 1.6 reads the forms its writer never picks', (): void => {
    const legacy: readonly (readonly [string, string])[] = [
      ['61 00 01 00 01 61', '79 00 01 73 00 01 61'],
      [
        '61 00 04 00 05 48 65 6C 6C 6F 00 05 57 6F 72 6C 64 00 01 21 00 00',
        '79 00 04 73 00 05 48 65 6C 6C 6F 00 05 57 6F 72 6C 64 00 01 21 00 00',
      ],
      [
        '6E 00 00 00 02 00 00 00 01 00 00 00 02',
        '79 00 02 69 00 00 00 01 00 00 00 02',
      ],
      ['79 00 03 62 01 02 03', '78 00 00 00 03 01 02 03'],
      ['79 00 02 2A', '7A 00 02 2A 2A'],
      ['00', '2A'],
      ['44 2A 2A 00 01 62 05 6F 00', '44 00 00 00 01 62 05 6F 00'],
      ['68 00 02 2A 62 01 62 02 2A', '68 00 01 62 02 2A'],
    ]

    for (const [given, rewritten] of legacy) {
      expect<string>(write(v16, read(v16, given))).toBe(rewritten)
    }
  })

  test('protocol 1.8 matches the reference bytes', (): void => {
    pin(v18, [
      [PhotonValue.null(), '08'],
      [PhotonValue.bool(true), '1C'],
      [PhotonValue.bool(false), '1B'],
      [PhotonValue.byte(0), '22'],
      [PhotonValue.byte(7), '03 07'],
      [PhotonValue.short(0), '1D'],
      [PhotonValue.short(12_345), '04 39 30'],
      [PhotonValue.int(0), '1E'],
      [PhotonValue.int(5), '0B 05'],
      [PhotonValue.int(300), '0D 2C 01'],
      [PhotonValue.int(-1), '0C 01'],
      [PhotonValue.int(-300), '0E 2C 01'],
      [PhotonValue.int(70_000), '09 E0 C5 08'],
      [PhotonValue.int(-70_000), '09 DF C5 08'],
      [PhotonValue.int(8192), '0D 00 20'],
      [PhotonValue.long(0), '1F'],
      [PhotonValue.long(255), '0F FF'],
      [PhotonValue.long(-255), '10 FF'],
      [PhotonValue.long(256), '11 00 01'],
      [PhotonValue.long(-65_535), '12 FF FF'],
      [PhotonValue.long(70_000), '0A E0 C5 08'],
      [PhotonValue.float(123.5), '05 00 00 F7 42'],
      [PhotonValue.float(0), '05 00 00 00 00'],
      [PhotonValue.double(1), '06 00 00 00 00 00 00 F0 3F'],
      [PhotonValue.string('abc'), '07 03 61 62 63'],
      [PhotonValue.bytes(Uint8Array.of(1, 2, 3)), '43 03 01 02 03'],
      [PhotonValue.array(Shape.int(), [1, -1, 300]), '49 03 02 01 D8 04'],
      [
        PhotonValue.array(Shape.bool(), [
          true,
          false,
          true,
          true,
          false,
          false,
          false,
          false,
          true,
          true,
        ]),
        '42 0A 0D 03',
      ],
      [
        PhotonValue.array(Shape.array(Shape.int()), [[1, 2], [3]]),
        '40 02 49 02 02 04 49 01 06',
      ],
      [
        PhotonValue.objects([
          PhotonValue.int(1),
          PhotonValue.string('a'),
          PhotonValue.null(),
        ]),
        '17 03 0B 01 07 01 61 08',
      ],
      [
        PhotonValue.hashtable(
          PhotonHashtable.of()
            .set(PhotonValue.byte(255), PhotonValue.string('a'))
            .set(PhotonValue.string('k'), PhotonValue.int(1)),
        ),
        '15 02 03 FF 07 01 61 07 01 6B 0B 01',
      ],
      [
        PhotonValue.dictionary(
          PhotonDictionary.of(Shape.string(), Shape.int()).set('a', 1),
        ),
        '14 07 09 01 01 61 02',
      ],
      [
        PhotonValue.dictionary(
          PhotonDictionary.of(Shape.string(), Shape.any()).set(
            'a',
            PhotonValue.int(1),
          ),
        ),
        '14 07 00 01 01 61 0B 01',
      ],
      [
        PhotonValue.dictionary(
          PhotonDictionary.of(
            Shape.string(),
            Shape.dictionary(Shape.byte(), Shape.string()),
          ).set(
            'a',
            PhotonDictionary.of(Shape.byte(), Shape.string()).set(2, 'b'),
          ),
        ),
        '14 07 14 03 07 01 01 61 03 07 01 02 01 62',
      ],
      [
        PhotonValue.dictionary(
          PhotonDictionary.of(
            Shape.string(),
            Shape.array(Shape.array(Shape.int())),
          ).set('a', [[1]]),
        ),
        '14 07 40 49 01 01 61 40 01 49 01 02',
      ],
      [
        PhotonValue.dictionary(
          PhotonDictionary.of(Shape.int(), Shape.array(Shape.any())).set(1, [
            PhotonValue.null(),
          ]),
        ),
        '14 09 17 01 02 01 08',
      ],
      [
        PhotonValue.array(Shape.dictionary(Shape.string(), Shape.bool()), [
          PhotonDictionary.of(Shape.string(), Shape.bool()).set('a', true),
        ]),
        '54 07 02 01 01 01 61 01',
      ],
      [
        CustomTypes.vector3(1, 2, 3),
        'D6 0C 3F 80 00 00 40 00 00 00 40 40 00 00',
      ],
      [PhotonValue.custom(200, Uint8Array.of(0xaa, 0xbb)), '13 C8 02 AA BB'],
      [
        PhotonValue.array(Shape.custom(86), [
          Uint8Array.of(1),
          Uint8Array.of(),
        ]),
        '53 02 56 01 01 00',
      ],
      [
        PhotonValue.request(OperationRequest.of(123, parameters())),
        '18 7B 02 00 0B 02 04 07 03 61 62 63',
      ],
    ])

    const plain = ByteBuf.allocate(16)
    v18.writeResponse(OperationResponse.success(230), plain)
    expect<string>(hex(plain)).toBe('E6 00 00 08 00')

    const failed = ByteBuf.allocate(16)
    v18.writeResponse(OperationResponse.failure(230, 32_767, 'hi'), failed)
    expect<string>(hex(failed)).toBe('E6 FF 7F 07 02 68 69 00')
    expect<OperationResponse>(
      v18.readResponse(ByteBuf.wrap(bytes('E6 FF 7F 07 02 68 69 00'))),
    ).toEqual(OperationResponse.failure(230, 32_767, 'hi'))

    const event = ByteBuf.allocate(16)
    v18.writeEvent(
      EventData.of(
        255,
        ParameterTable.of()
          .set(EventData.senderKey, PhotonValue.int(1))
          .set(249, PhotonValue.hashtable(PhotonHashtable.of())),
      ),
      event,
    )
    expect<string>(hex(event)).toBe('FF 02 FE 0B 01 F9 15 00')
  })

  test('protocol 1.8 reads the forms its writer never picks', (): void => {
    const tolerated: readonly (readonly [string, string])[] = [
      ['09 80 80 01', '0D 00 20'],
      ['09 81 80 01', '0E 01 20'],
      ['02 01', '1C'],
      ['02 00', '1B'],
      ['20', '05 00 00 00 00'],
      ['21', '06 00 00 00 00 00 00 00 00'],
      ['09 00', '1E'],
      ['0A 0A', '0F 05'],
      ['03 00', '22'],
      ['04 00 00', '1D'],
      ['13 05 01 AA', '85 01 AA'],
      ['E4 00', '13 64 00'],
      ['07 81 80 00 61', '07 01 61'],
      ['14 0B 07 01 05 01 61', '14 09 07 01 0A 01 61'],
      ['14 1E 12 01 2C 01', '14 09 0A 01 00 D7 04'],
      ['15 02 08 0B 01 0B 02 08', '15 01 0B 02 08'],
      ['40 00', '40 00'],
    ]

    for (const [given, rewritten] of tolerated) {
      expect<string>(write(v18, read(v18, given))).toBe(rewritten)
    }

    expect<number | null>(read(v18, '09 81 80 01').integer()).toBe(-8193)
    expect<string | null>(
      v18.readResponse(ByteBuf.wrap(bytes('E6 00 00 0B 05 00'))).debugMessage,
    ).toBeNull()
    expect<string | null>(
      v18.readDisconnect(ByteBuf.wrap(bytes('07 00 07 02 68 69 00')))
        .debugMessage,
    ).toBe('hi')
  })

  test('every type survives a trip through either version and across both', (): void => {
    const value = everything()
    const first16 = write(v16, value)
    const first18 = write(v18, value)

    expect<string>(write(v16, read(v16, first16))).toBe(first16)
    expect<string>(write(v18, read(v18, first18))).toBe(first18)
    expect<string>(write(v18, read(v16, first16))).toBe(first18)
    expect<string>(write(v16, read(v18, first18))).toBe(first16)
    expect<PhotonValue>(read(v16, write(v16, read(v18, first18)))).toEqual(
      read(v18, first18),
    )

    const relayed = read(v18, write(v18, read(v16, first16))).table()
    expect<number | undefined>(relayed?.get(PhotonValue.byte(248))?.kind).toBe(
      Kind.INT,
    )
    expect<number | undefined>(relayed?.get(PhotonValue.int(248))?.kind).toBe(
      Kind.BYTE,
    )
    expect<PhotonValue | null | undefined>(
      relayed?.get(PhotonValue.short(248)),
    ).toBeNull()
    expect<readonly number[] | null>(
      CustomTypes.components(
        relayed?.get(PhotonValue.string('vector')) ?? PhotonValue.null(),
      ),
    ).toEqual([1, 2, 3])
    expect<number | null>(
      CustomTypes.actorNumber(read(v16, write(v16, CustomTypes.player(7)))),
    ).toBe(7)
    expect<string>(write(v18, CustomTypes.quaternion(1, 0, 0, 0))).toBe(
      'D1 10 3F 80 00 00 00 00 00 00 00 00 00 00 00 00 00 00',
    )
    expect<string>(write(v18, CustomTypes.vector2(1, 2))).toBe(
      'D7 08 3F 80 00 00 40 00 00 00',
    )

    expect<string>(BinaryProtocolFactory.create(1).name).toBe('GpBinaryV18')
    expect<readonly number[]>(BinaryProtocolFactory.create(0).version).toEqual([
      1, 6,
    ])
  })

  test('shapes one version cannot carry are widened for it', (): void => {
    const crossings: readonly (readonly [BinaryProtocol, string, string])[] = [
      [
        v18,
        '14 07 49 01 01 61 02 02 04',
        '44 73 00 00 01 00 01 61 79 00 02 69 00 00 00 01 00 00 00 02',
      ],
      [
        v18,
        '14 07 14 03 07 01 01 61 03 07 01 02 01 62',
        '44 73 00 00 01 00 01 61 44 62 73 00 01 02 00 01 62',
      ],
      [
        v16,
        '44 73 79 00 01 00 01 61 00 02 69 00 00 00 01 00 00 00 02',
        '14 07 49 01 01 61 02 02 04',
      ],
      [
        v16,
        '44 73 44 62 73 00 01 00 01 61 62 73 00 01 02 00 01 62',
        '14 07 14 03 07 01 01 61 03 07 01 02 01 62',
      ],
      [v16, '44 6F 69 00 01 01 00 00 00 05', '14 00 09 01 1C 0A'],
      [v16, '79 00 01 65 14 00 00', '17 01 1A 14 00'],
      [v16, '79 00 00 79', '40 00'],
      [v18, '40 00', '79 00 00 79'],
    ]

    for (const [source, given, expected] of crossings) {
      const target = source === v16 ? v18 : v16
      expect<string>(write(target, read(source, given))).toBe(expected)
    }

    expect<() => void>((): void => {
      write(v16, PhotonValue.string('x'.repeat(32_768)))
    }).toThrow(EncoderError)
    expect<() => void>((): void => {
      write(
        v16,
        PhotonValue.array(Shape.int(), new Array<number>(32_768).fill(0)),
      )
    }).toThrow(EncoderError)
    expect<string>(
      write(v18, PhotonValue.string('x'.repeat(32_768))).slice(0, 11),
    ).toBe('07 80 80 02')
    expect<() => void>((): void => {
      PhotonValue.byte(256)
    }).toThrow(RangeError)
  })

  test('tables keep keys of different types apart and parameters keep their place', (): void => {
    const table = PhotonHashtable.of()
      .set(PhotonValue.string('1'), PhotonValue.string('text'))
      .set(PhotonValue.byte(1), PhotonValue.string('byte'))
      .set(PhotonValue.int(1), PhotonValue.string('int'))
      .set(
        PhotonValue.string(`\u0000${String(Kind.INT)}:1`),
        PhotonValue.string('odd'),
      )
      .set(PhotonValue.byte(1), PhotonValue.string('byte again'))
    expect<number>(table.size).toBe(4)
    expect<(string | null)[]>(
      [
        PhotonValue.string('1'),
        PhotonValue.byte(1),
        PhotonValue.int(1),
        PhotonValue.string(`\u0000${String(Kind.INT)}:1`),
        PhotonValue.short(1),
      ].map<string | null>(
        (key: PhotonValue): string | null => table.get(key)?.text() ?? null,
      ),
    ).toEqual(['text', 'byte again', 'int', 'odd', null])

    const replaced = parameters().set(0, PhotonValue.int(9))
    expect<boolean[]>([replaced.delete(7), replaced.has(4)]).toEqual([
      false,
      true,
    ])
    expect<[number, number | null][]>(
      [...replaced.entries()].map<[number, number | null]>(
        ([code, value]: [number, PhotonValue]): [number, number | null] => [
          code,
          value.integer(),
        ],
      ),
    ).toEqual([
      [0, 9],
      [4, null],
    ])
  })

  test('damaged input is refused with a decoder error', (): void => {
    const damaged: readonly (readonly [BinaryProtocol, string])[] = [
      [v18, '00'],
      [v18, '16'],
      [v18, 'E5 00'],
      [v18, '07 05 61'],
      [v18, '0D 01'],
      [v18, '09 80'],
      [v18, '43 FF FF FF FF 0F'],
      [v18, '49 FF FF FF FF 0F 02'],
      [v18, '42 FF FF FF FF 0F 01'],
      [v18, '40 01 0B 01'],
      [v18, '40 02 49 00 47 00'],
      [v18, '14 15 07 00'],
      [v18, '14 07 13 00'],
      [v18, '14 07 40 0B 00'],
      [v18, '14 07 49 01 01 61 08'],
      [v18, `${'17 01 '.repeat(40)}08`],
      [v18, `14 07 ${'14 07 '.repeat(40)}00 00`],
      [v16, '01'],
      [v16, '73 FF FF'],
      [v16, '73 00 05 61'],
      [v16, '78 7F FF FF FF 01'],
      [v16, '79 7F FF 69 00 00 00 01'],
      [v16, '6E 7F FF FF FF'],
      [v16, '63 56 00 0C 3F 80'],
      [v16, '44 44 73 00 00'],
      [v16, '44 73 63 00 00'],
      [v16, '79 00 02 79 00 01 69 00 00 00 01 00 01 73 00 01 61'],
      [v16, `79 00 02 79 ${'7F FF 2A '.repeat(2)}`],
      [v16, `${'7A 00 01 '.repeat(40)}2A`],
    ]

    for (const [protocol, given] of damaged) {
      expect<() => void>((): void => {
        protocol.readValue(ByteBuf.wrap(bytes(given)))
      }).toThrow(DecoderError)
    }

    expect<() => void>((): void => {
      v18.readEvent(ByteBuf.wrap(bytes('FF 02 FE 0B 01')))
    }).toThrow(DecoderError)
    expect<() => void>((): void => {
      v16.readRequest(ByteBuf.wrap(bytes('7B FF FF')))
    }).toThrow(DecoderError)
  })
})
