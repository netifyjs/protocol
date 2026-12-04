import { describe, expect, test } from 'bun:test'

import { ByteBuf } from '@netifyjs/netify'

import {
  ExtensionRequest,
  HeaderFlag,
  PacketCipher,
  SfsArray,
  SfsObject,
  SfsSerializer,
  SmartFox2X,
} from '../../../../src/smartfox/x2/index.ts'

describe('SmartFoxServer 2X wire format', (): void => {
  test('writes objects the way the server does and reads every type back', (): void => {
    const serializer = new SfsSerializer()
    expect<number[]>([
      ...serializer.encode(SfsObject.of().putInt('a', 1)),
    ]).toEqual([18, 0, 1, 0, 1, 97, 4, 0, 0, 0, 1])

    const everything = SfsObject.of()
      .putNull('null')
      .putBool('bool', true)
      .putByte('byte', -5)
      .putShort('short', -300)
      .putInt('int', 70_000)
      .putLong('long', 2n ** 40n)
      .putFloat('float', 1.5)
      .putDouble('double', Math.PI)
      .putUtfString('string', 'héllo')
      .putText('text', 'y'.repeat(40_000))
      .putBoolArray('bools', [true, false])
      .putByteArray('bytes', Uint8Array.of(1, 2, 255))
      .putShortArray('shorts', [1, -2])
      .putIntArray('ints', [3, -4])
      .putLongArray('longs', [5n, -6n])
      .putFloatArray('floats', [0.5])
      .putDoubleArray('doubles', [0.1])
      .putUtfStringArray('strings', ['a', 'b'])
      .putSfsArray('array', SfsArray.of())
      .putSfsObject('object', SfsObject.of().putInt('n', 1))
    const bytes = serializer.encode(everything)
    const read = serializer.decode(ByteBuf.wrap(bytes))

    expect<unknown[]>([
      read.size,
      read.getLong('long'),
      read.getUtfString('string'),
      read.getText('text')?.length,
      read.getSfsObject('object')?.getInt('n'),
      Buffer.from(serializer.encode(read)).equals(Buffer.from(bytes)),
    ]).toEqual([20, 2n ** 40n, 'héllo', 40_000, 1, true])
  })

  test('keeps many keys in order through replacing and removing', (): void => {
    const object = SfsObject.of()
    for (let index = 0; index < 20; index++) {
      object.putInt(`key${String(index)}`, index)
    }

    object.putInt('key3', 33).putInt('key17', 77)
    expect<boolean[]>([object.remove('key5'), object.remove('gone')]).toEqual([
      true,
      false,
    ])
    object.putInt('late', 99)

    const read = new SfsSerializer().decode(
      ByteBuf.wrap(new SfsSerializer().encode(object)),
    )
    expect<number>(read.size).toBe(20)
    expect<string[]>(read.keys().slice(0, 6)).toEqual([
      'key0',
      'key1',
      'key2',
      'key3',
      'key4',
      'key6',
    ])
    expect<(number | null)[]>([
      read.getInt('key3'),
      read.getInt('key17'),
      read.getInt('key5'),
      read.getInt('late'),
    ]).toEqual([33, 77, null, 99])
  })

  test('compresses and encrypts large frames', (): void => {
    const client = SmartFox2X.client()
    const server = SmartFox2X.server()
    const cipher = PacketCipher.generate()
    const payload = client.payload(
      ExtensionRequest.of(
        'big',
        SfsObject.of().putUtfString('text', 'z'.repeat(3000)),
      ),
    )
    if (payload === null) throw new Error('Packet is unknown')

    const frame = client.frame(payload, cipher)
    const header = frame[0] ?? 0
    const request = server.decode(
      server.unwrap(
        header,
        frame.subarray(3),
        PacketCipher.parse(cipher.secret()),
      ),
    )

    expect<unknown[]>([
      header,
      frame.length < payload.length,
      request instanceof ExtensionRequest
        ? request.params.getUtfString('text')?.length
        : null,
    ]).toEqual([
      HeaderFlag.BINARY | HeaderFlag.ENCRYPTED | HeaderFlag.COMPRESSED,
      true,
      3000,
    ])
  })

  test('takes small frames that unpack past the frame limit', (): void => {
    const client = SmartFox2X.client()
    const payload = client.payload(
      ExtensionRequest.of(
        'big',
        SfsObject.of().putText('text', 'z'.repeat(60_000)),
      ),
    )
    if (payload === null) throw new Error('Packet is unknown')

    const frame = client.frame(payload)
    const request = SmartFox2X.server().decode(
      SmartFox2X.server().unwrap(frame[0] ?? 0, frame.subarray(3)),
    )
    const strict = SmartFox2X.server({
      /**
       * Nothing unpacks past the frame limit
       */
      maxInflatedSize: SmartFox2X.serverMaxMessageSize,
    })

    expect<unknown[]>([
      frame.length < SmartFox2X.serverMaxMessageSize,
      request instanceof ExtensionRequest
        ? request.params.getText('text')?.length
        : null,
    ]).toEqual([true, 60_000])
    expect<() => SfsObject>((): SfsObject =>
      strict.unwrap(frame[0] ?? 0, frame.subarray(3)),
    ).toThrow('Decompression failed')
  })
})
