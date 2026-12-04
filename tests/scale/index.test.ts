import { afterAll, describe, expect, test } from 'bun:test'

import { Cluster, WorkerGroup } from '@netifyjs/netify'

import { Caller } from '../fixtures/caller/index.ts'
import { Harbour } from '../fixtures/harbour/index.ts'

const script = `${import.meta.dir}/../fixtures/halls/index.ts`

/**
 * Starts three workers of the line server
 * @param port shared by every worker
 * @param gateway whether broadcasts go through a gateway
 * @param backlog bytes a shard may be owed over the link
 */
const launch = async (
  port: number,
  gateway: boolean,
  backlog = 16 * 1024 * 1024,
): Promise<Cluster> => {
  const cluster = new Cluster({
    /**
     * The line server
     */
    script,
    /**
     * Enough for a front, an owner and a bystander
     */
    workers: 3,
    /**
     * Where to listen and how to broadcast
     */
    env: {
      PORT: String(port),
      GATEWAY: gateway ? '1' : '0',
      BACKLOG: String(backlog),
    },
  }).start()
  await cluster.whenReady()

  return cluster
}

/**
 * One caller connected to each shard
 * @param port where the server listens
 */
const spread = async (port: number): Promise<Caller[]> => {
  const fronts: (Caller | undefined)[] = [undefined, undefined, undefined]

  for (let tries = 0; tries < 300 && fronts.includes(undefined); tries++) {
    const caller = await Caller.connect(port).catch((): null => null)
    if (caller === null) {
      await Bun.sleep(20)
      continue
    }

    const [shard = ''] = await caller.ask('front', 'front')
    if (fronts[Number(shard)] === undefined) fronts[Number(shard)] = caller
    else await caller.quit()
  }

  return fronts.filter(
    (caller: Caller | undefined): caller is Caller => caller !== undefined,
  )
}

/**
 * Enters a hall as soon as its shard takes sessions, null if it never does
 * @param port where the server listens
 * @param hall which hall to enter
 */
const settle = async (port: number, hall: string): Promise<string[] | null> => {
  for (let tries = 0; tries < 100; tries++) {
    const caller = await Caller.connect(port).catch((): null => null)
    const entered =
      caller === null
        ? null
        : await Promise.race([
            caller.ask(`enter ${hall} late`, 'entered'),
            caller.gone.then((): null => null),
          ])
    await caller?.quit()
    if (entered !== null) return entered

    await Bun.sleep(50)
  }

  return null
}

const plain = Harbour.free()
const shared = Harbour.free()
const threaded = Harbour.free()
const narrow = Harbour.free()
const clusters = [
  await launch(plain, false),
  await launch(shared, true),
  await launch(narrow, false, 16 * 1024),
]
const group = new WorkerGroup({
  /**
   * The line server
   */
  script,
  /**
   * One thread per shard
   */
  workers: 3,
  /**
   * Where to listen
   */
  env: { PORT: String(threaded) },
}).start()

afterAll(async (): Promise<void> => {
  await Promise.all([
    ...clusters.map((cluster: Cluster): Promise<void> => cluster.stop()),
    group.stop(),
  ])
})

describe('a line protocol on several shards', (): void => {
  test('moves sessions to the shard their hall lives on, with what they knew and the lines behind the move', async (): Promise<void> => {
    const callers = await spread(plain)
    expect<number>(callers.length).toBe(3)

    const entered: string[][] = []
    for (const [index, caller] of callers.entries()) {
      caller.raw(
        `hello hi${String(index)}\nenter h1 guest${String(index)}\ncount\n`,
      )
      entered.push([
        ...(await caller.next('entered')),
        ...(await caller.next('count')),
      ])
    }

    expect<string[][]>(entered).toEqual([
      ['h1', '1', 'hi0', '1'],
      ['h1', '1', 'hi1', '2'],
      ['h1', '1', 'hi2', '3'],
    ])

    const [first, second, third] = callers
    const outsider = await Caller.entered(plain, 'h2', 'outsider')
    await outsider.ask('say elsewhere', 'said')
    first?.raw('say here\n')
    expect<string[][]>(
      await Promise.all(
        callers.map((caller: Caller): Promise<string[]> => caller.next('said')),
      ),
    ).toEqual([
      ['guest0', 'here'],
      ['guest0', 'here'],
      ['guest0', 'here'],
    ])
    expect<string[][]>([
      await outsider.ask('find guest2', 'found'),
      await outsider.ask('find ghost', 'found'),
    ]).toEqual([['h1', '1'], ['nobody']])

    await third?.quit()
    second?.raw('bye\n')
    await second?.gone
    let count = ''
    while (count !== '1')
      [count = ''] = (await first?.ask('count', 'count')) ?? []

    await Promise.all([first?.quit(), outsider.quit()])
  })

  test('keeps gateway broadcasts in order with lines sent to one session', async (): Promise<void> => {
    const callers = await spread(shared)
    const apart = await Caller.connect(shared)
    for (const [index, caller] of [...callers, apart].entries()) {
      await caller.ask(`enter h1 guest${String(index)}`, 'entered')
    }

    await apart.ask('alone', 'alone')
    let sharing = ''
    while (sharing !== '3') {
      ;[sharing = ''] = (await callers[0]?.ask('shared', 'shared')) ?? []
    }

    callers[2]?.raw('burst 300\nsay done\n')
    const numbers = Array.from({ length: 300 }, (_: unknown, line: number) =>
      String(line),
    )
    for (const caller of [...callers, apart]) {
      const lines = await caller.until('said')
      expect<string[]>(
        lines.map((line: string): string => line.split(' ')[1] ?? ''),
      ).toEqual(numbers)
    }

    await Promise.all(
      [...callers, apart].map((caller: Caller): Promise<void> => caller.quit()),
    )
  })

  test('hangs up on moved sessions if their shard dies and takes them again once it is back', async (): Promise<void> => {
    const callers = await spread(plain)
    for (const caller of callers) await caller.ask('enter h1 guest', 'entered')

    const [pid = ''] = (await callers[0]?.ask('pid', 'pid')) ?? []
    process.kill(Number(pid), 'SIGKILL')
    await Promise.all([callers[0]?.gone, callers[2]?.gone])

    expect<string[] | null>(await settle(plain, 'h1')).toEqual(['h1', '1', ''])
    expect<number>(clusters[0]?.stats.restarts ?? 0).toBe(1)
  })

  test('holds lines a busy shard cannot take and hangs up once too many wait', async (): Promise<void> => {
    const [front, ...others] = await spread(narrow)
    if (front === undefined) throw new Error('Shard is missing')

    let busy = await Caller.connect(narrow)
    while ((await busy.ask('front', 'front'))[0] !== '0') {
      await busy.quit()
      busy = await Caller.connect(narrow)
    }
    const hall = 'h1'
    await front.ask(`enter ${hall} ann`, 'entered')

    /**
     * Numbers of the flood lines a caller got before a word or the hang up
     * @param lines how many to ask for
     */
    const flood = async (lines: number): Promise<number[]> => {
      front.raw(`flood ${String(lines)}\n`)
      await Bun.sleep(5)
      busy.raw('stall 300\n')

      const got = await Promise.race([front.until('flooded'), front.gone])
      return (got ?? front.rest())
        .filter((line: string): boolean => line.startsWith('drop '))
        .map((line: string): number => Number(line.split(' ')[1]))
    }

    const all = await flood(4000)
    const some = await flood(20_000)
    await front.gone
    expect<unknown[]>([
      all.every((line: number, index: number): boolean => line === index),
      all.length,
      some.every((line: number, index: number): boolean => line === index),
      some.length < 20_000,
      await settle(narrow, hall),
    ]).toEqual([true, 4000, true, true, [hall, '1', '']])

    await Promise.all(
      [busy, ...others].map((caller: Caller): Promise<void> => caller.quit()),
    )
  })

  test('runs the same way on threads', async (): Promise<void> => {
    const callers = await spread(threaded)
    expect<number>(callers.length).toBe(3)

    for (const caller of callers) await caller.ask('enter h2 guest', 'entered')

    callers[0]?.raw('say threads\n')
    expect<string[][]>(
      await Promise.all(
        callers.map((caller: Caller): Promise<string[]> => caller.next('said')),
      ),
    ).toEqual([
      ['guest', 'threads'],
      ['guest', 'threads'],
      ['guest', 'threads'],
    ])

    await Promise.all(
      callers.map((caller: Caller): Promise<void> => caller.quit()),
    )
  })
})
