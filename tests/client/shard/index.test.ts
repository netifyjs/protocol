import { expect, test } from 'bun:test'

import { ShardTarget } from '../../../src/client/shard/index.ts'

const target = (
  secure: readonly string[],
  resolver: ((host: string, port: number) => string) | null = null,
): ShardTarget =>
  new ShardTarget(
    ['tcp:', 'ws:', 'wss:', 'udp:'],
    new Set<string>(secure),
    resolver,
    true,
    false,
  )

test('keeps a login for the same host and drops it for another', () => {
  const plain = target(['wss:'])
  expect(plain.resolve('ws://ada:pw@a.test:1/?room=1#x', '', 2)).toBe(
    'ws://ada:pw@a.test:2/?room=1',
  )
  expect(plain.resolve('ws://ada:pw@a.test:1/?room=1', 'b.test', 2)).toBe(
    'ws://b.test:2/?room=1',
  )

  const custom = target(['wss:'], () => 'ws://eve:pw@b.test:2/')
  expect(() => custom.resolve('ws://a.test:1', '', 2)).toThrow(
    'Shard URL is invalid',
  )
})

test('counts encrypted datagrams as secure', () => {
  const resolver = (): string => 'tcp://a.test:2'
  expect(target(['wss:'], resolver).resolve('udp://a.test:1', '', 2)).toBe(
    'tcp://a.test:2',
  )
  expect(() =>
    target(['wss:', 'udp:'], resolver).resolve('udp://a.test:1', '', 2),
  ).toThrow('Shard URL downgrade is refused')
})
