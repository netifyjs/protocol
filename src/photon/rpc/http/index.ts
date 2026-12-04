import {
  QueueStatus,
  type QueueStatusName,
  RequestQueue,
  type RequestQueueOptions,
} from '../../authentication/queue/index.ts'
import { PhotonDictionary } from '../../binary/dictionary/index.ts'
import { Kind } from '../../binary/kind/index.ts'
import { Shape } from '../../binary/shape/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import { JsonValues } from '../../message/json/values/index.ts'
import { WebRpcFault } from '../fault/index.ts'
import type {
  WebRpcCall,
  WebRpcResult,
  WebRpcService,
} from '../service/index.ts'

/**
 * Sends one HTTP request
 */
export type WebRpcFetch = (url: string, init: RequestInit) => Promise<Response>

/**
 * How a WebRPC web service is reached
 */
export type HttpWebRpcOptions = {
  /**
   * Address every path is added to, with an optional query string
   */
  readonly baseUrl: string

  /**
   * Value of the AppId field and URL tag, empty by default
   */
  readonly appId?: string

  /**
   * Value of the AppVersion field and URL tag, empty by default
   */
  readonly appVersion?: string

  /**
   * Value of the Region field and URL tag, empty by default
   */
  readonly region?: string

  /**
   * Value of the Cloud URL tag, empty by default
   */
  readonly cloud?: string

  /**
   * Longest wait for an answer in ms, 10000 by default
   */
  readonly timeout?: number

  /**
   * Limits of the request queue
   */
  readonly queue?: RequestQueueOptions

  /**
   * Sends the requests, fetch by default
   */
  readonly fetch?: WebRpcFetch
}

/**
 * Runs WebRPC calls against a web service the way Photon's WebRpcHandler does
 * @class
 */
export class HttpWebRpcService implements WebRpcService {
  /**
   * Web flag that sends the authentication cookie along
   */
  private static readonly SEND_AUTH_COOKIE: number = 0x02

  /**
   * Characters of an answer a failure message quotes
   */
  private static readonly QUOTED: number = 200

  /**
   * Address every path is added to, without its query string
   */
  private readonly base: string

  /**
   * Query string of the base address
   */
  private readonly tail: string

  /**
   * URL tags with their values
   */
  private readonly tags: ReadonlyMap<string, string>

  /**
   * Value of the AppId field
   */
  private readonly appId: string

  /**
   * Value of the AppVersion field
   */
  private readonly appVersion: string

  /**
   * Value of the Region field
   */
  private readonly region: string

  /**
   * Longest wait for an answer in ms
   */
  private readonly timeout: number

  /**
   * Limits how hard the web service is hit
   */
  private readonly queue: RequestQueue

  /**
   * Sends the requests
   */
  private readonly fetch: WebRpcFetch

  /**
   * @param options address, environment values and limits
   */
  public constructor(options: HttpWebRpcOptions) {
    const split = options.baseUrl.split('?')

    this.base = split.length > 1 ? (split[0] ?? '') : options.baseUrl
    this.tail = split.length > 1 ? (split[1] ?? '') : ''
    this.appId = options.appId ?? ''
    this.appVersion = options.appVersion ?? ''
    this.region = options.region ?? ''
    this.tags = new Map<string, string>([
      ['{AppId}', HttpWebRpcService.tag(this.appId)],
      ['{AppVersion}', HttpWebRpcService.tag(this.appVersion)],
      ['{Region}', HttpWebRpcService.tag(this.region)],
      ['{Cloud}', HttpWebRpcService.tag(options.cloud ?? '')],
    ])
    this.timeout = options.timeout ?? 10_000
    this.queue = new RequestQueue({
      /**
       * One request at a time
       */
      concurrency: 1,
      /**
       * Photon's limit of waiting requests
       */
      capacity: 5000,
      /**
       * Photon's longest wait for a turn
       */
      queueTimeout: 50_000,
      /**
       * Photon's pause after too many failures
       */
      reconnectInterval: 10_000,
      /**
       * Photon's failures in a row before the pause
       */
      maxErrors: 30,
      /**
       * Photon's timeouts in a row before the pause
       */
      maxTimeouts: 30,
      ...options.queue,
    })
    this.fetch =
      options.fetch ??
      ((url: string, init: RequestInit): Promise<Response> => fetch(url, init))
  }

  /**
   * A URL tag's value without spaces
   * @param value what the tag stands for
   */
  private static tag(value: string): string {
    return value.trim().replaceAll(' ', '')
  }

  /**
   * A call the queue never let through
   * @param url where the call was going
   * @param status why the queue turned it away
   */
  private static queued(url: string, status: QueueStatusName): WebRpcFault {
    return WebRpcFault.failed(
      `webRpc request to address '${url}' failed. HttpQueueResult:${status}`,
    )
  }

  /**
   * A call that left but got no usable answer
   * @param url where the call went
   * @param status how the queue counts the failure
   * @param web what .NET calls the state of the request
   * @param detail what went wrong in words
   */
  private static unanswered(
    url: string,
    status: QueueStatusName,
    web: string,
    detail: string,
  ): WebRpcFault {
    return WebRpcFault.failed(
      `webRpc request to address '${url}' failed. HttpQueueResult:${status}, WebStatus:${web}, Exception :${detail}`,
    )
  }

  /**
   * Whether a client sent a dictionary with text keys and any values
   * @param parameters what the client sent along
   */
  private static rooted(parameters: PhotonValue): boolean {
    return (
      parameters.kind === Kind.DICTIONARY &&
      parameters.shape.key?.kind === Kind.STRING &&
      parameters.shape.value?.kind === Kind.ANY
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
   * The result code of an answer as a byte, or null
   * @param value the ResultCode member
   */
  private static code(value: unknown): number | null {
    if (value === undefined || value === null) return 0

    const text = typeof value === 'string' ? value.trim() : ''
    const code =
      typeof value === 'number'
        ? value
        : /^\d+$/u.test(text)
          ? Number(text)
          : Number.NaN

    return Number.isInteger(code) && code >= 0 && code <= 255 ? code : null
  }

  /**
   * The message of an answer, or null
   * @param value the Message member
   */
  private static text(value: unknown): string | null {
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value)
    }

    return null
  }

  /**
   * Whether an answer's data has anything in it
   * @param data the Data member
   */
  private static filled(data: unknown): boolean {
    if (typeof data === 'string' || Array.isArray(data)) return data.length > 0

    return (
      typeof data === 'object' && data !== null && Object.keys(data).length > 0
    )
  }

  /**
   * JSON as the typed values .NET would read it into
   * @param json anything JSON can hold
   */
  private static typed(json: unknown): PhotonValue {
    if (Array.isArray(json)) {
      return PhotonValue.objects(
        (json as unknown[]).map<PhotonValue>((item: unknown): PhotonValue =>
          HttpWebRpcService.typed(item),
        ),
      )
    }

    if (typeof json !== 'object' || json === null) return JsonValues.read(json)

    const dictionary = PhotonDictionary.of(Shape.string(), Shape.any())
    for (const [name, value] of Object.entries<unknown>(
      json as Record<string, unknown>,
    )) {
      dictionary.set(name, HttpWebRpcService.typed(value))
    }

    return PhotonValue.dictionary(dictionary)
  }

  /**
   * The result in a web service's answer
   * @param url where the call went
   * @param text body of the answer
   */
  private static read(url: string, text: string): WebRpcResult {
    if (text === '') {
      throw WebRpcFault.failed(
        `WebRpc response for request to address ${url} is empty`,
      )
    }

    const quoted = text.slice(0, HttpWebRpcService.QUOTED)

    let json: unknown
    try {
      json = JSON.parse(text)
    } catch (cause) {
      throw HttpWebRpcService.malformed(
        url,
        quoted,
        cause instanceof Error ? cause.message : String(cause),
      )
    }

    if (json === null) {
      throw WebRpcFault.failed(
        `WebRpc response for request to address ${url} has wrong format: ${quoted}`,
      )
    }

    if (typeof json !== 'object' || Array.isArray(json)) {
      throw HttpWebRpcService.malformed(url, quoted, 'Answer is no object')
    }

    const answer = json as Record<string, unknown>
    const code = HttpWebRpcService.code(
      HttpWebRpcService.member(answer, 'ResultCode'),
    )
    if (code === null) {
      throw HttpWebRpcService.malformed(url, quoted, 'ResultCode is no byte')
    }

    const data = HttpWebRpcService.member(answer, 'Data')
    const filled = HttpWebRpcService.filled(data)

    return {
      /**
       * Result code of the web service
       */
      resultCode: code,
      /**
       * What the web service returned, or null
       */
      parameters: filled ? HttpWebRpcService.typed(data) : null,
      /**
       * Result in words, or null
       */
      message: HttpWebRpcService.text(
        HttpWebRpcService.member(answer, 'Message'),
      ),
      /**
       * The data again as JSON text
       */
      debugMessage: filled ? JSON.stringify(data) : '',
    }
  }

  /**
   * An answer that can't be read as a result
   * @param url where the call went
   * @param quoted start of the answer
   * @param detail what's wrong with it
   */
  private static malformed(
    url: string,
    quoted: string,
    detail: string,
  ): WebRpcFault {
    return WebRpcFault.failed(
      `WebRpc failed to deserialize resonse. Uri=${url} response=${quoted} error=${detail}`,
    )
  }

  /**
   * Posts one call to the web service
   * @param call path, parameters and caller
   */
  public async call(call: WebRpcCall): Promise<WebRpcResult> {
    const url = this.address(call.uriPath)
    const body = JSON.stringify(this.body(call))

    const status = await this.queue.enter()
    if (status !== null) throw HttpWebRpcService.queued(url, status)

    let answer: Response
    try {
      answer = await this.fetch(url, {
        /**
         * WebRPC always posts
         */
        method: 'POST',
        /**
         * JSON goes out and JSON is wanted back
         */
        headers: {
          /**
           * Says the body is JSON
           */
          'Content-Type': 'application/json',
          /**
           * Asks for JSON back
           */
          Accept: 'application/json',
        },
        /**
         * Environment, caller and parameters
         */
        body,
        /**
         * Cuts a slow service off
         */
        signal: AbortSignal.timeout(this.timeout),
      })
    } catch (cause) {
      const late = cause instanceof Error && cause.name === 'TimeoutError'
      const failed = late ? QueueStatus.REQUEST_TIMEOUT : QueueStatus.ERROR

      this.queue.leave(failed)
      throw HttpWebRpcService.unanswered(
        url,
        failed,
        late ? 'Timeout' : 'ConnectFailure',
        late
          ? 'The operation has timed out'
          : 'Unable to connect to the remote server',
      )
    }

    if (!answer.ok) {
      this.queue.leave(QueueStatus.ERROR)
      throw HttpWebRpcService.unanswered(
        url,
        QueueStatus.ERROR,
        'ProtocolError',
        `The remote server returned an error: (${String(answer.status)}) ${answer.statusText}.`,
      )
    }

    const text = await answer.text()

    this.queue.leave(null)
    return HttpWebRpcService.read(url, text)
  }

  /**
   * The address a path is posted to, with URL tags filled in
   * @param path path and query string the client asked for
   */
  private address(path: string): string {
    let url = `${this.base}/${path}${path.includes('?') ? '&' : '?'}${this.tail}`
    for (const [tag, value] of this.tags) {
      url = url.replaceAll(tag, value)
    }

    return url
  }

  /**
   * The JSON object a call posts
   * @param call path, parameters and caller
   */
  private body(call: WebRpcCall): Record<string, unknown> {
    const parameters = call.parameters
    const rooted = parameters !== null && HttpWebRpcService.rooted(parameters)
    const body: Record<string, unknown> = rooted
      ? { ...(JsonValues.write(parameters) as Record<string, unknown>) }
      : {}

    body['AppId'] = this.appId
    body['AppVersion'] = this.appVersion
    body['Region'] = this.region
    body['UserId'] = call.userId

    const flags = call.webFlags ?? 0
    if ((flags & HttpWebRpcService.SEND_AUTH_COOKIE) !== 0) {
      body['AuthCookie'] = call.authCookie
    }

    if (!rooted && parameters !== null && parameters.kind !== Kind.NULL) {
      body['RpcParams'] = JsonValues.write(parameters)
    }

    return body
  }
}
