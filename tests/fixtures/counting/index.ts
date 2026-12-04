import {
  type CounterStore,
  MemoryCounterStore,
} from '../../../src/smartfox/pro/index.ts'

/**
 * A counter store other processes reach over HTTP
 * @class
 */
export class CounterService {
  /**
   * Where the service listens
   */
  public readonly url: string

  /**
   * The listening server
   */
  private readonly server: Bun.Server<undefined>

  /**
   * @param counts does the counting
   */
  private constructor(counts: MemoryCounterStore) {
    this.server = Bun.serve({
      /**
       * Loopback only
       */
      hostname: '127.0.0.1',
      /**
       * Any free port
       */
      port: 0,
      /**
       * Counts or clears the key in the query
       * @param request what a store client sent
       */
      fetch: async (request: Request): Promise<Response> => {
        const url = new URL(request.url)
        const key = url.searchParams.get('key') ?? ''
        if (url.pathname !== '/hit') {
          await counts.clear(key)

          return new Response('0')
        }

        const window = Number(url.searchParams.get('window'))

        return new Response(String(await counts.hit(key, window)))
      },
    })
    this.url = `http://127.0.0.1:${String(this.server.port)}`
  }

  /**
   * A service with nothing counted
   */
  public static start(): CounterService {
    return new CounterService(new MemoryCounterStore())
  }

  /**
   * Stops listening
   */
  public stop(): Promise<void> {
    return this.server.stop(true)
  }
}

/**
 * Counts in a counter service
 * @class
 */
export class RemoteCounters implements CounterStore {
  /**
   * Where the service listens
   */
  private readonly url: string

  /**
   * @param url where the service listens
   */
  public constructor(url: string) {
    this.url = url
  }

  /**
   * Counts one more and gives the total so far
   * @param key what's being counted
   * @param window how long a count lasts in ms
   */
  public async hit(key: string, window: number): Promise<number> {
    const query = new URLSearchParams({ key, window: String(window) })
    const response = await fetch(`${this.url}/hit?${query.toString()}`)

    return Number(await response.text())
  }

  /**
   * Starts a count over
   * @param key what was being counted
   */
  public async clear(key: string): Promise<void> {
    const query = new URLSearchParams({ key })

    await fetch(`${this.url}/clear?${query.toString()}`)
  }
}
