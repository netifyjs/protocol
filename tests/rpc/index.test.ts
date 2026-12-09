import { expect, test } from 'bun:test'

import { EmbeddedChannel } from '@netifyjs/netify'

import {
  BinaryProtocol,
  Field,
  JsonProtocol,
  Packet,
  PacketDispatcher,
  RpcReply,
  Session,
  guard,
  on,
  type MiddlewareContext,
  type Protocol,
} from '../../src/index.ts'

/**
 * Request asking the server to double a number
 * @class
 */
class Double extends Packet.of({ value: Field.int32() }) {}

/**
 * Reply carrying a doubled number
 * @class
 */
class Doubled extends Packet.of({ result: Field.int32() }) {}

/**
 * Request that stays unanswered to test timeouts and cancellation
 * @class
 */
class Wait extends Packet.of({ ms: Field.uint16() }) {}

/**
 * Server handler answering RPC calls
 * @class
 */
class Calculator {
  /**
   * Doubles positive numbers and throws on negative ones
   * @param session caller session
   * @param packet input number
   */
  @on<Double>(Double)
  @guard<Double>((_session: Session, packet: Double): string | null =>
    packet.value === 0 ? 'Zero is refused' : null,
  )
  public async double(session: Session, packet: Double): Promise<Doubled> {
    if (packet.value < 0) throw new Error('Negative is refused')
    if (packet.value > 100) await Bun.sleep(2)

    return Doubled.of({ result: packet.value * 2 })
  }

  /**
   * Waits before replying
   * @param session caller session
   * @param packet wait duration
   */
  @on<Wait>(Wait)
  public async wait(session: Session, packet: Wait): Promise<Doubled> {
    await Bun.sleep(packet.ms)
    return Doubled.of({ result: packet.ms })
  }
}

/**
 * Connects a client and server over embedded channels
 * @class
 */
class Pair {
  /**
   * Client embedded channel
   */
  public readonly client: EmbeddedChannel

  /**
   * Server embedded channel
   */
  public readonly server: EmbeddedChannel

  /**
   * Client session
   */
  public readonly caller: Session

  /**
   * Middleware trace recorded on the server
   */
  public readonly trace: string[]

  /**
   * @param clientProtocol client protocol instance
   * @param serverProtocol server protocol instance
   */
  public constructor(clientProtocol: Protocol, serverProtocol: Protocol) {
    this.trace = []
    const serverDispatcher = PacketDispatcher.of<unknown>()
      .add<Calculator>(new Calculator())
      .use(
        (
          context: MiddlewareContext<unknown>,
          next: () => void | Promise<void>,
        ): void | Promise<void> => {
          this.trace.push(context.route)
          return next()
        },
      )

    this.server = EmbeddedChannel.of(serverProtocol.codec(), serverDispatcher)
    this.client = EmbeddedChannel.of(
      clientProtocol.codec(),
      PacketDispatcher.of<unknown>(),
    )
    this.caller = Session.of<unknown>(this.client)
  }

  /**
   * Pumps pending bytes between both channels
   */
  public async pump(): Promise<void> {
    for (let round = 0; round < 10; round++) {
      let moved = false
      for (;;) {
        const up = this.client.readOutbound()
        const down = this.server.readOutbound()
        if (up === null && down === null) break

        moved = true
        if (up !== null && this.server.isActive) this.server.writeInbound(up)
        if (down !== null && this.client.isActive)
          this.client.writeInbound(down)
      }

      await this.client.settle()
      await this.server.settle()
      if (!moved) break
    }
  }
}

test('round-trips RPC requests, errors, guards and middleware across protocols', async (): Promise<void> => {
  const binaryClient = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Client role
     */
    role: 'client',
  })
    .add<Double>(1, Double)
    .add<Doubled>(2, Doubled)
    .add<Wait>(3, Wait)
    .rpc()
  const binaryServer = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Server role
     */
    role: 'server',
  })
    .add<Double>(1, Double)
    .add<Doubled>(2, Doubled)
    .add<Wait>(3, Wait)
    .rpc()

  expect<() => unknown>((): unknown =>
    binaryServer.add<Double>(249, Double),
  ).toThrow('Opcode is taken')
  expect<() => unknown>((): unknown => binaryServer.rpc()).toThrow(
    'Protocol already has RPC',
  )

  const binaryPair = new Pair(binaryClient, binaryServer)
  const answer = binaryPair.caller.ask<Doubled>(Double.of({ value: 21 }))
  await binaryPair.pump()
  expect<Doubled>(await answer).toEqual(Doubled.of({ result: 42 }))

  const asyncAnswer = binaryPair.caller.ask<Doubled>(Double.of({ value: 150 }))
  await binaryPair.pump()
  await Bun.sleep(5)
  await binaryPair.pump()
  expect<Doubled>(await asyncAnswer).toEqual(Doubled.of({ result: 300 }))

  const blocked = binaryPair.caller
    .ask<Doubled>(Double.of({ value: 0 }))
    .catch((error: unknown): unknown => error)
  await binaryPair.pump()
  const blockedError = await blocked
  expect<string>(
    blockedError instanceof Error ? blockedError.message : '',
  ).toBe('Zero is refused')

  const thrown = binaryPair.caller
    .ask<Doubled>(Double.of({ value: -5 }))
    .catch((error: unknown): unknown => error)
  await binaryPair.pump()
  const thrownError = await thrown
  expect<string>(thrownError instanceof Error ? thrownError.message : '').toBe(
    'Negative is refused',
  )

  const spoofed = binaryServer.encode(
    RpcReply.of({
      id: 999999,
      ok: true,
      body: new Uint8Array(0),
      error: '',
    }),
  )
  if (spoofed !== null) binaryPair.client.writeInbound(spoofed)

  expect<string[]>(binaryPair.trace).toEqual([
    'Calculator.double',
    'Calculator.double',
    'Calculator.double',
    'Calculator.double',
  ])

  const jsonClient = JsonProtocol.of({
    /**
     * Client role
     */
    role: 'client',
  })
    .add<Double>('double', Double)
    .add<Doubled>('doubled', Doubled)
    .rpc()
  const jsonServer = JsonProtocol.of({
    /**
     * Server role
     */
    role: 'server',
  })
    .add<Double>('double', Double)
    .add<Doubled>('doubled', Doubled)
    .rpc()
  const jsonPair = new Pair(jsonClient, jsonServer)
  const jsonReply = jsonPair.caller.ask<Doubled>(Double.of({ value: 9 }))
  await jsonPair.pump()
  expect<Doubled>(await jsonReply).toEqual(Doubled.of({ result: 18 }))
})

test('rejects RPC requests on timeout, abort, maxPending and session close', async (): Promise<void> => {
  const clientProtocol = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Client role
     */
    role: 'client',
  })
    .add<Wait>(1, Wait)
    .add<Doubled>(2, Doubled)
    .rpc({
      /**
       * Short default timeout
       */
      timeout: 30,
      /**
       * Cap at two concurrent calls
       */
      maxPending: 2,
    })
  const serverProtocol = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Server role
     */
    role: 'server',
  })
    .add<Wait>(1, Wait)
    .add<Doubled>(2, Doubled)
    .rpc()

  const pair = new Pair(clientProtocol, serverProtocol)

  const timedOut = pair.caller
    .ask<Doubled>(Wait.of({ ms: 200 }), {
      /**
       * Short per-call timeout
       */
      timeout: 15,
    })
    .catch((error: unknown): unknown => error)
  const timedOutError = await timedOut
  expect<string>(
    timedOutError instanceof Error ? timedOutError.message : '',
  ).toBe('Request timed out')

  const controller = new AbortController()
  const aborted = pair.caller
    .ask<Doubled>(Wait.of({ ms: 200 }), {
      /**
       * External abort signal
       */
      signal: controller.signal,
    })
    .catch((error: unknown): unknown => error)
  controller.abort(new Error('Cancelled by caller'))
  const abortedError = await aborted
  expect<string>(
    abortedError instanceof Error ? abortedError.message : '',
  ).toBe('Cancelled by caller')

  const first = pair.caller
    .ask<Doubled>(Wait.of({ ms: 500 }), {
      /**
       * Long timeout so it stays pending
       */
      timeout: 5000,
    })
    .catch((error: unknown): unknown => error)
  const second = pair.caller
    .ask<Doubled>(Wait.of({ ms: 500 }), {
      /**
       * Long timeout so it stays pending
       */
      timeout: 5000,
    })
    .catch((error: unknown): unknown => error)
  const third = pair.caller
    .ask<Doubled>(Wait.of({ ms: 500 }))
    .catch((error: unknown): unknown => error)

  const thirdError = await third
  expect<string>(thirdError instanceof Error ? thirdError.message : '').toBe(
    'Too many pending requests',
  )

  await pair.client.close()
  const firstError = await first
  const secondError = await second
  expect<string>(firstError instanceof Error ? firstError.message : '').toBe(
    'Session closed',
  )
  expect<string>(secondError instanceof Error ? secondError.message : '').toBe(
    'Session closed',
  )
})
