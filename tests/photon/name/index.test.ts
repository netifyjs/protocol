import { afterAll, describe, expect, test } from 'bun:test'

import { ServerBootstrap, type ServerChannel } from '@netifyjs/netify'

import {
  type AuthenticationAttempt,
  AuthenticationResult,
  TokenKeys,
  type TokenSettings,
} from '../../../src/photon/authentication/index.ts'
import {
  AuthenticateOnceRequest,
  AuthenticateOnceResponse,
  AuthenticateRequest,
  AuthenticateResponse,
  Credentials,
  CustomAuthentication,
  CustomAuthenticationType,
  ErrorCode,
  ErrorMessage,
  GetRegionsRequest,
  GetRegionsResponse,
  ServerRole,
} from '../../../src/photon/balancing/index.ts'
import { EncryptionMode } from '../../../src/photon/crypto/mode/index.ts'
import { ConnectionProtocol } from '../../../src/photon/crypto/protocol/index.ts'
import {
  NameServer,
  type NameServerConfig,
} from '../../../src/photon/name/index.ts'
import { Lobbyist } from '../../fixtures/lobbyist/index.ts'

/**
 * Keys the Name Server seals its tokens with
 */
const keys: TokenSettings = {
  tokenKey: 'name-test-token-key',
  hmacKey: 'name-test-hmac-key',
}

/**
 * Two regions, one of them in a cluster
 */
const config: NameServerConfig = {
  nodes: [
    { region: 'eu', address: '127.0.0.1', hostname: 'eu.master.test' },
    {
      region: 'us',
      cluster: 'east',
      address: '10.0.0.2',
      ports: { tcp: 4540 },
    },
  ],
  token: keys,
}

const servers: NameServer[] = []
const listeners: ServerChannel[] = []

/**
 * Starts a Name Server on a free loopback port
 * @param overrides settings that differ from the shared ones
 */
const listen = async (
  overrides: Partial<NameServerConfig> = {},
): Promise<number> => {
  const server = NameServer.of({ ...config, ...overrides })
  const listener = await new ServerBootstrap().childHandler(server.tcp()).bind({
    /**
     * Loopback only
     */
    hostname: '127.0.0.1',
    /**
     * Any free port
     */
    port: 0,
  })

  servers.push(server)
  listeners.push(listener)
  return listener.port
}

/**
 * The user id inside a token the Name Server issued
 * @param text the token as a client got it
 */
const holder = (text: string | null): string | null =>
  TokenKeys.authority(keys, TokenKeys.MASTER)?.verify(text).token?.userId ??
  null

const port = await listen()

afterAll(async (): Promise<void> => {
  for (const server of servers) {
    server.shutdown()
  }

  await Promise.all(
    listeners.map<Promise<void>>((listener: ServerChannel): Promise<void> =>
      listener.close(),
    ),
  )
})

describe('Photon Name Server', (): void => {
  test('sends an encrypted login on to the Master of its region', async (): Promise<void> => {
    const client = await Lobbyist.connect(port, ServerRole.NAME)
    await client.encrypt()

    const named = await client.ask<AuthenticateResponse>(
      AuthenticateRequest.full(Credentials.of('app', '1.0', 'EU', 'alice')),
      AuthenticateResponse,
      true,
    )
    const anonymous = await client.ask<AuthenticateResponse>(
      AuthenticateRequest.full(Credentials.of('app', '1.0', 'us/east')),
      AuthenticateResponse,
      true,
    )
    const lost = await client.ask<AuthenticateResponse>(
      AuthenticateRequest.full(Credentials.of('app', '1.0', 'mars')),
      AuthenticateResponse,
      true,
    )

    expect<unknown[]>([
      named.returnCode,
      named.travel.encrypted,
      named.grant?.address,
      named.grant?.userId,
      named.grant?.cluster,
      holder(named.grant?.token?.text() ?? null),
      anonymous.grant?.address,
      anonymous.grant?.cluster,
      anonymous.grant?.userId?.length,
      holder(anonymous.grant?.token?.text() ?? null),
      lost.returnCode,
    ]).toEqual([
      ErrorCode.OK,
      true,
      '127.0.0.1:4530',
      'alice',
      null,
      'alice',
      '10.0.0.2:4540',
      'east',
      36,
      anonymous.grant?.userId ?? '',
      ErrorCode.INVALID_REGION,
    ])

    await client.quit()
  })

  test('refuses a login in the clear and hangs up when encryption is required', async (): Promise<void> => {
    const strict = await listen({
      /**
       * Refuses logins in the clear
       */
      requireSecureConnection: true,
    })
    const client = await Lobbyist.connect(strict, ServerRole.NAME)

    const refused = await client.ask<AuthenticateResponse>(
      AuthenticateRequest.full(Credentials.of('app', '1.0', 'eu', 'alice')),
      AuthenticateResponse,
    )
    await client.gone

    expect<unknown[]>([refused.returnCode, refused.debugMessage]).toEqual([
      ErrorCode.SECURE_CONNECTION_REQUIRED,
      ErrorMessage.NAME_SERVER_SECURE_CONNECTION_REQUIRED,
    ])
  })

  test('answers authenticate once with secrets and the address of the asked transport', async (): Promise<void> => {
    const client = await Lobbyist.connect(port, ServerRole.NAME)
    const credentials = Credentials.of('app', '1.0', 'eu', 'bob')

    const clear = await client.ask<AuthenticateOnceResponse>(
      AuthenticateOnceRequest.of(
        ConnectionProtocol.UDP,
        EncryptionMode.PAYLOAD,
        credentials,
      ),
      AuthenticateOnceResponse,
    )
    await client.encrypt()
    const odd = await client.ask<AuthenticateOnceResponse>(
      AuthenticateOnceRequest.of(ConnectionProtocol.UDP, 99, credentials),
      AuthenticateOnceResponse,
      true,
    )
    const granted = await client.ask<AuthenticateOnceResponse>(
      AuthenticateOnceRequest.of(
        ConnectionProtocol.UDP,
        EncryptionMode.DATAGRAM,
        credentials,
      ),
      AuthenticateOnceResponse,
      true,
    )
    const token = TokenKeys.authority(keys, TokenKeys.MASTER)?.verify(
      granted.grant?.token?.text() ?? null,
    ).token

    expect<unknown[]>([
      clear.returnCode,
      odd.returnCode,
      granted.returnCode,
      granted.grant?.address,
      granted.grant?.userId,
      granted.grant?.encryptionData?.mode,
      granted.grant?.encryptionData?.encryptionSecret.length,
      token?.userId,
      token?.encryptionData?.encryptionSecret,
    ]).toEqual([
      ErrorCode.INVALID_AUTHENTICATION,
      ErrorCode.OPERATION_INVALID,
      ErrorCode.OK,
      '127.0.0.1:5055',
      'bob',
      EncryptionMode.DATAGRAM,
      32,
      'bob',
      granted.grant?.encryptionData?.encryptionSecret,
    ])

    await client.quit()
  })

  test('lists every region with the Master address for the transport', async (): Promise<void> => {
    const client = await Lobbyist.connect(port, ServerRole.NAME)

    const listed = await client.ask<GetRegionsResponse>(
      GetRegionsRequest.of('app'),
      GetRegionsResponse,
    )

    expect<unknown[]>([listed.regions, listed.addresses]).toEqual([
      ['eu', 'us/east'],
      ['127.0.0.1:4530', '10.0.0.2:4540'],
    ])

    await client.quit()
  })

  test('takes the user id a custom authentication provider returns and reports its refusals', async (): Promise<void> => {
    const custom = await listen({
      /**
       * Custom authentication through one provider
       */
      authentication: {
        /**
         * Switches custom authentication on
         */
        enabled: true,
        /**
         * One provider for the custom type
         */
        providers: {
          [CustomAuthenticationType.CUSTOM]: {
            /**
             * Lets in whoever knows the password
             * @param attempt what the client sent
             */
            authenticate: (
              attempt: AuthenticationAttempt,
            ): Promise<AuthenticationResult> =>
              Promise.resolve<AuthenticationResult>(
                attempt.parameters === 'password=right'
                  ? AuthenticationResult.ok({
                      userId: 'carol',
                      nickname: 'Carol',
                    })
                  : AuthenticationResult.failed('Wrong password', 2),
              ),
          },
        },
      },
    })
    const client = await Lobbyist.connect(custom, ServerRole.NAME)
    await client.encrypt()

    /**
     * A login with a password
     * @param password what the client claims
     */
    const login = (password: string): Promise<AuthenticateResponse> =>
      client.ask<AuthenticateResponse>(
        AuthenticateRequest.full(
          Credentials.of(
            'app',
            '1.0',
            'eu',
            'someone',
            CustomAuthentication.of(
              CustomAuthenticationType.CUSTOM,
              `password=${password}`,
            ),
          ),
        ),
        AuthenticateResponse,
        true,
      )

    const wrong = await login('wrong')
    const right = await login('right')

    expect<unknown[]>([
      wrong.returnCode,
      wrong.debugMessage,
      right.returnCode,
      right.grant?.userId,
      right.grant?.nickname,
      holder(right.grant?.token?.text() ?? null),
    ]).toEqual([
      ErrorCode.CUSTOM_AUTHENTICATION_FAILED,
      'Wrong password',
      ErrorCode.OK,
      'carol',
      'Carol',
      'carol',
    ])

    await client.quit()
  })
})
