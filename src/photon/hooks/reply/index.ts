import {
  QueueStatus,
  type QueueStatusName,
} from '../../authentication/queue/index.ts'

/**
 * How a hook's request ended, as the plugin sees it
 * @class
 */
export class HookReply {
  /**
   * Queue result codes by status, as the stock server numbers them
   */
  private static readonly CODES: ReadonlyMap<QueueStatusName, number> = new Map<
    QueueStatusName,
    number
  >([
    [QueueStatus.REQUEST_TIMEOUT, 1],
    [QueueStatus.QUEUE_TIMEOUT, 2],
    [QueueStatus.OFFLINE, 3],
    [QueueStatus.QUEUE_FULL, 4],
    [QueueStatus.ERROR, 5],
  ])

  /**
   * What .NET calls a request that timed out
   */
  private static readonly WEB_TIMEOUT: number = 14

  /**
   * What .NET calls a server that can't be reached
   */
  private static readonly WEB_CONNECT_FAILURE: number = 2

  /**
   * What .NET calls an answer with an error status
   */
  private static readonly WEB_PROTOCOL_ERROR: number = 7

  /**
   * Whether the web service answered with a good status
   */
  public readonly delivered: boolean

  /**
   * Whether the request ran out of time
   */
  public readonly late: boolean

  /**
   * Why the request failed in the web server's words
   */
  public readonly reason: string

  /**
   * Why the hook counts as failed, or null
   */
  public readonly failure: string | null

  /**
   * The State member of the answer, or null
   */
  public readonly state: unknown

  /**
   * @param delivered whether the web service answered with a good status
   * @param reason why the request failed in the web server's words
   * @param failure why the hook counts as failed, or null
   * @param state the State member of the answer, or null
   * @param late whether the request ran out of time
   */
  private constructor(
    delivered: boolean,
    reason: string,
    failure: string | null,
    state: unknown,
    late = false,
  ) {
    this.delivered = delivered
    this.late = late
    this.reason = reason
    this.failure = failure
    this.state = state
  }

  /**
   * An answer that came back with a good status
   * @param reason status text of the answer
   * @param text body of the answer
   */
  public static answered(reason: string, text: string): HookReply {
    if (text === '') {
      return new HookReply(true, reason, 'Missing Response.', null)
    }

    if (!text.startsWith('{') && !text.endsWith('}')) {
      return new HookReply(
        true,
        reason,
        `Response is not valid json '${text}'.`,
        null,
      )
    }

    let json: unknown
    try {
      json = JSON.parse(text)
    } catch (cause) {
      return new HookReply(
        true,
        reason,
        cause instanceof Error ? cause.message : String(cause),
        null,
      )
    }

    if (typeof json !== 'object' || json === null || Array.isArray(json)) {
      return new HookReply(true, reason, `Unexpected Response '${text}'.`, null)
    }

    const answer = json as Record<string, unknown>
    const code = HookReply.code(HookReply.member(answer, 'ResultCode'))
    const message = HookReply.member(answer, 'Message')
    const said = typeof message === 'string' ? message : ''
    if (code === 0) {
      return new HookReply(
        true,
        reason,
        null,
        HookReply.member(answer, 'State') ?? null,
      )
    }

    return new HookReply(
      true,
      reason,
      code === 255 && said === ''
        ? `Unexpected Response '${text}'.`
        : `Error response ResultCode='${String(code)}' Message='${said}'.`,
      null,
    )
  }

  /**
   * An answer that came back with an error status
   * @param status HTTP status code
   * @param reason status text of the answer
   */
  public static rejected(status: number, reason: string): HookReply {
    return HookReply.failed(
      reason,
      status,
      HookReply.WEB_PROTOCOL_ERROR,
      QueueStatus.ERROR,
    )
  }

  /**
   * A request no web server answered
   * @param late whether it ran out of time
   */
  public static unanswered(late: boolean): HookReply {
    return late
      ? HookReply.failed(
          '',
          -1,
          HookReply.WEB_TIMEOUT,
          QueueStatus.REQUEST_TIMEOUT,
        )
      : HookReply.failed(
          'Unable to connect to the remote server',
          -1,
          HookReply.WEB_CONNECT_FAILURE,
          QueueStatus.ERROR,
        )
  }

  /**
   * A request the queue never let through
   * @param status why the queue turned it away
   */
  public static queued(status: QueueStatusName): HookReply {
    return HookReply.failed('', -1, -1, status)
  }

  /**
   * A request without a usable answer
   * @param reason why it failed in the web server's words
   * @param status HTTP status code, or -1
   * @param web what .NET calls the state of the request, or -1
   * @param queue how the queue counts the failure
   */
  private static failed(
    reason: string,
    status: number,
    web: number,
    queue: QueueStatusName,
  ): HookReply {
    const code = HookReply.CODES.get(queue) ?? 5

    return new HookReply(
      false,
      reason,
      `'${reason}' httpcode=${String(status)} webstatus=${String(web)} response='', HttpQueueResult=${String(code)}.`,
      null,
      queue === QueueStatus.REQUEST_TIMEOUT,
    )
  }

  /**
   * A member of an answer, found whatever its casing
   * @param answer the answer as a JSON object
   * @param name name of the member
   */
  private static member(
    answer: Readonly<Record<string, unknown>>,
    name: string,
  ): unknown {
    const wanted = name.toLowerCase()
    const found = Object.keys(answer).find(
      (key: string): boolean => key.toLowerCase() === wanted,
    )

    return found === undefined ? undefined : answer[found]
  }

  /**
   * The result code of an answer, 255 if it has none
   * @param value the ResultCode member
   */
  private static code(value: unknown): number {
    if (typeof value === 'number') return value
    if (typeof value === 'string' && /^\d+$/u.test(value.trim())) {
      return Number(value)
    }

    return 255
  }
}
