import { expect, test } from 'bun:test'
import { ByteBuf, EmbeddedChannel } from '@netifyjs/netify'

import {
  Arrival,
  BinaryProtocol,
  Field,
  Guards,
  Invalid,
  JsonProtocol,
  Packet,
  PacketDispatcher,
  RpcReply,
  RpcRequest,
  Session,
  Welcome,
  on,
  when,
  type MiddlewareContext,
  type Protocol,
  type SessionLink,
} from '../../../src/index.ts'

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
  @Guards.guard<Double>((_session: Session, packet: Double): string | null =>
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

test('hardens RPC against plain UDP, send failures, error leakage, reserved replies and nested compression', async (): Promise<void> => {
  const protocol = BinaryProtocol.of({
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
    .versioned({
      /**
       * Protocol version
       */
      version: 1,
    })
    .rpc({
      /**
       * Small body limit for testing
       */
      maxBody: 32,
    })

  const udpChannel = EmbeddedChannel.of()
  const throwingLink: SessionLink = {
    /**
     * Fails every send synchronously
     */
    deliver: (): void => {
      throw new RangeError('Send queue is full')
    },
  }
  const plainUdp = Session.sender<unknown>(
    udpChannel,
    {
      /**
       * Loopback address
       */
      hostname: '127.0.0.1',
      /**
       * Ephemeral port
       */
      port: 4000,
    },
    throwingLink,
    protocol,
  )
  const udpError = await plainUdp
    .ask<Doubled>(Double.of({ value: 1 }))
    .catch((error: unknown): unknown => error)
  expect<string>(udpError instanceof Error ? udpError.message : '').toBe(
    'RPC is not supported on plain UDP',
  )

  const fakePeer = {
    address: { hostname: '127.0.0.1', port: 4001 },
    send: (): void => undefined,
    close: (): void => undefined,
  }
  const peerSession = Session.peer<unknown>(
    udpChannel,
    fakePeer as never,
    throwingLink,
    null,
    null,
    protocol,
  )
  const controller = new AbortController()
  const sendError = await peerSession
    .ask<Doubled>(Double.of({ value: 2 }), {
      /**
       * Abort signal verifying cleanup on synchronous send failure
       */
      signal: controller.signal,
    })
    .catch((error: unknown): unknown => error)
  expect<string>(sendError instanceof Error ? sendError.message : '').toBe(
    'Send queue is full',
  )

  const silentClient = BinaryProtocol.of({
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
    .rpc({
      /**
       * Tight body cap
       */
      maxBody: 4,
    })
  const silentServer = BinaryProtocol.of({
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
    .rpc({
      /**
       * Hide raw handler errors from peers
       */
      exposeErrors: false,
    })

  const caught: unknown[] = []
  const serverChannel = EmbeddedChannel.of(
    silentServer.codec(),
    PacketDispatcher.of<unknown>().add<Calculator>(new Calculator()),
    {
      /**
       * Captures internal handler errors forwarded to the server pipeline
       * @param _context handler context
       * @param error internal failure
       */
      exceptionCaught: (_context: unknown, error: unknown): void => {
        caught.push(error)
      },
    },
  )
  const clientChannel = EmbeddedChannel.of(
    silentClient.codec(),
    PacketDispatcher.of<unknown>(),
  )
  const caller = Session.of<unknown>(clientChannel)

  const oversizeError = await caller
    .ask<Doubled>(Double.of({ value: 1 }))
    .catch((error: unknown): unknown => error)
  expect<string>(
    oversizeError instanceof Error ? oversizeError.message : '',
  ).toBe('Request is too large')

  const normalClient = BinaryProtocol.of({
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
    .versioned({
      /**
       * Protocol version
       */
      version: 1,
    })
    .rpc()
  const normalServer = BinaryProtocol.of({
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
    .versioned({
      /**
       * Protocol version
       */
      version: 1,
    })
    .rpc()
  const hiddenClient = EmbeddedChannel.of(
    normalClient.codec(),
    PacketDispatcher.of<unknown>(),
  )
  const hiddenSession = Session.of<unknown>(hiddenClient)
  const welcomeWire =
    normalServer.encode(Welcome.of({ version: 1, features: [] })) ??
    new Uint8Array()
  const pendingReserved = hiddenSession
    .ask<Doubled>(Double.of({ value: 3 }))
    .catch((error: unknown): unknown => error)
  hiddenSession.internals.settleRpc(
    RpcReply.of({ id: 1, ok: true, body: welcomeWire, error: '' }),
  )
  const reservedError = await pendingReserved
  expect<string>(
    reservedError instanceof Error ? reservedError.message : '',
  ).toBe('Reply is invalid')

  const rawRequest = silentServer.encode(
    RpcRequest.of({
      id: 7,
      body: silentServer.encode(Double.of({ value: -5 })) ?? new Uint8Array(),
    }),
  )
  if (rawRequest !== null) serverChannel.writeInbound(rawRequest)
  await serverChannel.settle()
  const replyBytes = serverChannel.readOutbound()
  expect<boolean>(replyBytes !== null).toBe(true)
  expect<number>(caught.length).toBe(1)
  if (replyBytes !== null) {
    const decoded = silentServer.decode(ByteBuf.wrap(replyBytes)) as RpcReply
    expect<boolean>(decoded.ok).toBe(false)
    expect<string>(decoded.error).toBe('Request failed')
  }

  /**
   * Large text packet for compressed RPC testing
   * @class
   */
  class Echo extends Packet.of({ text: Field.string({ max: 2048 }) }) {}

  /**
   * Echoes text back over compressed RPC
   * @class
   */
  class EchoService {
    /**
     * Returns the same text
     * @param session caller session
     * @param packet input text
     */
    @on<Echo>(Echo)
    public echo(session: Session, packet: Echo): Echo {
      return packet
    }
  }

  const compressedOptions = {
    /**
     * Two byte length
     */
    length: 2 as const,
    /**
     * One byte opcode
     */
    opcode: 1 as const,
    /**
     * Enable Zstd compression
     */
    compression: {
      /**
       * Low threshold to exercise compression
       */
      threshold: 64,
    },
  }
  const compClient = BinaryProtocol.of({
    ...compressedOptions,
    /**
     * Client role
     */
    role: 'client',
  })
    .add<Echo>(1, Echo)
    .rpc()
  const compServer = BinaryProtocol.of({
    ...compressedOptions,
    /**
     * Server role
     */
    role: 'server',
  })
    .add<Echo>(1, Echo)
    .rpc()
  const compServerChannel = EmbeddedChannel.of(
    compServer.codec(),
    PacketDispatcher.of<unknown>().add<EchoService>(new EchoService()),
  )
  const compClientChannel = EmbeddedChannel.of(
    compClient.codec(),
    PacketDispatcher.of<unknown>(),
  )
  const compCaller = Session.of<unknown>(compClientChannel)
  const bigEcho = Echo.of({ text: 'compressed-rpc-'.repeat(20) })
  const echoPromise = compCaller.ask<Echo>(bigEcho)
  const up = compClientChannel.readOutbound()
  if (up !== null) compServerChannel.writeInbound(up)
  const down = compServerChannel.readOutbound()
  if (down !== null) compClientChannel.writeInbound(down)
  expect<Echo>(await echoPromise).toEqual(bigEcho)

  const nestedCompressedBody = compClient.encode(bigEcho) ?? new Uint8Array()
  expect<number | undefined>(nestedCompressedBody[2]).toBe(1)
  const forged = compClient.encode(
    RpcRequest.of({ id: 99, body: nestedCompressedBody }),
  )
  expect<() => void>((): void => {
    if (forged !== null) compServerChannel.writeInbound(forged)
  }).toThrow('Nested compression is not allowed')
  const forgedReply = compServerChannel.readOutbound()
  expect<boolean>(forgedReply !== null).toBe(true)
  if (forgedReply !== null) {
    const decoded = compClient.decode(ByteBuf.wrap(forgedReply)) as RpcReply
    expect<boolean>(decoded.ok).toBe(false)
    expect<string>(decoded.error).toBe('Nested compression is not allowed')
  }

  expect<boolean>(compServerChannel.isActive).toBe(false)
})

test('unifies invalid strikes, hides internal decode errors and rejects oversized RPC envelopes', async (): Promise<void> => {
  /**
   * Small payload packet for envelope limit checks
   * @class
   */
  class Payload extends Packet.of({
    data: Field.bytes({ max: 64, prefix: 2 }),
  }) {}

  /**
   * Echoes payload packets for oversized reply testing
   * @class
   */
  class PayloadService {
    /**
     * Returns a larger payload whose RPC reply exceeds the frame cap
     * @param session caller session
     * @param packet input payload
     */
    @on<Payload>(Payload)
    public grow(session: Session, packet: Payload): Payload {
      return Payload.of({
        data: new Uint8Array(packet.data.length + 36).fill(7),
      })
    }
  }

  const tightClient = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Small frame cap for envelope checks
     */
    maxFrameLength: 48,
    /**
     * Client role
     */
    role: 'client',
  })
    .add<Payload>(1, Payload)
    .rpc()
  const tightServer = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Small frame cap
     */
    maxFrameLength: 48,
    /**
     * Server role
     */
    role: 'server',
  })
    .add<Payload>(1, Payload)
    .rpc()

  const tightServerChannel = EmbeddedChannel.of(
    tightServer.codec(),
    PacketDispatcher.of<unknown>().add<PayloadService>(new PayloadService()),
  )
  const tightClientChannel = EmbeddedChannel.of(
    tightClient.codec(),
    PacketDispatcher.of<unknown>(),
  )
  const tightSession = Session.of<unknown>(tightClientChannel)

  const oversizedRequestError = await tightSession
    .ask<Payload>(Payload.of({ data: new Uint8Array(40) }), {
      /**
       * Long timeout to verify immediate rejection
       */
      timeout: 5000,
    })
    .catch((error: unknown): unknown => error)
  expect<string>(
    oversizedRequestError instanceof Error ? oversizedRequestError.message : '',
  ).toBe('Packet is too large')
  expect<Uint8Array | null>(tightClientChannel.readOutbound()).toBeNull()

  const oversizedReplyPromise = tightSession
    .ask<Payload>(Payload.of({ data: new Uint8Array(4) }), {
      /**
       * Long timeout to verify server sends error reply immediately
       */
      timeout: 5000,
    })
    .catch((error: unknown): unknown => error)
  const up = tightClientChannel.readOutbound()
  if (up !== null) tightServerChannel.writeInbound(up)

  const down = tightServerChannel.readOutbound()
  if (down !== null) tightClientChannel.writeInbound(down)

  const oversizedReplyError = await oversizedReplyPromise
  expect<string>(
    oversizedReplyError instanceof Error ? oversizedReplyError.message : '',
  ).toBe('Packet is too large')

  const sharedLimitServer = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Emit invalid frames up to two combined strikes
     */
    invalid: {
      /**
       * Emit invalid events instead of immediate close
       */
      action: 'emit',
      /**
       * Close on the second combined invalid hit
       */
      maxPerSession: 2,
    },
  })
    .add<Double>(1, Double)
    .rpc()
  const sharedChannel = EmbeddedChannel.of(
    sharedLimitServer.codec(),
    PacketDispatcher.of<unknown>().add<Calculator>(new Calculator()),
  )
  sharedChannel.writeInbound(new Uint8Array([0, 2, 1, 0]))
  expect<boolean>(sharedChannel.isActive).toBe(true)

  const badRpcFrame = sharedLimitServer.encode(
    RpcRequest.of({ id: 1, body: new Uint8Array([0, 2, 1, 0]) }),
  )
  expect<() => void>((): void => {
    if (badRpcFrame !== null) sharedChannel.writeInbound(badRpcFrame)
  }).toThrow('Too many invalid packets')
  expect<boolean>(sharedChannel.isActive).toBe(false)

  const faulty = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Drop invalid frames so the reply can be inspected
     */
    invalid: {
      /**
       * Drop invalid frames
       */
      action: 'drop',
    },
  })
    .add<Double>(1, Double)
    .rpc({
      /**
       * Hide unexpected internal errors
       */
      exposeErrors: false,
    })
  faulty.decodeInner = (): object | null => {
    throw new Error('Secret database details')
  }
  const leaked: unknown[] = []
  const faultyChannel = EmbeddedChannel.of(
    faulty.codec(),
    PacketDispatcher.of<unknown>().add<Calculator>(new Calculator()),
    {
      /**
       * Captures unexpected decode errors
       * @param _context unused context
       * @param error internal decode error
       */
      exceptionCaught: (_context: unknown, error: unknown): void => {
        leaked.push(error)
      },
    },
  )
  const trigger = faulty.encode(
    RpcRequest.of({ id: 5, body: new Uint8Array([1, 2, 3]) }),
  )
  if (trigger !== null) faultyChannel.writeInbound(trigger)

  const safeReplyBytes = faultyChannel.readOutbound()
  expect<boolean>(safeReplyBytes !== null).toBe(true)
  expect<number>(leaked.length).toBe(1)
  if (safeReplyBytes !== null) {
    const decoded = faulty.decode(ByteBuf.wrap(safeReplyBytes)) as RpcReply
    expect<boolean>(decoded.ok).toBe(false)
    expect<string>(decoded.error).toBe('Packet is invalid')
  }

  expect<() => Protocol>((): Protocol =>
    BinaryProtocol.of({
      /**
       * Two byte length
       */
      length: 2,
      /**
       * One byte opcode
       */
      opcode: 1,
    })
      .add<Double>(1, Double)
      .rpc({
        /**
         * Exceeds signed 32-bit timer limit
         */
        timeout: 2_147_483_648,
      }),
  ).toThrow('RPC timeout is invalid')

  const overflowClient = BinaryProtocol.of({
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
    .rpc({
      /**
       * Largest legal 32-bit timer value
       */
      timeout: 2_147_483_647,
    })
  const overflowChannel = EmbeddedChannel.of(
    overflowClient.codec(),
    PacketDispatcher.of<unknown>(),
  )
  const overflowSession = Session.of<unknown>(overflowChannel)

  const overMaxError = await overflowSession
    .ask<Doubled>(Double.of({ value: 1 }), {
      /**
       * Exceeds signed 32-bit timer limit
       */
      timeout: 2_147_483_648,
    })
    .catch((error: unknown): unknown => error)
  expect<string>(
    overMaxError instanceof Error ? overMaxError.message : '',
  ).toBe('Timeout is invalid')

  const maxController = new AbortController()
  const maxCall = overflowSession
    .ask<Doubled>(Double.of({ value: 1 }), {
      /**
       * Maximum valid 32-bit timeout
       */
      timeout: 2_147_483_647,
      /**
       * Cancels the call cleanly
       */
      signal: maxController.signal,
    })
    .catch((error: unknown): unknown => error)
  await Bun.sleep(10)
  maxController.abort(new Error('Cancelled'))
  const maxResult = await maxCall
  expect<string>(maxResult instanceof Error ? maxResult.message : '').toBe(
    'Cancelled',
  )
})

test('silently drops inbound RPC requests on plain UDP sessions', async (): Promise<void> => {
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
    .add<Double>(1, Double)
    .add<Doubled>(2, Doubled)
    .rpc()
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
    .add<Double>(1, Double)
    .add<Doubled>(2, Doubled)
    .rpc()

  const trace: string[] = []
  const delivered: unknown[] = []
  const dispatcher = PacketDispatcher.of<unknown>()
    .add<Calculator>(new Calculator())
    .use(
      (
        context: MiddlewareContext<unknown>,
        next: () => void | Promise<void>,
      ): void | Promise<void> => {
        trace.push(context.route)
        return next()
      },
    )
  const channel = EmbeddedChannel.of(dispatcher)
  const link: SessionLink = {
    /**
     * Records any outbound reply attempt
     * @param _session target session
     * @param packet outbound packet
     */
    deliver: (_session: Session, packet: unknown): void => {
      delivered.push(packet)
    },
  }
  const udpSession = Session.sender<unknown>(
    channel,
    {
      /**
       * Spoofed sender host
       */
      hostname: '198.51.100.7',
      /**
       * Spoofed sender port
       */
      port: 4444,
    },
    link,
    serverProtocol,
  )
  const body = clientProtocol.encodeInner(Double.of({ value: 12 }))
  if (body === null) throw new Error('Expected encoded request body')

  channel.writeInbound(Arrival.of(udpSession, RpcRequest.of({ id: 7, body })))
  await channel.settle()

  expect<unknown[]>(delivered).toEqual([])
  expect<string[]>(trace).toEqual([])
  expect<() => void>((): void => {
    channel.checkException()
  }).not.toThrow()
})

test('applies per-packet invalid overrides and emits Invalid events on malformed RPC bodies', (): void => {
  /**
   * Packet overriding protocol close policy to emit invalid events with a cap
   * @class
   */
  class SoftRequest extends Packet.of(
    {
      /**
       * Short text bounded to trigger validation failure
       */
      text: Field.string({
        /**
         * Minimum length
         */
        min: 2,
        /**
         * Maximum length
         */
        max: 4,
      }),
    },
    {
      /**
       * Emit invalid events up to two strikes
       */
      invalid: {
        /**
         * Emit Invalid event instead of immediate close
         */
        action: 'emit',
        /**
         * Hang up on the second invalid hit
         */
        maxPerSession: 2,
      },
    },
  ) {}

  /**
   * Captures emitted Invalid events for RPC requests
   * @class
   */
  class InvalidCollector {
    /**
     * Captured Invalid events in order
     */
    public readonly events: Invalid[]

    /**
     * Starts empty
     */
    public constructor() {
      this.events = []
    }

    /**
     * Records an Invalid event
     * @param _session offending session
     * @param event invalid packet event
     */
    @when<Invalid>(Invalid)
    public onInvalid(_session: Session, event: Invalid): void {
      this.events.push(event)
    }
  }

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
     * Close by default unless a packet overrides it
     */
    invalid: {
      /**
       * Immediate close default
       */
      action: 'close',
    },
  })
    .add<SoftRequest>(1, SoftRequest)
    .add<Double>(2, Double)
    .rpc()

  const collector = new InvalidCollector()
  const channel = EmbeddedChannel.of(
    serverProtocol.codec(),
    PacketDispatcher.of<unknown>()
      .add<Calculator>(new Calculator())
      .add<InvalidCollector>(collector),
  )

  const badSoftBody = new Uint8Array([0, 4, 1, 0, 1, 97])
  const firstRpc = serverProtocol.encode(
    RpcRequest.of({ id: 1, body: badSoftBody }),
  )
  if (firstRpc !== null) channel.writeInbound(firstRpc)

  expect<boolean>(channel.isActive).toBe(true)
  expect<number>(collector.events.length).toBe(1)
  expect<number | undefined>(collector.events[0]?.count).toBe(1)
  expect<Uint8Array | undefined>(collector.events[0]?.raw).toEqual(badSoftBody)

  const firstReplyBytes = channel.readOutbound()
  expect<boolean>(firstReplyBytes !== null).toBe(true)
  if (firstReplyBytes !== null) {
    const reply = serverProtocol.decode(
      ByteBuf.wrap(firstReplyBytes),
    ) as RpcReply
    expect<boolean>(reply.ok).toBe(false)
  }

  const secondRpc = serverProtocol.encode(
    RpcRequest.of({ id: 2, body: badSoftBody }),
  )
  expect<() => void>((): void => {
    if (secondRpc !== null) channel.writeInbound(secondRpc)
  }).toThrow('Too many invalid packets')
  expect<boolean>(channel.isActive).toBe(false)
  expect<number>(collector.events.length).toBe(2)
  expect<number | undefined>(collector.events[1]?.count).toBe(2)

  const strictCollector = new InvalidCollector()
  const strictChannel = EmbeddedChannel.of(
    serverProtocol.codec(),
    PacketDispatcher.of<unknown>()
      .add<Calculator>(new Calculator())
      .add<InvalidCollector>(strictCollector),
  )
  const badStrictBody = new Uint8Array([0, 2, 2, 0])
  const strictRpc = serverProtocol.encode(
    RpcRequest.of({ id: 3, body: badStrictBody }),
  )
  expect<() => void>((): void => {
    if (strictRpc !== null) strictChannel.writeInbound(strictRpc)
  }).toThrow()
  expect<boolean>(strictChannel.isActive).toBe(false)
  expect<number>(strictCollector.events.length).toBe(0)
})
