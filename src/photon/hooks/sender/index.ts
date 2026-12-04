import {
  QueueStatus,
  type QueueStatusName,
  RequestQueue,
} from '../../authentication/queue/index.ts'
import { HookReply } from '../reply/index.ts'
import type { HookRequest } from '../request/index.ts'
import type { WebHookConfiguration } from '../settings/index.ts'

/**
 * The requests of one room name, sent one at a time in order
 * @class
 */
export class HookLane {
  /**
   * Limits how hard the web service is hit
   */
  public readonly queue: RequestQueue

  /**
   * Rooms that send through it
   */
  public holders: number

  /**
   * Requests that haven't finished
   */
  public pending: number

  /**
   * Sends the requests
   */
  private readonly sender: HookSender

  /**
   * What the sender files it under
   */
  private readonly key: string

  /**
   * @param sender sends the requests
   * @param key what the sender files it under
   * @param queue limits how hard the web service is hit
   */
  public constructor(sender: HookSender, key: string, queue: RequestQueue) {
    this.queue = queue
    this.holders = 0
    this.pending = 0
    this.sender = sender
    this.key = key
  }

  /**
   * Posts a request once the earlier ones are done
   * @param request what to post
   */
  public async post(request: HookRequest): Promise<HookReply> {
    this.pending += 1

    try {
      return await this.sender.send(this.queue, request)
    } finally {
      this.pending -= 1
      this.sender.settle(this.key)
    }
  }

  /**
   * Lets go of the lane for a room that closed
   */
  public release(): void {
    this.holders -= 1
    this.sender.settle(this.key)
  }
}

/**
 * Posts the hooks of every room of a Game Server
 * @class
 */
export class HookSender {
  /**
   * Header names .NET sets through a property of the request
   */
  private static readonly APPLIED: ReadonlySet<string> = new Set<string>([
    'Accept',
    'Date',
    'Expect',
    'Referer',
    'If-Modified-Since',
    'Content-Type',
    'User-Agent',
    'Transfer-Encoding',
  ])

  /**
   * Lower case header names .NET refuses to add
   */
  private static readonly RESTRICTED: ReadonlySet<string> = new Set<string>([
    'accept',
    'connection',
    'content-length',
    'content-type',
    'date',
    'expect',
    'host',
    'if-modified-since',
    'proxy-connection',
    'range',
    'referer',
    'transfer-encoding',
    'user-agent',
  ])

  /**
   * Paths, limits and the way out
   */
  public readonly configuration: WebHookConfiguration

  /**
   * Lanes in use by room key
   */
  private readonly lanes: Map<string, HookLane>

  /**
   * Headers every request carries
   */
  private readonly headers: Headers

  /**
   * @param configuration paths, limits and the way out
   */
  public constructor(configuration: WebHookConfiguration) {
    this.configuration = configuration
    this.lanes = new Map<string, HookLane>()
    this.headers = HookSender.heading(configuration.headers)
  }

  /**
   * The headers of every request
   * @param custom headers the caller added
   */
  private static heading(custom: Readonly<Record<string, string>>): Headers {
    const headers = new Headers({
      /**
       * Asks for JSON back
       */
      Accept: 'application/json',
      /**
       * Says the body is JSON
       */
      'Content-Type': 'application/json',
    })

    for (const [name, value] of Object.entries(custom)) {
      const allowed =
        HookSender.APPLIED.has(name) ||
        !HookSender.RESTRICTED.has(name.toLowerCase())
      if (allowed) headers.set(name, value)
    }

    return headers
  }

  /**
   * The lane of a room, shared with a room of the same name that's closing
   * @param key application, version and name of the room
   */
  public lane(key: string): HookLane {
    const known = this.lanes.get(key)
    const lane =
      known ??
      new HookLane(this, key, new RequestQueue(this.configuration.queue))

    lane.holders += 1
    this.lanes.set(key, lane)

    return lane
  }

  /**
   * Forgets a lane nobody uses any more
   * @param key application, version and name of the room
   */
  public settle(key: string): void {
    const lane = this.lanes.get(key)
    if (lane === undefined || lane.holders > 0 || lane.pending > 0) return

    this.lanes.delete(key)
  }

  /**
   * Posts a request through a queue
   * @param queue limits how hard the web service is hit
   * @param request what to post
   */
  public async send(
    queue: RequestQueue,
    request: HookRequest,
  ): Promise<HookReply> {
    const status = await queue.enter()
    if (status !== null) return HookReply.queued(status)

    let outcome: QueueStatusName | null = QueueStatus.ERROR
    try {
      let reply = await this.attempt(request)
      for (
        let again = 0;
        again < this.configuration.retries && !reply.delivered;
        again++
      ) {
        reply = await this.attempt(request)
      }

      outcome = reply.delivered ? null : HookSender.counted(reply)
      return reply
    } finally {
      queue.leave(outcome)
    }
  }

  /**
   * How the queue counts a failed request
   * @param reply how the request ended
   */
  private static counted(reply: HookReply): QueueStatusName {
    return reply.late ? QueueStatus.REQUEST_TIMEOUT : QueueStatus.ERROR
  }

  /**
   * Posts a request once
   * @param request what to post
   */
  private async attempt(request: HookRequest): Promise<HookReply> {
    let answer: Response
    let text: string

    try {
      answer = await this.configuration.fetch(request.url, {
        /**
         * Hooks always post
         */
        method: 'POST',
        /**
         * JSON both ways, and what the caller added
         */
        headers: this.headers,
        /**
         * What happened in the room
         */
        body: request.body,
        /**
         * Cuts a slow service off
         */
        signal: AbortSignal.timeout(this.configuration.timeout),
      })
      text = await answer.text()
    } catch (cause) {
      return HookReply.unanswered(
        cause instanceof Error && cause.name === 'TimeoutError',
      )
    }

    return answer.ok
      ? HookReply.answered(answer.statusText, text)
      : HookReply.rejected(answer.status, answer.statusText)
  }
}
