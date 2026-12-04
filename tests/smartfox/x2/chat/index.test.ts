import { describe, expect, test } from 'bun:test'

import {
  ServerBootstrap,
  type Channel,
  type ServerChannel,
} from '@netifyjs/netify'

import { PacketDispatcher } from '../../../../src/index.ts'
import {
  type CounterStore,
  GenericMessageRequest,
  GenericMessageResponse,
  type Member,
  SmartFox2X,
  type SmartFox2XCodec,
  Zones,
} from '../../../../src/smartfox/x2/index.ts'
import { FlakyCounters, Notes } from '../../../fixtures/tally/index.ts'
import { Visitor } from '../../../fixtures/visitor/index.ts'

/**
 * A server and the zones behind it
 */
type Host = {
  /**
   * The zones under test
   */
  readonly zones: Zones

  /**
   * The listening server
   */
  readonly server: ServerChannel
}

/**
 * Starts a server whose game zone counts swearing in a store
 * @param counters where warnings and kicks are counted
 * @param logger hears about a store that fails
 */
const host = async (counters: CounterStore, logger: Notes): Promise<Host> => {
  const protocol = SmartFox2X.server()
  const zones = Zones.of(protocol, {
    game: {
      words: {
        words: ['darn'],
        mask: null,
        warningsBeforeKick: 2,
        kicksBeforeBan: 1,
        delaySeconds: 0,
      },
      counters,
      logger,
    },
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

  return { zones, server }
}

/**
 * Says a listed word and gives what the server answers
 * @param visitor who's swearing
 */
const swear = async (visitor: Visitor): Promise<string> => {
  visitor.send(GenericMessageRequest.privateMessage('darn', visitor.id))

  return (await visitor.next<GenericMessageResponse>(GenericMessageResponse))
    .message
}

describe('SmartFoxServer 2X with a counter store', (): void => {
  test('carries warnings and kicks over a reconnect and onto a second server, then counts in memory once the store breaks', async (): Promise<void> => {
    const counters = new FlakyCounters()
    const notes = new Notes()
    const first = await host(counters, notes)
    const second = await host(counters, notes)

    const heard: string[] = []
    let ann = await Visitor.named(first.server.port, 'ann')
    heard.push(await swear(ann), await swear(ann))
    await ann.quit()

    ann = await Visitor.named(second.server.port, 'ann')
    heard.push(await swear(ann))
    await ann.gone

    ann = await Visitor.named(first.server.port, 'ann')
    heard.push(await swear(ann), await swear(ann), await swear(ann))
    await ann.gone

    expect<unknown[]>([heard, notes.warnings]).toEqual([
      [
        'Stop swearing or you will be banned',
        'Stop swearing or you will be banned',
        'Swearing not allowed: you are being kicked',
        'Stop swearing or you will be banned',
        'Stop swearing or you will be banned',
        'Too much swearing: you are banned',
      ],
      [],
    ])

    counters.broken = true
    const bob = await Visitor.named(second.server.port, 'bob')
    expect<unknown[]>([await swear(bob), notes.warnings]).toEqual([
      'Stop swearing or you will be banned',
      ['Counter store failed: Store is unreachable'],
    ])

    await bob.quit()
    await Promise.all([first.zones.shutdown(), second.zones.shutdown()])
    await Promise.all([first.server.close(), second.server.close()])
  })
})
