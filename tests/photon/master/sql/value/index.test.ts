import { describe, expect, test } from 'bun:test'

import { PhotonDictionary } from '../../../../../src/photon/binary/dictionary/index.ts'
import { PhotonHashtable } from '../../../../../src/photon/binary/hashtable/index.ts'
import { Shape } from '../../../../../src/photon/binary/shape/index.ts'
import { PhotonValue } from '../../../../../src/photon/binary/value/index.ts'
import {
  type SqlValue,
  SqlValues,
} from '../../../../../src/photon/master/sql/value/index.ts'

/**
 * Namespace of the server's own value types
 */
const SERVER = 'Photon.SocketServer'

/**
 * A generic dictionary's name before its type arguments
 */
const DICTIONARY = 'System.Collections.Generic.Dictionary`2'

/**
 * Room properties with what System.Data.SQLite binds for them
 */
const bound: readonly (readonly [PhotonValue | null, SqlValue])[] = [
  [null, null],
  [PhotonValue.null(), null],
  [PhotonValue.bool(true), 1n],
  [PhotonValue.bool(false), 0n],
  [PhotonValue.byte(200), 200n],
  [PhotonValue.short(-3), -3n],
  [PhotonValue.int(7), 7n],
  [PhotonValue.long(2n ** 40n), 2n ** 40n],
  [PhotonValue.float(0.1), Math.fround(0.1)],
  [PhotonValue.double(0.1), 0.1],
  [PhotonValue.string('Map1'), 'Map1'],
  [PhotonValue.bytes(Uint8Array.of(1, 2)), Uint8Array.of(1, 2)],
  [PhotonValue.array(Shape.int(), [1, 2]), 'System.Int32[]'],
  [PhotonValue.array(Shape.string(), ['a']), 'System.String[]'],
  [PhotonValue.array(Shape.bool(), []), 'System.Boolean[]'],
  [PhotonValue.array(Shape.float(), []), 'System.Single[]'],
  [PhotonValue.array(Shape.bytes(), []), 'System.Byte[][]'],
  [PhotonValue.array(Shape.array(Shape.long()), []), 'System.Int64[][]'],
  [PhotonValue.objects([PhotonValue.int(1)]), 'System.Object[]'],
  [PhotonValue.array(Shape.hashtable(), []), 'System.Collections.Hashtable[]'],
  [PhotonValue.hashtable(PhotonHashtable.of()), 'System.Collections.Hashtable'],
  [
    PhotonValue.dictionary(PhotonDictionary.of(Shape.int(), Shape.string())),
    `${DICTIONARY}[System.Int32,System.String]`,
  ],
  [
    PhotonValue.dictionary(
      PhotonDictionary.of(Shape.any(), Shape.array(Shape.short())),
    ),
    `${DICTIONARY}[System.Object,System.Int16[]]`,
  ],
  [
    PhotonValue.array(Shape.dictionary(Shape.string(), Shape.any()), []),
    `${DICTIONARY}[System.String,System.Object][]`,
  ],
  [
    PhotonValue.custom(86, Uint8Array.of(0)),
    `${SERVER}.Rpc.ValueTypes.RawCustomValue`,
  ],
  [
    PhotonValue.array(Shape.custom(86), []),
    `${SERVER}.Rpc.ValueTypes.RawCustomArray`,
  ],
]

describe('SQL lobby column values', (): void => {
  test('binds every Photon type the way System.Data.SQLite does', (): void => {
    expect<SqlValue[]>(
      bound.map<SqlValue>(
        ([value]: readonly [PhotonValue | null, SqlValue]): SqlValue =>
          SqlValues.of(value),
      ),
    ).toEqual(
      bound.map<SqlValue>(
        ([, expected]: readonly [PhotonValue | null, SqlValue]): SqlValue =>
          expected,
      ),
    )
  })
})
