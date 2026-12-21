import { expect, test } from 'bun:test'
import { ByteBuf } from '@netifyjs/netify'

import { NameTable } from '../../../src/packet/names/index.ts'

test('reads short and long strings and moves past each one', (): void => {
  const names = new NameTable()
  const long = 'a string too long to be kept around'
  const buffer = ByteBuf.allocate(128)
  const short = buffer.writeString('héllo')
  buffer.writeString('héllo')
  buffer.writeString('hello!')
  const rest = buffer.writeString(long)

  expect(names.read(short, buffer)).toBe('héllo')
  expect(names.read(short, buffer)).toBe('héllo')
  expect(names.read(6, buffer)).toBe('hello!')
  expect(names.read(rest, buffer)).toBe(long)
  expect(buffer.readableBytes).toBe(0)
  expect((): string => names.read(4, buffer)).toThrow()
})
