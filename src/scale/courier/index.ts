import { ConsoleLogger, type Logger, type ShardLink } from '@netifyjs/netify'

/**
 * Answers a question from another shard
 * @param data what was asked
 * @param from the shard asking
 */
export type CourierResponder = (data: unknown, from: number) => unknown

/**
 * Hears a message from another shard
 * @param data what was sent
 * @param from the shard that sent it
 */
export type CourierListener = (data: unknown, from: number) => void

/**
 * Hears raw bytes from another shard
 * @param bytes what was sent
 * @param from the shard that sent them
 */
export type CourierBytesListener = (bytes: Uint8Array, from: number) => void

/**
 * An answer and the shard that gave it
 */
export type Found<T> = {
  /**
   * Shard that answered
   */
  readonly shard: number

  /**
   * What it said
   */
  readonly value: T
}

/**
 * A question as it crosses the link
 */
type Question = {
  /**
   * Pairs the reply with its question
   */
  readonly id: number

  /**
   * What's being asked
   */
  readonly name: string

  /**
   * Whatever goes with it
   */
  readonly data: unknown
}

/**
 * A reply as it crosses the link
 */
type Reply = {
  /**
   * The question it answers
   */
  readonly id: number

  /**
   * The answer
   */
  readonly data: unknown

  /**
   * Why it failed, or null
   */
  readonly error: string | null
}

/**
 * A question still waiting for its reply
 */
type Waiting = {
  /**
   * Shard it went to
   */
  readonly shard: number

  /**
   * Settles the question
   */
  readonly resolvers: PromiseWithResolvers<unknown>

  /**
   * Gives up on the reply, or null
   */
  readonly timer: Timer | null
}

/**
 * A message waiting for its shard to be reachable
 */
type Parked = {
  /**
   * Short topic name
   */
  readonly name: string

  /**
   * The message
   */
  readonly data: unknown

  /**
   * Whether the message is raw bytes
   */
  readonly raw: boolean
}

/**
 * Messages held back for one shard in sending order
 */
type Outbox = {
  /**
   * What's waiting
   */
  readonly parked: Parked[]

  /**
   * Clock time the shard is given up on, in ms
   */
  deadline: number
}

/**
 * Hears about a shard that can't be reached any more
 * @param shard the one that dropped
 */
export type CourierWatcher = (shard: number) => void

/**
 * Sends anything held back for a shard before a message goes to it
 * @param shard where the message is going
 */
export type CourierFlusher = (shard: number) => void

/**
 * Sends messages and questions between shards under one topic prefix
 * @class
 */
export class Courier {
  /**
   * What a question to a missing shard fails with
   */
  public static readonly down: string = 'Shard is down'

  /**
   * Milliseconds between tries at a shard that can't be reached
   */
  private static readonly retryDelay: number = 10

  /**
   * Milliseconds a shard gets before its messages are dropped
   */
  private static readonly patience: number = 5000

  /**
   * Most messages held back for one shard
   */
  private static readonly outboxLimit: number = 8192

  /**
   * Carries everything
   */
  public readonly link: ShardLink

  /**
   * Goes in front of every topic
   */
  private readonly prefix: string

  /**
   * Hears about dropped messages
   */
  private readonly logger: Logger

  /**
   * Questions waiting for replies, by id
   */
  private readonly waiting: Map<number, Waiting>

  /**
   * Who answers each kind of question
   */
  private readonly responders: Map<string, CourierResponder>

  /**
   * Messages held back, by the shard they're for
   */
  private readonly outboxes: Map<number, Outbox>

  /**
   * Short names raw bytes are heard on
   */
  private readonly piped: Set<string>

  /**
   * Told about each shard that dropped
   */
  private readonly watchers: Set<CourierWatcher>

  /**
   * Run ahead of every message
   */
  private readonly flushers: Set<CourierFlusher>

  /**
   * Shards that answered and haven't dropped since
   */
  private readonly reached: Set<number>

  /**
   * How many times each shard has dropped
   */
  private readonly epochs: Map<number, number>

  /**
   * Bound for the link's watcher list
   */
  private readonly lost: (shard: number) => void

  /**
   * Tries the held back messages again, or null
   */
  private timer: Timer | null

  /**
   * Last question id used
   */
  private last: number

  /**
   * @param link carries everything
   * @param prefix goes in front of every topic
   * @param logger hears about dropped messages
   */
  private constructor(link: ShardLink, prefix: string, logger: Logger) {
    this.link = link
    this.prefix = prefix
    this.logger = logger
    this.waiting = new Map<number, Waiting>()
    this.responders = new Map<string, CourierResponder>()
    this.outboxes = new Map<number, Outbox>()
    this.piped = new Set<string>()
    this.watchers = new Set<CourierWatcher>()
    this.flushers = new Set<CourierFlusher>()
    this.reached = new Set<number>()
    this.epochs = new Map<number, number>()
    this.timer = null
    this.last = 0
    this.lost = (shard: number): void => {
      this.epochs.set(shard, (this.epochs.get(shard) ?? 0) + 1)
      if (this.reached.delete(shard)) this.abandon(shard)
    }

    link
      .on(this.topic('ask'), (data: unknown, from: number): void => {
        void this.respond(data as Question, from)
      })
      .on(this.topic('reply'), (data: unknown): void => {
        this.settle(data as Reply)
      })
      .on(this.topic('hello'), (data: unknown, from: number): void => {
        this.post(from, 'welcome', data, false)
      })
      .on(this.topic('welcome'), (data: unknown, from: number): void => {
        this.welcome(from, data as number)
      })
      .watch(this.lost)
  }

  /**
   * A courier for one prefix
   * @param link carries everything
   * @param prefix goes in front of every topic
   * @param logger hears about dropped messages
   */
  public static of(
    link: ShardLink,
    prefix: string,
    logger: Logger = new ConsoleLogger(),
  ): Courier {
    return new Courier(link, prefix, logger)
  }

  /**
   * This shard
   */
  public get shard(): number {
    return this.link.id
  }

  /**
   * Every other shard
   */
  public get others(): number[] {
    const others: number[] = []
    for (let shard = 0; shard < this.link.count; shard++) {
      if (shard !== this.link.id) others.push(shard)
    }

    return others
  }

  /**
   * A short name as a link topic
   * @param name short topic name
   */
  public topic(name: string): string {
    return `${this.prefix}:${name}`
  }

  /**
   * Listens for messages
   * @param name short topic name
   * @param listener gets the data and the sending shard
   */
  public on(name: string, listener: CourierListener): this {
    this.link.on(this.topic(name), listener)
    return this
  }

  /**
   * Listens for raw bytes
   * @param name short topic name
   * @param listener gets the bytes and the sending shard
   */
  public onBytes(name: string, listener: CourierBytesListener): this {
    this.piped.add(name)
    this.link.onBytes(this.topic(name), listener)
    return this
  }

  /**
   * Calls back each time a shard can't be reached any more
   * @param watcher told which shard
   */
  public watch(watcher: CourierWatcher): this {
    this.watchers.add(watcher)
    return this
  }

  /**
   * Stops calling a watcher
   * @param watcher one given to watch
   */
  public unwatch(watcher: CourierWatcher): this {
    this.watchers.delete(watcher)
    return this
  }

  /**
   * Lets held back bytes go out ahead of every later message to their shard
   * @param flusher sends what's held for one shard
   */
  public before(flusher: CourierFlusher): this {
    this.flushers.add(flusher)
    return this
  }

  /**
   * Whether nothing is held back for a shard
   * @param shard the target
   */
  public clear(shard: number): boolean {
    return this.reached.has(shard) && !this.outboxes.has(shard)
  }

  /**
   * Sends a message after the ones before it, false if too many are waiting
   * @param shard the target
   * @param name short topic name
   * @param data anything structured clone can copy
   */
  public send(shard: number, name: string, data: unknown): boolean {
    return this.queue(shard, name, data, Courier.outboxLimit, false)
  }

  /**
   * Sends raw bytes after the messages before them, false if too many are waiting
   * @param shard the target
   * @param name short topic name
   * @param bytes what to send
   */
  public sendBytes(shard: number, name: string, bytes: Uint8Array): boolean {
    return this.queue(shard, name, bytes, Courier.outboxLimit, true)
  }

  /**
   * Sends a short notice after the messages before it, however many are waiting
   * @param shard the target
   * @param name short topic name
   * @param data anything structured clone can copy
   */
  public tell(shard: number, name: string, data: unknown): void {
    this.queue(shard, name, data, Infinity, false)
  }

  /**
   * Whether a message to every other shard would go right now
   */
  public everywhere(): boolean {
    return (
      this.link.broadcast(this.topic('probe'), null) === this.link.count - 1
    )
  }

  /**
   * Answers one kind of question
   * @param name what the question is called
   * @param responder returns the answer or a promise of it
   */
  public answer(name: string, responder: CourierResponder): this {
    this.responders.set(name, responder)
    return this
  }

  /**
   * Asks a shard and waits for its reply
   * @param shard the target
   * @param name what the question is called
   * @param data anything structured clone can copy
   * @param patience most milliseconds to wait, 0 for no limit
   */
  public ask<T>(
    shard: number,
    name: string,
    data: unknown,
    patience = 0,
  ): Promise<T> {
    const id = ++this.last
    const resolvers = Promise.withResolvers<unknown>()
    const timer =
      patience > 0
        ? setTimeout((): void => {
            this.fail(id)
          }, patience)
        : null
    timer?.unref()
    this.waiting.set(id, { shard, resolvers, timer })

    const question: Question = { id, name, data }
    if (!this.send(shard, 'ask', question)) this.fail(id)

    return resolvers.promise as Promise<T>
  }

  /**
   * Asks every other shard and gives the first real answer, or null
   * @param name what the question is called
   * @param data anything structured clone can copy
   * @param patience most milliseconds to wait for each shard, 0 for no limit
   */
  public async seek<T>(
    name: string,
    data: unknown,
    patience = 0,
  ): Promise<Found<T> | null> {
    const others = this.others
    if (others.length === 0) return null

    const found = Promise.withResolvers<Found<T> | null>()
    let left = others.length

    for (const shard of others) {
      this.ask<T | null>(shard, name, data, patience).then(
        (value: T | null): void => {
          left -= 1
          if (value !== null) found.resolve({ shard, value })
          else if (left === 0) found.resolve(null)
        },
        (error: unknown): void => {
          left -= 1
          if (!(error instanceof Error) || error.message !== Courier.down) {
            found.reject(error)
          } else if (left === 0) {
            found.resolve(null)
          }
        },
      )
    }

    return found.promise
  }

  /**
   * Stops listening and fails every waiting question
   */
  public close(): void {
    this.link
      .off(this.topic('ask'))
      .off(this.topic('reply'))
      .off(this.topic('hello'))
      .off(this.topic('welcome'))
      .unwatch(this.lost)
    for (const name of this.piped) this.link.offBytes(this.topic(name))

    this.piped.clear()
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.outboxes.clear()
    this.watchers.clear()
    this.reached.clear()

    for (const id of [...this.waiting.keys()]) this.fail(id)
  }

  /**
   * Fails a waiting question as if its shard were down
   * @param id the question's id
   */
  private fail(id: number): void {
    const waiting = this.waiting.get(id)
    if (waiting === undefined) return

    this.waiting.delete(id)
    if (waiting.timer !== null) clearTimeout(waiting.timer)
    waiting.resolvers.reject(new Error(Courier.down))
  }

  /**
   * Hands a message to the link, false if the link dropped it
   * @param shard the target
   * @param name short topic name
   * @param data anything structured clone can copy, or bytes
   * @param raw whether the message is raw bytes
   */
  private post(
    shard: number,
    name: string,
    data: unknown,
    raw: boolean,
  ): boolean {
    if (!raw || !(data instanceof Uint8Array)) {
      return this.link.send(shard, this.topic(name), data)
    }

    try {
      return this.link.sendBytes(shard, this.topic(name), data)
    } catch (err) {
      this.logger.warn({ err, shard }, 'Bytes were dropped')
      return true
    }
  }

  /**
   * Sends a message or parks it behind the ones waiting, false if it's dropped
   * @param shard the target
   * @param name short topic name
   * @param data anything structured clone can copy
   * @param limit most messages that may wait
   * @param raw whether the message is raw bytes
   */
  private queue(
    shard: number,
    name: string,
    data: unknown,
    limit: number,
    raw: boolean,
  ): boolean {
    if (!this.link.isOpen) return false

    for (const flusher of this.flushers) flusher(shard)

    const outbox = this.outboxes.get(shard)
    if (outbox !== undefined) {
      if (outbox.parked.length >= limit) return false

      outbox.parked.push({ name, data, raw })
      return true
    }

    if (this.reached.has(shard) && this.post(shard, name, data, raw))
      return true

    this.outboxes.set(shard, {
      parked: [{ name, data, raw }],
      deadline: performance.now() + Courier.patience,
    })
    if (!this.reached.has(shard)) this.greet(shard)

    this.arm()
    return true
  }

  /**
   * Runs the responder for a question and sends back what it said
   * @param question what was asked
   * @param from the shard asking
   */
  private async respond(question: Question, from: number): Promise<void> {
    const responder = this.responders.get(question.name)
    let reply: Reply

    try {
      if (responder === undefined) throw new Error('Question has no answer')

      const data: unknown = await responder(question.data, from)
      reply = { id: question.id, data, error: null }
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : 'Question failed'
      reply = { id: question.id, data: null, error }
    }

    this.tell(from, 'reply', reply)
  }

  /**
   * Hands a reply to whoever asked
   * @param reply what came back
   */
  private settle(reply: Reply): void {
    const waiting = this.waiting.get(reply.id)
    if (waiting === undefined) return

    this.waiting.delete(reply.id)
    if (waiting.timer !== null) clearTimeout(waiting.timer)
    if (reply.error === null) waiting.resolvers.resolve(reply.data)
    else waiting.resolvers.reject(new Error(reply.error))
  }

  /**
   * Fails the questions a lost shard was asked and tells the watchers
   * @param shard the one that dropped
   */
  private abandon(shard: number): void {
    this.outboxes.delete(shard)

    for (const [id, waiting] of [...this.waiting]) {
      if (waiting.shard === shard) this.fail(id)
    }

    for (const watcher of [...this.watchers]) watcher(shard)
  }

  /**
   * Sets the timer that tries held back messages again
   */
  private arm(): void {
    if (this.timer !== null) return

    this.timer = setTimeout((): void => {
      this.timer = null
      this.retry()
    }, Courier.retryDelay)
    this.timer.unref()
  }

  /**
   * Asks a shard to say it's there
   * @param shard the target
   */
  private greet(shard: number): void {
    this.post(shard, 'hello', this.epochs.get(shard) ?? 0, false)
  }

  /**
   * Notes that a shard answered and sends what it's owed
   * @param shard the one that answered
   * @param epoch the drop count its answer echoes
   */
  private welcome(shard: number, epoch: number): void {
    if (epoch !== (this.epochs.get(shard) ?? 0)) return
    if (this.reached.has(shard)) return

    this.reached.add(shard)
    this.retry()
  }

  /**
   * Sends what each shard is owed in order
   */
  private retry(): void {
    const now = performance.now()

    for (const [shard, outbox] of [...this.outboxes]) {
      const reached = this.reached.has(shard)
      const sent = reached ? this.drain(shard, outbox.parked) : 0
      if (reached && outbox.parked.length === 0) {
        this.outboxes.delete(shard)
        continue
      }

      if (sent > 0) outbox.deadline = now + Courier.patience
      if (now < outbox.deadline) {
        if (!reached) this.greet(shard)
        continue
      }

      this.logger.warn(
        { shard, messages: outbox.parked.length },
        'Messages were dropped',
      )
      this.reached.delete(shard)
      this.abandon(shard)
    }

    if (this.outboxes.size > 0) this.arm()
  }

  /**
   * Posts held back messages from the front and counts the ones that left
   * @param shard the target
   * @param parked what's waiting
   */
  private drain(shard: number, parked: Parked[]): number {
    let sent = 0
    for (const next of parked) {
      if (!this.post(shard, next.name, next.data, next.raw)) break

      sent += 1
    }

    parked.splice(0, sent)
    return sent
  }
}
