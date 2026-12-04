import {
  ErrorMessage,
  ErrorMessages,
} from '../../balancing/code/message/index.ts'
import { Kind } from '../../binary/kind/index.ts'
import type { PhotonValue } from '../../binary/value/index.ts'
import { JsonValues } from '../../message/json/values/index.ts'
import { AuthenticationFailure } from '../failure/index.ts'
import type {
  AuthenticationAttempt,
  AuthenticationProvider,
} from '../provider/index.ts'
import {
  QueueStatus,
  type QueueStatusName,
  RequestQueue,
  type RequestQueueOptions,
} from '../queue/index.ts'
import { AuthenticationResult } from '../result/index.ts'

/**
 * Sends one HTTP request
 */
export type HttpCall = (url: string, init: RequestInit) => Promise<Response>

/**
 * How an authentication service is reached
 */
export type HttpAuthenticationOptions = {
  /**
   * Address of the service
   */
  readonly url: string

  /**
   * Query pairs sent with every request
   */
  readonly pairs?: Readonly<Record<string, string>>

  /**
   * Whether an unreachable service turns players away, true by default
   */
  readonly rejectIfUnavailable?: boolean

  /**
   * Whether everything goes out as one JSON body, false by default
   */
  readonly forwardAsJson?: boolean

  /**
   * Longest wait for an answer in ms, 30000 by default
   */
  readonly timeout?: number

  /**
   * Limits of the request queue
   */
  readonly queue?: RequestQueueOptions

  /**
   * Sends the requests, fetch by default
   */
  readonly call?: HttpCall
}

/**
 * A request ready to send
 */
type Prepared = {
  /**
   * Address with its query string
   */
  readonly url: string

  /**
   * Method, headers and body
   */
  readonly init: RequestInit
}

/**
 * Asks a web service whether a player may log in
 * @class
 */
export class HttpAuthenticationProvider implements AuthenticationProvider {
  /**
   * Address of the service
   */
  private readonly url: string

  /**
   * Query pairs sent with every request
   */
  private readonly pairs: ReadonlyMap<string, string>

  /**
   * Whether an unreachable service turns players away
   */
  private readonly rejectIfUnavailable: boolean

  /**
   * Whether everything goes out as one JSON body
   */
  private readonly forwardAsJson: boolean

  /**
   * Longest wait for an answer in ms
   */
  private readonly timeout: number

  /**
   * Limits how hard the service is hit
   */
  private readonly queue: RequestQueue

  /**
   * Sends the requests
   */
  private readonly call: HttpCall

  /**
   * @param options address, fixed pairs and limits
   */
  public constructor(options: HttpAuthenticationOptions) {
    this.url = options.url
    this.pairs = new Map<string, string>(
      Object.entries<string>(options.pairs ?? {}),
    )
    this.rejectIfUnavailable = options.rejectIfUnavailable ?? true
    this.forwardAsJson = options.forwardAsJson ?? false
    this.timeout = options.timeout ?? 30_000
    this.queue = new RequestQueue(options.queue)
    this.call =
      options.call ??
      ((url: string, init: RequestInit): Promise<Response> => fetch(url, init))
  }

  /**
   * Asks the service about one login
   * @param attempt type, query string and body
   */
  public async authenticate(
    attempt: AuthenticationAttempt,
  ): Promise<AuthenticationResult> {
    const request = this.forwardAsJson
      ? this.merged(attempt)
      : this.plain(attempt)

    const status = await this.queue.enter()
    if (status !== null) return this.unavailable(status)

    let answer: Response
    try {
      answer = await this.call(request.url, {
        ...request.init,
        /**
         * Cuts a slow service off
         */
        signal: AbortSignal.timeout(this.timeout),
      })
    } catch (cause) {
      const failed = HttpAuthenticationProvider.timedOut(cause)
        ? QueueStatus.REQUEST_TIMEOUT
        : QueueStatus.ERROR

      this.queue.leave(failed)
      return this.unavailable(failed)
    }

    const body = new Uint8Array(await answer.arrayBuffer())
    if (!answer.ok && body.length === 0) {
      this.queue.leave(QueueStatus.ERROR)
      return this.unavailable(QueueStatus.ERROR)
    }

    this.queue.leave(null)
    return HttpAuthenticationProvider.read(body)
  }

  /**
   * Whether a failed call ran out of time
   * @param cause what the call threw
   */
  private static timedOut(cause: unknown): boolean {
    return cause instanceof Error && cause.name === 'TimeoutError'
  }

  /**
   * The result in a service's answer
   * @param body bytes of the answer
   */
  private static read(body: Uint8Array): AuthenticationResult {
    if (body.length === 0) {
      throw new AuthenticationFailure(
        ErrorMessage.CUSTOM_AUTHENTICATION_NO_RESPONSE_DATA,
      )
    }

    const text = new TextDecoder()
      .decode(body)
      .replace(/^[\u{feff}\u{200b}]+/u, '')
      .trim()
    if (text === '') {
      throw new AuthenticationFailure(
        ErrorMessage.CUSTOM_AUTHENTICATION_EMPTY_RESPONSE,
      )
    }

    try {
      return AuthenticationResult.parse(text)
    } catch (cause) {
      throw new AuthenticationFailure(
        ErrorMessages.format(
          ErrorMessage.CUSTOM_AUTHENTICATION_DESERIALIZATION_FAILED,
          cause instanceof Error ? cause.message : String(cause),
        ),
        { cause },
      )
    }
  }

  /**
   * The pairs of a query string
   * @param query text after the question mark, or null
   */
  private static parse(query: string | null): [string, string][] {
    return [...new URLSearchParams(query ?? '').entries()]
  }

  /**
   * A dictionary with text keys as a JSON object, or null
   * @param data body from the client
   */
  private static object(data: PhotonValue): Record<string, unknown> | null {
    if (data.kind !== Kind.DICTIONARY && data.kind !== Kind.HASHTABLE) {
      return null
    }

    const json = JsonValues.write(data)
    if (typeof json !== 'object' || json === null || Array.isArray(json)) {
      return null
    }

    return json as Record<string, unknown>
  }

  /**
   * What a service that can't be reached counts as
   * @param status why there's no answer
   */
  private unavailable(status: QueueStatusName): AuthenticationResult {
    if (!this.rejectIfUnavailable) return AuthenticationResult.ok()

    throw new AuthenticationFailure(
      ErrorMessages.format(
        ErrorMessage.CUSTOM_AUTHENTICATION_SERVICE_ERROR,
        status,
      ),
    )
  }

  /**
   * A request with the client's values in the query string and body
   * @param attempt type, query string and body
   */
  private plain(attempt: AuthenticationAttempt): Prepared {
    const query = new URLSearchParams([...this.pairs.entries()])
    for (const [name, value] of HttpAuthenticationProvider.parse(
      attempt.parameters,
    )) {
      if (!this.pairs.has(name)) query.append(name, value)
    }

    const text = query.toString()
    const joint = this.url.includes('?') ? '&' : '?'
    const url = text === '' ? this.url : `${this.url}${joint}${text}`

    const data = attempt.data
    if (data === null) return { url, init: { method: 'GET' } }

    const raw = data.raw()
    if (raw !== null) return { url, init: { method: 'POST', body: raw } }

    const string = data.text()
    if (string !== null) return { url, init: { method: 'POST', body: string } }

    const object = HttpAuthenticationProvider.object(data)
    if (object === null) {
      throw new AuthenticationFailure(
        ErrorMessage.AUTHENTICATION_DATA_TYPE_NOT_SUPPORTED,
      )
    }

    return { url, init: HttpAuthenticationProvider.json(object) }
  }

  /**
   * A request with everything in one JSON body
   * @param attempt type, query string and body
   */
  private merged(attempt: AuthenticationAttempt): Prepared {
    const object =
      attempt.data === null
        ? {}
        : HttpAuthenticationProvider.object(attempt.data)
    if (object === null) {
      throw new AuthenticationFailure(
        ErrorMessage.JSON_MODE_AUTHENTICATION_DATA,
      )
    }

    const body: Record<string, unknown> = { ...object }
    for (const [name, value] of HttpAuthenticationProvider.parse(
      attempt.parameters,
    )) {
      body[name] = value
    }

    for (const [name, value] of this.pairs) {
      body[name] = value
    }

    return { url: this.url, init: HttpAuthenticationProvider.json(body) }
  }

  /**
   * A POST with a JSON body
   * @param body what to send
   */
  private static json(body: Record<string, unknown>): RequestInit {
    return {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  }
}
