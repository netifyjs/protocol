import { expect, test } from 'bun:test'
import { ByteBuf } from '@netifyjs/netify'

import {
  BrowserBinaryProtocol,
  BrowserMessagePackProtocol,
} from '../../../../src/browser/index.ts'
import {
  BinaryProtocol,
  Field,
  MessagePackProtocol,
  Packet,
  type Role,
} from '../../../../src/index.ts'
import { ResumeCarrier } from '../../../../src/session/resume/carrier/index.ts'

/**
 * A picture and its label
 * @class
 */
class Picture extends Packet.of({
  label: Field.string({ max: 8 }),
  pixels: Field.bytes({ max: 4096 }),
}) {}

test('packets keep their bytes once the buffer they came in is used again', () => {
  const binary = (role: Role): BinaryProtocol =>
    BinaryProtocol.of({ role, length: 2, opcode: 1 }).add<Picture>(1, Picture)
  const pack = (role: Role): MessagePackProtocol =>
    MessagePackProtocol.of({ role }).add<Picture>('picture', Picture)
  const browser = BrowserBinaryProtocol.of({ length: 2, opcode: 1 }).add(
    1,
    Picture,
  )
  const page = BrowserMessagePackProtocol.of().add('picture', Picture)
  const readers = [
    { write: browser, read: (bytes: Buffer): object => browser.decode(bytes) },
    { write: page, read: (bytes: Buffer): object => page.decode(bytes) },
    {
      write: binary('client'),
      read: (bytes: Buffer): object | null =>
        binary('server').decode(ByteBuf.wrap(bytes)),
    },
    {
      write: pack('client'),
      read: (bytes: Buffer): object | null =>
        pack('server').decode(ByteBuf.wrap(bytes)),
    },
  ]
  for (const { write, read } of readers) {
    for (const size of [4, 1000]) {
      const pixels = new Uint8Array(size).fill(7)
      const sent = write.encode(Picture.of({ label: 'cat', pixels }))
      const received = Buffer.from(sent ?? [])
      const picture = read(received)
      received.fill(0)
      expect(picture).toEqual(Picture.of({ label: 'cat', pixels }))
    }
  }
})

test('copies bytes out of a Buffer before keeping them', () => {
  const bytes = Buffer.from('a longer buffer').subarray(2, 8)
  const kept = ResumeCarrier.own(bytes)
  const field = Field.bytes().default(bytes)
  const Note = Packet.of({ text: field })
  const note = Note.of({})
  bytes.fill(0)
  expect(new TextDecoder().decode(kept)).toBe('longer')
  expect(new TextDecoder().decode(note.text)).toBe('longer')

  note.text.fill(1)
  expect(new TextDecoder().decode(Note.of({}).text)).not.toContain('\u0001')
})
