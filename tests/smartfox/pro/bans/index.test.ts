import { describe, expect, test } from 'bun:test'

import {
  ServerBootstrap,
  type Channel,
  type ServerChannel,
} from '@netifyjs/netify'

import { PacketDispatcher } from '../../../../src/index.ts'
import {
  AdminMessage,
  type BanRecord,
  type BanStore,
  type BuddyRecord,
  type BuddyStore,
  LoginAccepted,
  LoginRefused,
  LoginRequest,
  PrivateMessageRequest,
  SmartFoxPro,
  type SmartFoxProCodec,
  type User,
  type ZoneOptions,
  Zones,
} from '../../../../src/smartfox/pro/index.ts'
import { Player } from '../../../fixtures/player/index.ts'
import { Notes } from '../../../fixtures/tally/index.ts'

/**
 * A ban store and buddy store that can't be reached
 * @class
 */
class DeadStore implements BanStore, BuddyStore {
  /**
   * Fails to look a ban up
   */
  public find(): Promise<BanRecord | null> {
    return Promise.reject(new Error('Store is unreachable'))
  }

  /**
   * Fails to save
   */
  public save(): Promise<void> {
    return Promise.reject(new Error('Store is unreachable'))
  }

  /**
   * Fails to delete a ban
   */
  public remove(): Promise<void> {
    return Promise.reject(new Error('Store is unreachable'))
  }

  /**
   * Fails to load a buddy list
   */
  public load(): Promise<BuddyRecord | null> {
    return Promise.reject(new Error('Store is unreachable'))
  }
}

/**
 * Starts a server with one game zone
 * @param options how the zone is set up
 */
const host = async (options: ZoneOptions): Promise<ServerChannel> => {
  const protocol = SmartFoxPro.server()
  const zones = Zones.of(protocol, { game: { kickDelay: 10, ...options } })
  const dispatcher = zones.serve(PacketDispatcher.of<User>())

  return new ServerBootstrap()
    .childHandler((channel: Channel): void => {
      channel.pipeline
        .addLast<SmartFoxProCodec>('smartfox', protocol.codec())
        .addLast<PacketDispatcher<User>>('zone', dispatcher)
    })
    .bind({
      /**
       * Loopback only
       */
      hostname: '127.0.0.1',
      /**
       * Any free port
       */
      port: 0,
    })
}

/**
 * Logs in as ann, swears once and gives what the server says before it hangs up
 * @param server where to connect
 */
const swear = async (server: ServerChannel): Promise<string> => {
  const ann = await Player.connect(server.port)
  ann.send(LoginRequest.of('game', 'ann'))
  const login = await ann.next<LoginAccepted>(LoginAccepted)
  ann.send(PrivateMessageRequest.of(-1, login.id, 'darn'))
  const told = (await ann.next<AdminMessage>(AdminMessage)).text
  await ann.gone

  return told
}

describe('SmartFoxServer Pro bans for swearing', (): void => {
  test('cover the address unless the zone bans by name only', async (): Promise<void> => {
    const addresses: boolean[] = []
    for (const banMode of ['address', 'name'] as const) {
      const server = await host({
        filter: { words: ['darn'], warnings: 0, banAfter: 0 },
        banMode,
        bans: {
          find: (): Promise<null> => Promise.resolve(null),
          remove: (): Promise<void> => Promise.resolve(),
          save: (record: BanRecord): Promise<void> => {
            addresses.push(record.name === 'ann' && record.address !== '')

            return Promise.resolve()
          },
        },
      })

      await swear(server)
      await server.close()
    }

    expect<boolean[]>(addresses).toEqual([true, false])
  })
})

describe('SmartFoxServer Pro with stores that fail', (): void => {
  test('logs each failure, lets the player in and still puts a banned player out', async (): Promise<void> => {
    const store = new DeadStore()
    const notes = new Notes()
    const server = await host({
      filter: { words: ['darn'], warnings: 0, banAfter: 0 },
      bans: store,
      buddies: { store },
      logger: notes,
    })
    const told = await swear(server)

    expect<unknown[]>([told, notes.warnings]).toEqual([
      'Banned for swearing',
      [
        'Ban store failed: Store is unreachable',
        'Buddy store failed: Store is unreachable',
        'Ban store failed: Store is unreachable',
      ],
    ])

    await server.close()
  })

  test('turns logins away while the ban store is down if the zone asks for it', async (): Promise<void> => {
    const server = await host({
      bans: new DeadStore(),
      banOutage: 'refuse',
      logger: new Notes(),
    })
    const ann = await Player.connect(server.port)
    ann.send(LoginRequest.of('game', 'ann'))

    expect<LoginRefused>(await ann.next<LoginRefused>(LoginRefused)).toEqual(
      LoginRefused.of('Login is unavailable'),
    )

    await ann.quit()
    await server.close()
  })
})
