import type { RequestQueueOptions } from '../../authentication/queue/index.ts'
import type { WebRpcFetch } from '../../rpc/http/index.ts'

/**
 * Hears about a hook that failed
 */
export type HookFailureListener = (message: string) => void

/**
 * How the WebHooks of a Game Server are set up, named after the plugin's keys
 */
export type WebHookSettings = {
  /**
   * Address every path is added to, with an optional query string
   */
  readonly baseUrl: string

  /**
   * Path told about new rooms, none by default
   */
  readonly pathCreate?: string

  /**
   * Path told about rooms that close, none by default
   */
  readonly pathClose?: string

  /**
   * Path told about joins, none by default
   */
  readonly pathJoin?: string

  /**
   * Path told about actors that leave, none by default
   */
  readonly pathLeave?: string

  /**
   * Path saved rooms are loaded from, the create path by default
   */
  readonly pathLoad?: string

  /**
   * Path forwarded property changes go to, none by default
   */
  readonly pathGameProperties?: string

  /**
   * Path forwarded events go to, none by default
   */
  readonly pathEvent?: string

  /**
   * Whether rooms are saved and loaded, off by default
   */
  readonly isPersistent?: boolean

  /**
   * Whether clients hear about failed hooks, off by default
   */
  readonly hasErrorInfo?: boolean

  /**
   * Whether a plain join may load a saved room, on by default
   */
  readonly asyncJoin?: boolean

  /**
   * Headers added to every request, none by default
   */
  readonly customHttpHeaders?: Readonly<Record<string, string>>

  /**
   * Value of the AppId field and URL tag, the room's application by default
   */
  readonly appId?: string

  /**
   * Value of the AppVersion field and URL tag, the room's version by default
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
   * Times a failed request is sent again, 3 by default
   */
  readonly retries?: number

  /**
   * Limits of each room's request queue
   */
  readonly queue?: RequestQueueOptions

  /**
   * Sends the requests, fetch by default
   */
  readonly fetch?: WebRpcFetch

  /**
   * Hears about every failed hook, the error console by default
   */
  readonly failed?: HookFailureListener
}

/**
 * Where the hooks of one room go and what they call the application
 * @class
 */
export class HookRoutes {
  /**
   * Value of the AppId field
   */
  public readonly appId: string

  /**
   * Value of the AppVersion field
   */
  public readonly appVersion: string

  /**
   * Value of the Region field
   */
  public readonly region: string

  /**
   * Address told about new rooms, or empty
   */
  public readonly create: string

  /**
   * Address told about rooms that close, or empty
   */
  public readonly close: string

  /**
   * Address told about joins, or empty
   */
  public readonly join: string

  /**
   * Address told about actors that leave, or empty
   */
  public readonly leave: string

  /**
   * Address saved rooms are loaded from, or empty
   */
  public readonly load: string

  /**
   * Address forwarded property changes go to, or empty
   */
  public readonly properties: string

  /**
   * Address forwarded events go to, or empty
   */
  public readonly event: string

  /**
   * Whether rooms are saved and loaded
   */
  public readonly persistent: boolean

  /**
   * @param configuration paths and environment values
   * @param application application of the room
   * @param version version of that application
   */
  public constructor(
    configuration: WebHookConfiguration,
    application: string,
    version: string,
  ) {
    const settings = configuration.settings
    const appId = settings.appId ?? application
    const appVersion = settings.appVersion ?? version
    const region = settings.region ?? ''
    const tags = new Map<string, string>([
      ['{AppId}', HookRoutes.tag(appId)],
      ['{AppVersion}', HookRoutes.tag(appVersion)],
      ['{Region}', HookRoutes.tag(region)],
      ['{Cloud}', HookRoutes.tag(settings.cloud ?? '')],
    ])
    const base = configuration.baseUrl

    this.appId = appId
    this.appVersion = appVersion
    this.region = region
    this.create = HookRoutes.address(base, settings.pathCreate, tags)
    this.close = HookRoutes.address(base, settings.pathClose, tags)
    this.join = HookRoutes.address(base, settings.pathJoin, tags)
    this.leave = HookRoutes.address(base, settings.pathLeave, tags)
    this.load = HookRoutes.address(base, settings.pathLoad, tags)
    this.properties = HookRoutes.address(
      base,
      settings.pathGameProperties,
      tags,
    )
    this.event = HookRoutes.address(base, settings.pathEvent, tags)
    this.persistent =
      configuration.persistent && this.create !== '' && this.close !== ''
  }

  /**
   * A URL tag's value without spaces
   * @param value what the tag stands for
   */
  private static tag(value: string): string {
    return value.trim().replaceAll(' ', '')
  }

  /**
   * The address of one path with URL tags filled in, or empty
   * @param baseUrl address every path is added to
   * @param path one of the configured paths, or nothing
   * @param tags URL tags with their values
   */
  private static address(
    baseUrl: string,
    path: string | undefined,
    tags: ReadonlyMap<string, string>,
  ): string {
    const setting = (path ?? '').trim()
    if (setting === '') return ''

    const split = baseUrl.split('?')
    const base = split.length > 1 ? (split[0] ?? '') : baseUrl
    const tail = split.length > 1 ? (split[1] ?? '') : ''

    let url = `${base}/${setting}?${tail}`
    for (const [tag, value] of tags) {
      url = url.replaceAll(tag, value)
    }

    return url
  }
}

/**
 * The WebHooks settings of a Game Server with every default filled in
 * @class
 */
export class WebHookConfiguration {
  /**
   * What the caller chose
   */
  public readonly settings: WebHookSettings

  /**
   * Address every path is added to
   */
  public readonly baseUrl: string

  /**
   * Whether the persistence switch is on
   */
  public readonly persistent: boolean

  /**
   * Whether clients hear about failed hooks
   */
  public readonly hasErrorInfo: boolean

  /**
   * Whether a plain join may load a saved room
   */
  public readonly asyncJoin: boolean

  /**
   * Headers added to every request
   */
  public readonly headers: Readonly<Record<string, string>>

  /**
   * Longest wait for an answer in ms
   */
  public readonly timeout: number

  /**
   * Times a failed request is sent again
   */
  public readonly retries: number

  /**
   * Limits of each room's request queue
   */
  public readonly queue: RequestQueueOptions

  /**
   * Sends the requests
   */
  public readonly fetch: WebRpcFetch

  /**
   * Hears about every failed hook
   */
  public readonly failed: HookFailureListener

  /**
   * @param settings what the caller chose
   */
  private constructor(settings: WebHookSettings) {
    const persistent = settings.isPersistent ?? false

    this.settings = settings
    this.baseUrl = settings.baseUrl.trim()
    this.persistent = persistent
    this.hasErrorInfo = settings.hasErrorInfo ?? false
    this.asyncJoin = persistent && (settings.asyncJoin ?? true)
    this.headers = settings.customHttpHeaders ?? {}
    this.timeout = settings.timeout ?? 10_000
    this.retries = settings.retries ?? 3
    this.queue = {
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
      reconnectInterval: 60_000,
      /**
       * Photon's failures in a row before the pause
       */
      maxErrors: 30,
      /**
       * Photon's timeouts in a row before the pause
       */
      maxTimeouts: 30,
      ...settings.queue,
    }
    this.fetch =
      settings.fetch ??
      ((url: string, init: RequestInit): Promise<Response> => fetch(url, init))
    this.failed =
      settings.failed ??
      ((message: string): void => {
        console.error(message)
      })
  }

  /**
   * Settings with the stock values where nothing was chosen
   * @param settings what the caller chose
   */
  public static of(settings: WebHookSettings): WebHookConfiguration {
    if (settings.baseUrl.trim() === '') throw new Error('Base URL is missing')

    return new WebHookConfiguration(settings)
  }

  /**
   * Where the hooks of one room go
   * @param application application of the room
   * @param version version of that application
   */
  public routes(application: string, version: string): HookRoutes {
    return new HookRoutes(this, application, version)
  }
}
