import { describe, expect, test } from 'bun:test'

import { ByteBuf } from '@netifyjs/netify'

import {
  type BinaryProtocol,
  CustomTypes,
  Kind,
  PhotonDictionary,
  PhotonHashtable,
  PhotonValue,
  Protocol16,
  Protocol18,
  Shape,
} from '../../../../src/photon/binary/index.ts'
import {
  JsonKeys,
  JsonValues,
} from '../../../../src/photon/message/json/index.ts'

/**
 * A value after a trip through a binary protocol
 * @param protocol version to write and read with
 * @param value what to send
 */
const relayed = (protocol: BinaryProtocol, value: PhotonValue): PhotonValue => {
  const buffer = ByteBuf.allocate(64)
  protocol.writeValue(value, buffer)

  return protocol.readValue(buffer)
}

describe('Photon JSON values', (): void => {
  test('types numbers, arrays and objects so a binary client can read them', (): void => {
    const json = {
      whole: 248,
      wide: 2 ** 40,
      huge: 1e30,
      fraction: 0.5,
      ints: [1, -2],
      longs: [1, 2 ** 40],
      doubles: [1, 0.5],
      texts: ['a', 'b'],
      flags: [true, false],
      nested: [[1], [2, 3]],
      tables: [{ a: 1 }, { b: 'x' }],
      mixed: [1, 'a'],
      holes: [1, null],
      empty: [],
      nothing: null,
    }
    const table = JsonValues.read(json).table()
    const shapes = Object.keys(json).map<Shape | undefined>(
      (name: string): Shape | undefined =>
        table?.get(PhotonValue.string(name))?.shape,
    )

    expect<(Shape | undefined)[]>(shapes).toEqual([
      Shape.int(),
      Shape.long(),
      Shape.double(),
      Shape.double(),
      Shape.array(Shape.int()),
      Shape.array(Shape.long()),
      Shape.array(Shape.double()),
      Shape.array(Shape.string()),
      Shape.array(Shape.bool()),
      Shape.array(Shape.array(Shape.int())),
      Shape.array(Shape.hashtable()),
      Shape.array(Shape.any()),
      Shape.array(Shape.any()),
      Shape.array(Shape.any()),
      Shape.nothing(),
    ])

    for (const protocol of [new Protocol16(), new Protocol18()]) {
      expect<unknown>(
        JsonValues.write(relayed(protocol, JsonValues.read(json))),
      ).toEqual(json)
    }
  })

  test('turns every Photon type into plain JSON, bytes as numbers for clients', (): void => {
    const value = PhotonValue.hashtable(
      PhotonHashtable.of()
        .set(PhotonValue.byte(255), PhotonValue.byte(4))
        .set(PhotonValue.int(-1), PhotonValue.short(7))
        .set(PhotonValue.string('long'), PhotonValue.long(2n ** 40n))
        .set(PhotonValue.string('float'), PhotonValue.float(0.5))
        .set(PhotonValue.string('bytes'), PhotonValue.bytes(Buffer.from('hi')))
        .set(PhotonValue.string('custom'), CustomTypes.player(3))
        .set(
          PhotonValue.string('dictionary'),
          PhotonValue.dictionary(
            PhotonDictionary.of(Shape.byte(), Shape.any())
              .set(0, PhotonValue.byte(0))
              .set(1, PhotonValue.bytes(Uint8Array.of(255))),
          ),
        )
        .set(
          PhotonValue.string('objects'),
          PhotonValue.objects([PhotonValue.null(), PhotonValue.bool(true)]),
        ),
    )

    expect<unknown>(JsonValues.write(value)).toEqual({
      '255': 4,
      '-1': 7,
      long: 2 ** 40,
      float: 0.5,
      bytes: 'aGk=',
      custom: 'AAAAAw==',
      dictionary: { '0': 0, '1': '/w==' },
      objects: [null, true],
    })
    expect<unknown>(JsonValues.wire(value)).toMatchObject({
      bytes: [104, 105],
      custom: 'AAAAAw==',
      dictionary: { '0': 0, '1': [255] },
    })
  })

  test('reads parameter lists and gives well-known properties byte keys', (): void => {
    const parameters = JsonValues.parameters([
      248,
      { '255': 4, '1': 'x' },
      '1',
      2,
    ])
    const promoted = JsonKeys.promote(
      parameters.get(248)?.table() ?? PhotonHashtable.of(),
      JsonKeys.ROOM,
    )

    expect<unknown[]>([
      parameters.get(1),
      [...promoted.entries()].map<number[]>(
        ([key]: readonly [PhotonValue, PhotonValue]): number[] => [key.kind],
      ),
      promoted.get(PhotonValue.byte(255)),
      JsonValues.vals(parameters),
    ]).toEqual([
      PhotonValue.int(2),
      [[Kind.STRING], [Kind.BYTE]],
      PhotonValue.int(4),
      [248, { '255': 4, '1': 'x' }, 1, 2],
    ])
    expect((): unknown => JsonValues.parameters([1])).toThrow(
      'Values are invalid',
    )
    expect((): unknown => JsonValues.parameters([256, 1])).toThrow(
      'Code is invalid',
    )
  })
})
