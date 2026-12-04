import { afterAll, describe, expect, test } from 'bun:test'

import {
  ErrorCode,
  ErrorMessage,
  OperationCode,
  type PacketAdapter,
  Travel,
  WebRpcRequest,
  WebRpcResponse,
} from '../../../../src/photon/balancing/index.ts'
import {
  PhotonDictionary,
  PhotonValue,
  Shape,
} from '../../../../src/photon/binary/index.ts'
import { ParameterTable } from '../../../../src/photon/binary/parameters/index.ts'
import { OperationRequest } from '../../../../src/photon/binary/request/index.ts'
import { HttpWebRpcService } from '../../../../src/photon/game/index.ts'
import { JsonValues } from '../../../../src/photon/message/json/values/index.ts'
import { Arcade, type Player, verdict } from '../../../fixtures/arcade/index.ts'
import {
  Webhook,
  type WebhookCall,
  type WebhookReply,
} from '../../../fixtures/webhook/index.ts'

const webhook = await Webhook.open((): WebhookReply => ({
  body: JSON.stringify({
    ResultCode: 123,
    Message: 'Hello World',
    Data: { total: 9 },
  }),
}))
const lonely = Arcade.open()
const broken = Arcade.open({
  /**
   * A service whose every call throws
   */
  rpc: {
    /**
     * Fails the way a lost database would
     */
    call: (): Promise<never> => Promise.reject(new Error('Database is down')),
  },
})
const arcade = Arcade.open({
  /**
   * Calls the local web service
   */
  rpc: new HttpWebRpcService({ baseUrl: `${webhook.url}/rpc` }),
  /**
   * Two calls a second
   */
  webRpcHttpCallsLimit: 2,
})

/**
 * Sends a call that names no path and gives the answer
 * @param player who's calling
 */
const pathless = (player: Player): Promise<PacketAdapter> => {
  player.channel.writeAndFlushSync(
    Travel.reliable(0, false).wrap<OperationRequest>(
      OperationRequest.of(OperationCode.WEB_RPC, ParameterTable.of()),
    ),
  )

  return player.next()
}

afterAll(async (): Promise<void> => {
  await lonely.close()
  await broken.close()
  await arcade.close()
  await webhook.stop()
})

describe('Photon Game Server WebRPC', (): void => {
  test('refuses calls without a service and reports one that throws', async (): Promise<void> => {
    const ann = await lonely.dial('ann')
    const cat = await broken.dial('cat')
    const disabled = [
      ErrorCode.OPERATION_INVALID,
      ErrorMessage.WEB_RPC_IS_NOT_ENABLED,
    ]

    expect<unknown[]>([
      verdict(await ann.ask(WebRpcRequest.of('score'))),
      verdict(await pathless(ann)),
      verdict(await cat.ask(WebRpcRequest.of('score'))),
    ]).toEqual([
      disabled,
      disabled,
      [
        ErrorCode.EXTERNAL_HTTP_CALL_FAILED,
        'Exception during RPC request handling. Exception Msg:Database is down',
      ],
    ])
  })

  test('posts a call for its user and hands back the answer', async (): Promise<void> => {
    const sent = webhook.calls.length
    const ann = await arcade.dial('ann')

    const answer = await ann.ask(
      WebRpcRequest.of(
        'score?round=2',
        PhotonValue.dictionary(
          PhotonDictionary.of(Shape.string(), Shape.any()).set(
            'points',
            PhotonValue.int(5),
          ),
        ),
        0x02,
      ),
    )
    if (!(answer instanceof WebRpcResponse)) throw new Error('No WebRPC answer')

    expect<unknown[]>([
      answer.returnCode,
      answer.uriPath,
      answer.resultCode,
      answer.message,
      answer.parameters === null ? null : JsonValues.write(answer.parameters),
    ]).toEqual([ErrorCode.OK, 'score', 123, 'Hello World', { total: 9 }])
    expect<unknown[]>(
      webhook.calls
        .slice(sent)
        .map<unknown[]>((made: WebhookCall): unknown[] => [
          made.method,
          made.uri,
          JSON.parse(made.body),
        ]),
    ).toEqual([
      [
        'POST',
        '/rpc/score?round=2&',
        {
          points: 5,
          AppId: '',
          AppVersion: '',
          Region: '',
          UserId: 'ann',
          AuthCookie: null,
        },
      ],
    ])
  })

  test('caps the calls one client makes in a second', async (): Promise<void> => {
    const bob = await arcade.dial('bob')
    const limited = [
      ErrorCode.HTTP_LIMIT_REACHED,
      'Limit (2 per second) of WebRPC requests or operation calls with HttpForward flag are reached',
    ]

    const answers = [
      verdict(await bob.ask(WebRpcRequest.of('score'))),
      verdict(await bob.ask(WebRpcRequest.of('score'))),
      verdict(await bob.ask(WebRpcRequest.of('score'))),
      verdict(await pathless(bob)),
    ]

    arcade.clock.advance(1000)
    answers.push(
      verdict(await pathless(bob)),
      verdict(await bob.ask(WebRpcRequest.of('score'))),
    )

    expect<unknown[]>(answers).toEqual([
      [ErrorCode.OK, null],
      [ErrorCode.OK, null],
      limited,
      limited,
      [
        ErrorCode.OPERATION_INVALID,
        'Invalid RPC request format: Missing value 209',
      ],
      [ErrorCode.OK, null],
    ])
  })
})
