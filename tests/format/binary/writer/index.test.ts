import { expect, test } from 'bun:test'
import { ByteBuf } from '@netifyjs/netify'

import { PacketReader, PacketWriter } from '../../../../src/index.ts'

test('keeps every number across a buffer that grows', (): void => {
  for (const endian of ['big', 'little'] as const) {
    for (let length = 0; length < 600; length++) {
      const writer = new PacketWriter(4096, endian)
      const text = 'x'.repeat(length)
      writer.start(0)
      writer.string(text).int16(-12345).uint16(54321)
      writer.string(text).int32(-123456789).uint32(4123456789)

      const reader = new PacketReader(endian)
      const bytes = writer.copy()
      reader.begin(ByteBuf.wrap(bytes), bytes.length)

      expect(reader.string()).toBe(text)
      expect(reader.int16()).toBe(-12345)
      expect(reader.uint16()).toBe(54321)
      expect(reader.string()).toBe(text)
      expect(reader.int32()).toBe(-123456789)
      expect(reader.uint32()).toBe(4123456789)
    }
  }
})
