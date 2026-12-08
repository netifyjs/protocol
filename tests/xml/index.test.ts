import { expect, test } from 'bun:test'

import { ByteBuf } from '@netifyjs/netify'

import { Field, Packet, XmlProtocol } from '../../src/index.ts'
import {
  Chat,
  Sample,
  joined,
  sample,
  serve,
  trickle,
} from '../fixtures/packets/index.ts'
import { Notes } from '../fixtures/tally/index.ts'

/**
 * Both packets by element name, null ended
 * @param role which end it speaks for
 */
const game = (role: 'server' | 'client'): XmlProtocol =>
  XmlProtocol.of({ maxFrameLength: 1024, role })
    .add<Chat>('chat', Chat)
    .add<Sample>('sample', Sample)

test('reads documents split across reads, however they’re laid out', async (): Promise<void> => {
  const client = game('client')
  const notes = new Notes()
  const { channel, wire } = serve(game('server').codec(), notes)
  const pretty =
    '<?xml version="1.0"?>\n<chat>\n  <room>7</room>\n  <text><![CDATA[h]]>&#105;</text>\n</chat>\0'

  await trickle(
    channel,
    joined(new TextEncoder().encode(pretty), client.encode(sample)),
    7,
  )

  const replies = ByteBuf.wrap(wire.bytes)

  expect<string>(
    new TextDecoder().decode(wire.bytes).split('\0')[0] ?? '',
  ).toBe('<chat><room>7</room><text>HI</text></chat>')
  expect<unknown>(client.decode(replies)).toEqual(
    Chat.of({ room: 7, text: 'HI' }),
  )
  expect<unknown>(client.decode(replies)).toEqual(sample)
  expect<string[]>(notes.warnings).toEqual([])
})

test('hangs up on documents it shouldn’t take', async (): Promise<void> => {
  const cases: [string, string][] = [
    [
      '<!DOCTYPE chat [<!ENTITY a "a">]><chat><room>7</room><text>&a;</text></chat>',
      'Doctype is not allowed',
    ],
    ['<chat><room>7</room><text>x</text>', 'XML is invalid'],
    ['<chat room="7"><text>x</text></chat>', 'Attribute is unknown'],
    ['<chat><room a="1">7</room><text>x</text></chat>', 'Attribute is unknown'],
    ['<chat>hi<room>7</room><text>x</text></chat>', 'Text is unexpected'],
    ['<chat><room>7</room></chat>', 'Field is missing'],
    [
      '<chat><room>7</room><room>8</room><text>x</text></chat>',
      'Field is repeated',
    ],
    ['<chat><room>7</room><text>x</text><x/></chat>', 'Field is unknown'],
    ['<chat><room><b>7</b></room><text>x</text></chat>', 'Field is invalid'],
    ['<chat><room>seven</room><text>x</text></chat>', 'Number is invalid'],
    ['<chat><room>7</room><text>x</text></chat><chat/>', 'XML is invalid'],
    ['<nope/>', 'Packet is unknown'],
  ]

  for (const [document, reason] of cases) {
    const notes = new Notes()
    const { channel } = serve(game('server').codec(), notes)

    channel.receiveBytes(new TextEncoder().encode(`${document}\0`))
    await channel.closed

    expect<string>(notes.warnings.join()).toContain(reason)
  }
})

test('refuses names and text XML can’t carry', (): void => {
  const xml = game('server')

  expect((): XmlProtocol => xml.add('1chat', Chat)).toThrow('Name is invalid')
  expect((): XmlProtocol => xml.add('xmlchat', Chat)).toThrow('Name is invalid')
  expect((): XmlProtocol =>
    xml.add('spaced', Packet.of({ 'a b': Field.uint8() })),
  ).toThrow('Field name is invalid')
  expect((): Uint8Array | null =>
    xml.encode(Chat.of({ room: 1, text: 'bell \u0007' })),
  ).toThrow('Text has characters XML cannot hold')
})
