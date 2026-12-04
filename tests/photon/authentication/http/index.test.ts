import { afterAll, describe, expect, test } from 'bun:test'

import {
  HttpAuthenticationProvider,
  type HttpAuthenticationOptions,
} from '../../../../src/photon/authentication/index.ts'
import {
  AuthenticateRequest,
  AuthenticateResponse,
  Credentials,
  CustomAuthentication,
  CustomAuthenticationType,
  ErrorCode,
  ServerRole,
} from '../../../../src/photon/balancing/index.ts'
import {
  PhotonDictionary,
  PhotonValue,
  Shape,
} from '../../../../src/photon/binary/index.ts'
import { desk, strike } from '../../../fixtures/capital/index.ts'
import { Lobbyist } from '../../../fixtures/lobbyist/index.ts'
import {
  Webhook,
  type WebhookCall,
  type WebhookReply,
} from '../../../fixtures/webhook/index.ts'

/**
 * Answers by the user a request names
 * @param call what the Name Server asked
 */
const judge = (call: WebhookCall): WebhookReply | null => {
  const user = new URL(call.uri, 'http://localhost').searchParams.get('user')

  switch (user) {
    case 'carol':
      return {
        body: JSON.stringify({
          ResultCode: 1,
          UserId: 'carol-7',
          Nickname: 'Carol',
          Data: { level: 3 },
        }),
      }
    case 'mallory':
      return {
        body: JSON.stringify({ ResultCode: 2, Message: 'Bad password' }),
      }
    case 'garbled':
      return { body: 'this is no JSON' }
    case 'blank':
      return { body: '   ' }
    case 'broken':
      return { status: 500, body: '' }
    case 'slow':
      return null
    default:
      return { body: JSON.stringify({ ResultCode: 1 }) }
  }
}

const webhook = await Webhook.open(judge)

/**
 * A Name Server whose custom authentication asks the web service
 * @param options what differs from a plain GET to the service
 */
const guarded = async (
  options: Partial<HttpAuthenticationOptions> = {},
): Promise<number> => {
  const ports = await desk({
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
        [CustomAuthenticationType.CUSTOM]: new HttpAuthenticationProvider({
          /**
           * Where the local web service listens
           */
          url: `${webhook.url}/auth`,
          /**
           * A secret sent with every request
           */
          pairs: { secret: 'shared' },
          /**
           * Gives the web service a few ms
           */
          timeout: 60,
          ...options,
        }),
      },
    },
  })

  return ports.port
}

/**
 * Logs in with custom authentication and hangs up
 * @param port where the Name Server listens
 * @param parameters query string the client sends, or null
 * @param data body the client sends, or null
 */
const login = async (
  port: number,
  parameters: string | null,
  data: PhotonValue | null = null,
): Promise<unknown[]> => {
  const client = await Lobbyist.connect(port, ServerRole.NAME)
  await client.encrypt()

  const reply = await client.ask<AuthenticateResponse>(
    AuthenticateRequest.full(
      Credentials.of(
        'app',
        '1.0',
        'eu',
        'someone',
        CustomAuthentication.of(
          CustomAuthenticationType.CUSTOM,
          parameters,
          data,
        ),
      ),
    ),
    AuthenticateResponse,
    true,
  )
  await client.quit()

  const level = reply.grant?.data?.get('level') ?? null

  return reply.succeeded
    ? [
        reply.returnCode,
        reply.grant?.userId,
        reply.grant?.nickname,
        level instanceof PhotonValue ? level.data : level,
      ]
    : [
        reply.returnCode,
        reply.debugMessage?.replace(/JSON Parse error.*$/u, 'JSON Parse error'),
      ]
}

afterAll(async (): Promise<void> => {
  await strike()
  await webhook.stop()
})

describe('HTTP custom authentication', (): void => {
  test('takes what the web service says about a login', async (): Promise<void> => {
    const port = await guarded()
    const mark = webhook.calls.length

    const outcomes = [
      await login(port, 'user=carol&secret=mine'),
      await login(port, 'user=mallory'),
      await login(port, 'user=garbled'),
      await login(port, 'user=blank'),
      await login(port, 'user=broken'),
      await login(port, 'user=slow'),
      await login(
        port,
        'user=poster',
        PhotonValue.dictionary(
          PhotonDictionary.of(Shape.string(), Shape.string()).set(
            'ticket',
            'abc',
          ),
        ),
      ),
    ]
    const calls = webhook.calls.slice(mark)

    expect<unknown[]>([
      outcomes,
      [calls[0]?.method, calls[0]?.uri],
      [calls[6]?.method, calls[6]?.uri, calls[6]?.type, calls[6]?.body],
    ]).toEqual([
      [
        [ErrorCode.OK, 'carol-7', 'Carol', 3],
        [ErrorCode.CUSTOM_AUTHENTICATION_FAILED, 'Bad password'],
        [
          ErrorCode.CUSTOM_AUTHENTICATION_FAILED,
          'Custom authentication deserialization failed: JSON Parse error',
        ],
        [
          ErrorCode.CUSTOM_AUTHENTICATION_FAILED,
          'Custom authentication got empty response string.',
        ],
        [
          ErrorCode.CUSTOM_AUTHENTICATION_FAILED,
          'Custom authentication service error: Error',
        ],
        [
          ErrorCode.CUSTOM_AUTHENTICATION_FAILED,
          'Custom authentication service error: RequestTimeout',
        ],
        [ErrorCode.OK, 'someone', null, null],
      ],
      ['GET', '/auth?secret=shared&user=carol'],
      [
        'POST',
        '/auth?secret=shared&user=poster',
        'application/json',
        '{"ticket":"abc"}',
      ],
    ])
  })

  test('sends one JSON body on request and lets players in past a dead service', async (): Promise<void> => {
    const merged = await guarded({
      /**
       * Everything goes out as one JSON body
       */
      forwardAsJson: true,
    })
    const lenient = await guarded({
      /**
       * Lets players in past a dead service
       */
      rejectIfUnavailable: false,
    })
    const mark = webhook.calls.length

    const posted = await login(merged, 'user=carol')
    const waved = await login(lenient, 'user=broken')
    const call = webhook.calls[mark]

    expect<unknown[]>([
      posted,
      [call?.method, call?.uri, JSON.parse(call?.body ?? 'null')],
      waved,
    ]).toEqual([
      [ErrorCode.OK, 'someone', null, null],
      ['POST', '/auth', { user: 'carol', secret: 'shared' }],
      [ErrorCode.OK, 'someone', null, null],
    ])
  })

  test('queues logins, turns away the overflow and leaves a failing service alone', async (): Promise<void> => {
    const port = await guarded({
      /**
       * A queue small enough to fill
       */
      queue: {
        /**
         * One request at a time
         */
        concurrency: 1,
        /**
         * One request may wait
         */
        capacity: 1,
        /**
         * Waiting ends after a few ms
         */
        queueTimeout: 20,
        /**
         * One timeout takes the queue offline
         */
        maxTimeouts: 1,
      },
    })

    const [running, waiting, overflow] = await Promise.all([
      login(port, 'user=slow'),
      login(port, 'user=slow&turn=2'),
      login(port, 'user=slow&turn=3'),
    ])
    const after = await login(port, 'user=carol')

    expect<unknown[]>([running, waiting, overflow, after]).toEqual([
      [
        ErrorCode.CUSTOM_AUTHENTICATION_FAILED,
        'Custom authentication service error: RequestTimeout',
      ],
      [
        ErrorCode.CUSTOM_AUTHENTICATION_FAILED,
        'Custom authentication service error: QueueTimeout',
      ],
      [
        ErrorCode.CUSTOM_AUTHENTICATION_FAILED,
        'Custom authentication service error: QueueFull',
      ],
      [
        ErrorCode.CUSTOM_AUTHENTICATION_FAILED,
        'Custom authentication service error: Offline',
      ],
    ])
  })
})
