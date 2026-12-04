import { afterAll, describe, expect, test } from 'bun:test'

import { type HandlerContext, InboundHandlerAdapter } from '@netifyjs/netify'

import {
  ErrorCode,
  ErrorMessage,
  OperationCode,
  ParameterCode,
  WebRpcRequest,
  WebRpcResponse,
} from '../../../../src/photon/balancing/index.ts'
import {
  PhotonDictionary,
  PhotonHashtable,
  PhotonValue,
  Shape,
} from '../../../../src/photon/binary/index.ts'
import { ParameterTable } from '../../../../src/photon/binary/parameters/index.ts'
import { OperationRequest } from '../../../../src/photon/binary/request/index.ts'
import { OperationResponse } from '../../../../src/photon/binary/response/index.ts'
import { Travel } from '../../../../src/photon/balancing/travel/index.ts'
import { Envelope } from '../../../../src/photon/envelope/index.ts'
import { HttpWebRpcService } from '../../../../src/photon/master/index.ts'
import { JsonValues } from '../../../../src/photon/message/json/values/index.ts'
import { enter, stage, strike } from '../../../fixtures/capital/index.ts'
import type { Lobbyist } from '../../../fixtures/lobbyist/index.ts'
import {
  Webhook,
  type WebhookCall,
  type WebhookReply,
} from '../../../fixtures/webhook/index.ts'

const webhook = await Webhook.open((call: WebhookCall): WebhookReply | null => {
  if (call.uri.startsWith('/rpc/score')) {
    return {
      body: JSON.stringify({
        ResultCode: 123,
        Message: 'Hello World',
        Data: { total: 9, names: ['ada'] },
      }),
    }
  }

  if (call.uri.startsWith('/rpc/text')) {
    return { body: '{"resultcode":"7","Data":{}}' }
  }

  if (call.uri.startsWith('/rpc/empty')) return { body: '' }
  if (call.uri.startsWith('/rpc/garbled')) return { body: 'no JSON here' }
  if (call.uri.startsWith('/rpc/nothing')) return { body: 'null' }
  if (call.uri.startsWith('/rpc/wide')) return { body: '{"ResultCode":256}' }
  if (call.uri.startsWith('/rpc/silent')) return null

  return { status: 404, body: 'Not found' }
})

/**
 * Keeps every WebRPC response as it came off the wire
 * @class
 */
class Tap extends InboundHandlerAdapter {
  /**
   * Return code, debug message and parameters of each response so far
   */
  public readonly seen: unknown[][]

  /**
   * Starts empty
   */
  public constructor() {
    super()

    this.seen = []
  }

  /**
   * Notes a response and passes it on
   * @param context the connection
   * @param message whatever the message layer read
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (
      message instanceof Envelope &&
      message.message instanceof OperationResponse
    ) {
      const response = message.message
      const data = response.parameters.get(ParameterCode.WEB_RPC_PARAMETERS)

      this.seen.push([
        response.returnCode,
        response.debugMessage?.replaceAll(webhook.url, 'http://service') ??
          null,
        response.parameters.get(ParameterCode.URI_PATH)?.data ?? null,
        response.parameters.get(ParameterCode.WEB_RPC_RETURN_CODE)?.data ??
          null,
        response.parameters.get(ParameterCode.WEB_RPC_RETURN_MESSAGE)?.data ??
          null,
        data === null ? 'absent' : JsonValues.write(data),
      ])
    }

    return context.fireChannelRead(message)
  }
}

/**
 * A logged in client with a tap on its responses
 * @param port where the Master listens
 * @param userId who to log in as
 * @param authCookie what custom authentication left behind
 */
const tapped = async (
  port: number,
  userId: string,
  authCookie: Readonly<Record<string, unknown>> | null = null,
): Promise<[Lobbyist, Tap]> => {
  const client = await enter(port, userId, authCookie)
  const tap = new Tap()
  client.channel?.pipeline.addBefore<Tap>('codec', 'tap', tap)

  return [client, tap]
}

/**
 * One call and nothing kept of the typed answer
 * @param client who's calling
 * @param request path, parameters and flags
 */
const call = async (
  client: Lobbyist,
  request: WebRpcRequest,
): Promise<void> => {
  await client.ask<WebRpcResponse>(request, WebRpcResponse)
}

/**
 * A call that names no path
 * @param client who's calling
 */
const pathless = async (client: Lobbyist): Promise<void> => {
  client.channel?.writeAndFlushSync(
    Travel.reliable(0, false).wrap<OperationRequest>(
      OperationRequest.of(OperationCode.WEB_RPC, ParameterTable.of()),
    ),
  )
  await client.next<WebRpcResponse>(WebRpcResponse)
}

/**
 * Parameters a client sends as a dictionary of text keys
 */
const points = (): PhotonValue =>
  PhotonValue.dictionary(
    PhotonDictionary.of(Shape.string(), Shape.any()).set(
      'points',
      PhotonValue.int(5),
    ),
  )

afterAll(async (): Promise<void> => {
  await strike()
  await webhook.stop()
})

describe('Photon Master Server WebRPC', (): void => {
  test('refuses calls without a service', async (): Promise<void> => {
    const { port } = await stage()
    const [lonely, tap] = await tapped(port, 'lonely')

    const unset = [
      ErrorCode.OPERATION_DENIED,
      ErrorMessage.RPC_IS_NOT_SETUP,
      null,
      null,
      null,
      'absent',
    ]

    await call(lonely, WebRpcRequest.of('score'))
    await pathless(lonely)

    expect<unknown[]>(tap.seen).toEqual([unset, unset])

    await lonely.quit()
  })

  test('posts the request Photon posts', async (): Promise<void> => {
    const sent = webhook.calls.length
    const { port } = await stage({
      /**
       * Calls the local web service
       */
      rpc: new HttpWebRpcService({
        /**
         * A base address with URL tags and a query string
         */
        baseUrl: `${webhook.url}/{Cloud}?key={AppId}&v={AppVersion}&r={Region}`,
        /**
         * Spaces the URL tag loses
         */
        appId: ' my app ',
        /**
         * Version in the body and the URL
         */
        appVersion: '1.2',
        /**
         * Region in the body and the URL
         */
        region: 'eu',
        /**
         * Stands in for the first path segment
         */
        cloud: 'rpc',
      }),
    })
    const [known, answers] = await tapped(port, 'known', { secret: 's' })
    const [plain] = await tapped(port, 'plain')

    await call(known, WebRpcRequest.of('score?round=2', points(), 0x02))
    await call(known, WebRpcRequest.of('score', points(), 0x01))
    await call(plain, WebRpcRequest.of('score', null, 0x02))
    await call(
      plain,
      WebRpcRequest.of(
        'score',
        PhotonValue.hashtable(
          PhotonHashtable.of().set(
            PhotonValue.string('points'),
            PhotonValue.int(5),
          ),
        ),
      ),
    )
    await call(plain, WebRpcRequest.of('text', PhotonValue.string('seven')))

    const environment = { AppId: ' my app ', AppVersion: '1.2', Region: 'eu' }
    const tail = 'key=myapp&v=1.2&r=eu'

    expect<unknown[]>(
      webhook.calls
        .slice(sent)
        .map<unknown[]>((made: WebhookCall): unknown[] => [
          made.method,
          made.uri,
          made.type,
          made.accept,
          JSON.parse(made.body),
        ]),
    ).toEqual([
      [
        'POST',
        `/rpc/score?round=2&${tail}`,
        'application/json',
        'application/json',
        {
          points: 5,
          ...environment,
          UserId: 'known',
          AuthCookie: { secret: 's' },
        },
      ],
      [
        'POST',
        `/rpc/score?${tail}`,
        'application/json',
        'application/json',
        { points: 5, ...environment, UserId: 'known' },
      ],
      [
        'POST',
        `/rpc/score?${tail}`,
        'application/json',
        'application/json',
        { ...environment, UserId: 'plain', AuthCookie: null },
      ],
      [
        'POST',
        `/rpc/score?${tail}`,
        'application/json',
        'application/json',
        { ...environment, UserId: 'plain', RpcParams: { points: 5 } },
      ],
      [
        'POST',
        `/rpc/text?${tail}`,
        'application/json',
        'application/json',
        { ...environment, UserId: 'plain', RpcParams: 'seven' },
      ],
    ])
    expect<unknown[]>(answers.seen).toEqual([
      [
        ErrorCode.OK,
        '{"total":9,"names":["ada"]}',
        'score',
        123,
        'Hello World',
        { total: 9, names: ['ada'] },
      ],
      [
        ErrorCode.OK,
        '{"total":9,"names":["ada"]}',
        'score',
        123,
        'Hello World',
        { total: 9, names: ['ada'] },
      ],
    ])

    await Promise.all([known.quit(), plain.quit()])
  })

  test('words every failure the way Photon does', async (): Promise<void> => {
    const { port } = await stage({
      /**
       * Calls the local web service
       */
      rpc: new HttpWebRpcService({
        /**
         * A base address without a query string
         */
        baseUrl: `${webhook.url}/rpc`,
        /**
         * Gives the web service a few ms
         */
        timeout: 60,
        /**
         * Goes offline after the second timeout
         */
        queue: {
          /**
           * Two timeouts in a row
           */
          maxTimeouts: 2,
        },
      }),
    })
    const [caller, tap] = await tapped(port, 'caller')

    for (const path of [
      'text',
      'empty',
      'garbled',
      'nothing',
      'wide',
      'missing',
      'silent',
      'silent',
      'score',
    ]) {
      await call(caller, WebRpcRequest.of(path))
    }

    await pathless(caller)

    const failed = ErrorCode.EXTERNAL_HTTP_CALL_FAILED
    const blank = [null, null, null, 'absent']

    expect<unknown[]>(tap.seen).toEqual([
      [ErrorCode.OK, null, 'text', 7, null, 'absent'],
      [
        failed,
        'WebRpc response for request to address http://service/rpc/empty? is empty',
        ...blank,
      ],
      [
        failed,
        'WebRpc failed to deserialize resonse. Uri=http://service/rpc/garbled? response=no JSON here error=JSON Parse error: Unexpected identifier "no"',
        ...blank,
      ],
      [
        failed,
        'WebRpc response for request to address http://service/rpc/nothing? has wrong format: null',
        ...blank,
      ],
      [
        failed,
        'WebRpc failed to deserialize resonse. Uri=http://service/rpc/wide? response={"ResultCode":256} error=ResultCode is no byte',
        ...blank,
      ],
      [
        failed,
        "webRpc request to address 'http://service/rpc/missing?' failed. HttpQueueResult:Error, WebStatus:ProtocolError, Exception :The remote server returned an error: (404) Answer.",
        ...blank,
      ],
      [
        failed,
        "webRpc request to address 'http://service/rpc/silent?' failed. HttpQueueResult:RequestTimeout, WebStatus:Timeout, Exception :The operation has timed out",
        ...blank,
      ],
      [
        failed,
        "webRpc request to address 'http://service/rpc/silent?' failed. HttpQueueResult:RequestTimeout, WebStatus:Timeout, Exception :The operation has timed out",
        ...blank,
      ],
      [
        failed,
        "webRpc request to address 'http://service/rpc/score?' failed. HttpQueueResult:Offline",
        ...blank,
      ],
      [
        ErrorCode.OPERATION_INVALID,
        'Invalid RPC request format: Missing value 209',
        ...blank,
      ],
    ])

    await caller.quit()
  })

  test('caps the calls one client makes in a second', async (): Promise<void> => {
    let now = 5_000
    const { port } = await stage({
      /**
       * Calls the local web service
       */
      rpc: new HttpWebRpcService({ baseUrl: `${webhook.url}/rpc` }),
      /**
       * Two calls a second
       */
      webRpcHttpCallsLimit: 2,
      /**
       * A clock the test moves by hand
       */
      clock: (): number => now,
    })
    const [caller, tap] = await tapped(port, 'caller')

    for (let made = 0; made < 3; made += 1) {
      await call(caller, WebRpcRequest.of('text'))
    }

    now += 1_000
    await call(caller, WebRpcRequest.of('text'))

    expect<unknown[]>(
      tap.seen.map<unknown[]>((answer: unknown[]): unknown[] =>
        answer.slice(0, 2),
      ),
    ).toEqual([
      [ErrorCode.OK, null],
      [ErrorCode.OK, null],
      [
        ErrorCode.HTTP_LIMIT_REACHED,
        ErrorMessage.HTTP_FORWARDED_OPERATIONS_LIMIT_REACHED,
      ],
      [ErrorCode.OK, null],
    ])

    await caller.quit()
  })
})
