import { describe, expect, test } from 'bun:test'

import { ServerBootstrap, type Channel } from '@netifyjs/netify'

import { PacketDispatcher } from '../../../../src/index.ts'
import {
  type BanRecord,
  type BanStore,
  ClientDisconnectionEvent,
  DisconnectionReason,
  GenericMessageRequest,
  GenericMessageResponse,
  InitBuddyListRequest,
  InitBuddyListResponse,
  type Member,
  type RosterRecord,
  type RosterStore,
  SmartFox2X,
  type SmartFox2XCodec,
  Zones,
} from '../../../../src/smartfox/x2/index.ts'
import { Notes } from '../../../fixtures/tally/index.ts'
import { Visitor } from '../../../fixtures/visitor/index.ts'

/**
 * A ban store and buddy store that can't be reached
 * @class
 */
class DeadStore implements BanStore, RosterStore {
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
  public load(): Promise<RosterRecord | null> {
    return Promise.reject(new Error('Store is unreachable'))
  }
}

describe('SmartFoxServer 2X with stores that fail', (): void => {
  test('logs each failure, lets the player in unless the zone refuses, reports the buddy list and still puts a banned player out', async (): Promise<void> => {
    const store = new DeadStore()
    const notes = new Notes()
    const protocol = SmartFox2X.server()
    const zones = Zones.of(protocol, {
      game: {
        words: {
          words: ['darn'],
          mask: null,
          warningsBeforeKick: 0,
          kicksBeforeBan: 0,
          delaySeconds: 0,
        },
        bans: store,
        buddies: { store },
        logger: notes,
      },
      strict: { bans: store, banOutage: 'refuse', logger: new Notes() },
    })
    const dispatcher = zones.serve(PacketDispatcher.of<Member>())
    const server = await new ServerBootstrap()
      .childHandler((channel: Channel): void => {
        channel.pipeline
          .addLast<SmartFox2XCodec>('smartfox', protocol.codec())
          .addLast<PacketDispatcher<Member>>('zone', dispatcher)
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

    const shut = await Visitor.connect(server.port)
    const refused = await shut.login('ann', 'strict')
    await shut.quit()

    const ann = await Visitor.named(server.port, 'ann')
    ann.send(InitBuddyListRequest.of())
    const list = await ann.next<InitBuddyListResponse>(InitBuddyListResponse)
    ann.send(GenericMessageRequest.privateMessage('darn', ann.id))
    const told = await ann.next<GenericMessageResponse>(GenericMessageResponse)
    const end = await ann.next<ClientDisconnectionEvent>(
      ClientDisconnectionEvent,
    )
    await ann.gone

    expect<unknown[]>([
      refused.error?.code,
      list.error === null,
      told.message,
      end.reason,
      notes.warnings,
    ]).toEqual([
      8,
      false,
      'Too much swearing: you are banned',
      DisconnectionReason.BAN,
      [
        'Ban store failed: Store is unreachable',
        'Ban store failed: Store is unreachable',
        'Buddy store failed: Store is unreachable',
        'Ban store failed: Store is unreachable',
      ],
    ])

    await zones.shutdown()
    await server.close()
  })
})
