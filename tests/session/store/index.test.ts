import { afterEach, expect, spyOn, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { FileSessionStore, RedisSessionStore } from '../../../src/index.ts'

const cleanups: (() => unknown)[] = []

afterEach(async (): Promise<void> => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

test('keeps each session in a file and hands it out once', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'netify-sessions-'))
  cleanups.push((): Promise<void> => rm(folder, { recursive: true }))

  const store = FileSessionStore.of(join(folder, 'deep'))
  const bytes = Uint8Array.of(1, 2, 3)
  expect(await store.take('ben')).toBe(null)

  await store.put([{ key: 'ben', bytes }], 60_000)
  const takers = Array.from({ length: 8 }, (): Promise<Uint8Array | null> =>
    FileSessionStore.of(join(folder, 'deep')).take('ben'),
  )
  const taken = (await Promise.all(takers)).filter(
    (found): found is Uint8Array => found !== null,
  )
  expect(taken.map((found: Uint8Array): number[] => [...found])).toEqual([
    [1, 2, 3],
  ])

  await store.put([{ key: 'old', bytes }], 0)
  expect(await store.take('old')).toBe(null)

  await store.put([{ key: 'old', bytes }], 0)
  await FileSessionStore.of(join(folder, 'deep')).put([], 60_000)
  expect(await readdir(join(folder, 'deep'))).toEqual([])
  expect(await store.take('../../secret')).toBe(null)
  await expect(store.put([{ key: '../ben', bytes }], 60_000)).rejects.toThrow(
    'Session key is invalid',
  )
})

test('cleans up files that were left behind', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'netify-sessions-'))
  cleanups.push((): Promise<void> => rm(folder, { recursive: true }))

  const past = new Date(Date.now() - 120_000)
  const loose = [randomUUID(), randomUUID(), 'notes.txt']
  for (const file of loose) await writeFile(join(folder, file), 'x')
  for (const file of [loose[0], loose[2]]) {
    await utimes(join(folder, file ?? ''), past, past)
  }

  const store = FileSessionStore.of(folder)
  await store.put([], 60_000)
  expect((await readdir(folder)).sort()).toEqual(loose.slice(1).sort())

  await store.put([{ key: 'tom', bytes: Uint8Array.of(1) }], 1)
  await store.take('ben')
  expect(await readdir(folder)).toContain('tom.session')

  const later = Date.now() + 61_000
  const clock = spyOn(Date, 'now').mockReturnValue(later)
  cleanups.push((): void => {
    clock.mockRestore()
  })
  await store.take('ben')
  clock.mockRestore()
  expect(await readdir(folder)).not.toContain('tom.session')

  await mkdir(join(folder, 'ben.session', 'deep'), { recursive: true })
  await expect(
    store.put([{ key: 'ben', bytes: Uint8Array.of(1) }], 60_000),
  ).rejects.toThrow()
  expect((await readdir(folder)).length).toBe(2)
})

test('keeps sessions in Redis under a prefix with an expiry', async () => {
  const keys = new Map<string, string>()
  const calls: string[] = []
  const store = new RedisSessionStore({
    redis: {
      send: (command: string, args: string[]): Promise<unknown> => {
        const [key = '', value = '', ...rest] = args
        calls.push([command, key, ...rest].join(' '))
        if (command === 'SET') keys.set(key, value)
        const found = keys.get(key) ?? null
        if (command === 'GETDEL') keys.delete(key)
        return Promise.resolve(found)
      },
    },
    prefix: 'game:',
  })
  await store.put([{ key: 'ben', bytes: Uint8Array.of(0, 255) }], 5000)
  expect([...((await store.take('ben')) ?? [])]).toEqual([0, 255])
  expect(await store.take('ben')).toBe(null)
  expect(calls).toEqual([
    'SET game:ben PX 5000',
    'GETDEL game:ben',
    'GETDEL game:ben',
  ])
})

test('refuses a stored session that was changed, moved or never signed', async () => {
  const keys = new Map<string, string>()
  const redis = {
    send: (command: string, args: string[]): Promise<unknown> => {
      const [key = '', value = ''] = args
      const known = keys.get(key) ?? null
      if (command === 'SET') keys.set(key, value)
      else keys.delete(key)

      return Promise.resolve(known)
    },
  }
  const folder = await mkdtemp(join(tmpdir(), 'netify-sessions-'))
  cleanups.push((): Promise<void> => rm(folder, { recursive: true }))

  const secret = 'a long enough secret'
  const bytes = Uint8Array.of(1, 2, 3)
  const files = FileSessionStore.of(folder, { secret })
  await files.put([{ key: 'ben', bytes }], 60_000)
  expect([...((await files.take('ben')) ?? [])]).toEqual([1, 2, 3])

  await files.put([{ key: 'ben', bytes }], 60_000)
  await rename(join(folder, 'ben.session'), join(folder, 'tom.session'))
  await expect(files.take('tom')).rejects.toThrow('does not match')

  await FileSessionStore.of(folder).put([{ key: 'ben', bytes }], 60_000)
  await expect(files.take('ben')).rejects.toThrow('does not match')

  const store = new RedisSessionStore({ redis, prefix: '', secret })
  await store.put([{ key: 'ben', bytes }], 60_000)
  const kept = keys.get('ben') ?? ''
  expect([...((await store.take('ben')) ?? [])]).toEqual([1, 2, 3])

  const changed = Buffer.from(kept, 'base64')
  changed[changed.length - 1] = 4
  keys.set('ben', changed.toString('base64'))
  await expect(store.take('ben')).rejects.toThrow('does not match')

  keys.set('ben', kept)
  const other = { redis, prefix: '', secret: 'some other long secret' }
  await expect(new RedisSessionStore(other).take('ben')).rejects.toThrow(
    'does not match',
  )

  await store.put([{ key: 'ben', bytes }], -120_000)
  expect(await store.take('ben')).toBe(null)
  expect((): unknown => FileSessionStore.of(folder, { secret: 'x' })).toThrow(
    'too short',
  )
})
