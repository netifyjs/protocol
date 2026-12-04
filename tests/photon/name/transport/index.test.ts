import { afterAll, describe, expect, test } from 'bun:test'

import {
  AuthenticateRequest,
  AuthenticateResponse,
  Credentials,
  ErrorCode,
  GetRegionsRequest,
  GetRegionsResponse,
  ServerRole,
} from '../../../../src/photon/balancing/index.ts'
import { Subprotocol } from '../../../../src/photon/websocket/subprotocol/index.ts'
import { desk, strike } from '../../../fixtures/capital/index.ts'
import { Lobbyist } from '../../../fixtures/lobbyist/index.ts'

afterAll(strike)

/**
 * Asks for the regions, logs in and hangs up
 * @param client a connected client
 * @param encrypt whether the login needs a key exchange first
 */
const visit = async (
  client: Lobbyist,
  encrypt: boolean,
): Promise<unknown[]> => {
  const regions = await client.ask<GetRegionsResponse>(
    GetRegionsRequest.of('app'),
    GetRegionsResponse,
  )
  if (encrypt) await client.encrypt()

  const login = await client.ask<AuthenticateResponse>(
    AuthenticateRequest.full(Credentials.of('app', '1.0', 'eu', 'dana')),
    AuthenticateResponse,
    encrypt,
  )
  await client.quit()

  return [
    regions.addresses,
    login.returnCode,
    login.grant?.address,
    login.grant?.userId,
  ]
}

describe('Photon Name Server transports', (): void => {
  test('serves UDP clients and WebSocket clients in every serialisation', async (): Promise<void> => {
    const ports = await desk()

    const udp = await visit(
      await Lobbyist.beam(ports.udp, ServerRole.NAME),
      true,
    )
    const old = await visit(
      await Lobbyist.browse(ports.web, ServerRole.NAME, {
        /**
         * What the frames carry
         */
        protocol: Subprotocol.GP_BINARY_V16,
      }),
      true,
    )
    const binary = await visit(
      await Lobbyist.browse(ports.web, ServerRole.NAME),
      true,
    )
    const json = await visit(
      await Lobbyist.browse(ports.web, ServerRole.NAME, {
        /**
         * What the frames carry
         */
        protocol: Subprotocol.JSON,
      }),
      false,
    )
    const secure = await visit(
      await Lobbyist.browse(ports.secure, ServerRole.NAME, {}, true),
      false,
    )

    expect<unknown[]>([udp, old, binary, json, secure]).toEqual([
      [['127.0.0.1:5055'], ErrorCode.OK, '127.0.0.1:5055', 'dana'],
      [
        ['ws://eu.master.test:9090'],
        ErrorCode.OK,
        'ws://eu.master.test:9090',
        'dana',
      ],
      [
        ['ws://eu.master.test:9090'],
        ErrorCode.OK,
        'ws://eu.master.test:9090',
        'dana',
      ],
      [
        ['ws://eu.master.test:9090'],
        ErrorCode.OK,
        'ws://eu.master.test:9090',
        'dana',
      ],
      [
        ['wss://eu.master.test:19090'],
        ErrorCode.OK,
        'wss://eu.master.test:19090',
        'dana',
      ],
    ])
  })

  test('serves binary and JSON clients over TLS', async (): Promise<void> => {
    const ports = await desk()

    const binary = await visit(
      await Lobbyist.browse(
        ports.sealed,
        ServerRole.NAME,
        {},
        true,
        null,
        true,
      ),
      false,
    )
    const json = await visit(
      await Lobbyist.browse(
        ports.sealed,
        ServerRole.NAME,
        {
          /**
           * What the frames carry
           */
          protocol: Subprotocol.JSON,
        },
        true,
        null,
        true,
      ),
      false,
    )

    expect<unknown[]>([binary, json]).toEqual([
      [
        ['wss://eu.master.test:19090'],
        ErrorCode.OK,
        'wss://eu.master.test:19090',
        'dana',
      ],
      [
        ['wss://eu.master.test:19090'],
        ErrorCode.OK,
        'wss://eu.master.test:19090',
        'dana',
      ],
    ])
  })

  test('hangs up on clients that stay silent', async (): Promise<void> => {
    const ports = await desk({
      /**
       * Gives silent clients a few ms
       */
      inactivityTimeout: 30,
    })
    const tcp = await Lobbyist.connect(ports.port, ServerRole.NAME)
    const web = await Lobbyist.browse(ports.web, ServerRole.NAME)

    await Promise.all([tcp.gone, web.gone])

    expect<boolean[]>([
      tcp.channel?.isActive ?? false,
      web.channel?.isActive ?? false,
    ]).toEqual([false, false])
  })
})
