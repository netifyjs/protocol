import { PhotonClient } from '../../../src/photon/client/bot/index.ts'
import { ClientConnection } from '../../../src/photon/client/connection/index.ts'
import { ServerEndpoint } from '../../../src/photon/client/endpoint/index.ts'
import type {
  ClientOptions,
  ClientTransport,
} from '../../../src/photon/client/options/index.ts'
import { ServerRole } from '../../../src/photon/balancing/role/index.ts'
import { PortTable } from '../../../src/photon/server/ports/index.ts'
import { Campus } from '../campus/index.ts'
import { Census } from '../census/index.ts'
import { Harbour } from '../harbour/index.ts'

/**
 * How one of the shipped examples is started
 */
export type ShowcaseOptions = {
  /**
   * Path of the example below example/photon
   */
  readonly script: string

  /**
   * Processes the example runs its servers in
   */
  readonly workers: number

  /**
   * Whether every worker has stream ports of its own
   */
  readonly apart: boolean

  /**
   * Variables the example reads besides its ports
   */
  readonly env?: Readonly<Record<string, string>>
}

/**
 * One of the shipped Photon examples running as its own process
 * @class
 */
export class Showcase {
  /**
   * Port moves that keep clear of the stock ports
   */
  private static readonly OFFSETS: readonly number[] = [
    11_000, 12_000, 13_000, 17_000,
  ]

  /**
   * The example's process
   */
  private readonly process: Bun.Subprocess

  /**
   * How the example was started
   */
  private readonly options: ShowcaseOptions

  /**
   * How far the example's ports sit above the stock ones
   */
  private readonly offset: number

  /**
   * Clients that are still around
   */
  private readonly clients: PhotonClient[]

  /**
   * @param process the example's process
   * @param options how the example was started
   * @param offset how far the example's ports sit above the stock ones
   */
  private constructor(
    process: Bun.Subprocess,
    options: ShowcaseOptions,
    offset: number,
  ) {
    this.process = process
    this.options = options
    this.offset = offset
    this.clients = []
  }

  /**
   * Starts an example and waits for every worker to take clients
   * @param options how the example is started
   */
  public static async open(options: ShowcaseOptions): Promise<Showcase> {
    const offset = Showcase.spare(options.workers)
    const child = Bun.spawn({
      /**
       * Bun and the example's entry script
       */
      cmd: [
        process.execPath,
        `${import.meta.dir}/../../../example/photon/${options.script}`,
      ],
      /**
       * Ports nobody else is on
       */
      env: { ...Bun.env, ...options.env, PORT_OFFSET: String(offset) },
      /**
       * Shows what the example logs
       */
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    const showcase = new Showcase(child, options, offset)
    await showcase.ready()

    return showcase
  }

  /**
   * A port move whose stream ports are all free
   * @param workers processes the example runs its servers in
   */
  private static spare(workers: number): number {
    const span = workers * PortTable.STRIDE
    const offset = Showcase.OFFSETS.find(
      (candidate: number): boolean =>
        Harbour.spare((PortTable.MASTER.tcp ?? 0) + candidate, span) &&
        Harbour.spare((PortTable.MASTER.webSocket ?? 0) + candidate, span),
    )
    if (offset === undefined) throw new Error('Ports are taken')

    return offset
  }

  /**
   * Waits for the Name Server of every worker to log a client in
   */
  public async ready(): Promise<void> {
    for (let worker = 0; worker < this.options.workers; worker++) {
      for (;;) {
        const client = PhotonClient.of(this.reach('probe', 'udp', worker))
        const up = await client.connect().then(
          (): boolean => true,
          (): boolean => false,
        )
        await client.disconnect()
        if (up) break
      }
    }
  }

  /**
   * A client that has logged in and reached the Master
   * @param userId who's playing
   * @param extra transport and login the test picks
   * @param worker whose Name Server to ask
   */
  public async client(
    userId: string,
    extra: Partial<ClientOptions> = {},
    worker = 0,
  ): Promise<PhotonClient> {
    const client = PhotonClient.of({
      ...this.reach(userId, extra.transport ?? 'tcp', worker),
      ...extra,
    })
    this.clients.push(client)

    return client.connect()
  }

  /**
   * A UDP connection to one worker's Name Server that stays there
   * @param worker whose Name Server to reach
   */
  public watch(worker: number): Promise<ClientConnection> {
    const options = this.reach('watcher', 'udp', worker)

    return ClientConnection.open(
      ServerEndpoint.of(options.hostname, options.port),
      ServerRole.NAME,
      options,
      Census.INIT,
    )
  }

  /**
   * Asks the example to replace its workers
   */
  public reload(): void {
    this.process.kill('SIGHUP')
  }

  /**
   * Disconnects every client and stops the example
   */
  public async close(): Promise<void> {
    for (const client of this.clients.splice(0)) {
      await client.disconnect().catch((): void => undefined)
    }

    this.process.kill('SIGINT')
    await this.process.exited
  }

  /**
   * How a client reaches the Name Server of one worker
   * @param userId who's playing
   * @param transport how every server is reached
   * @param worker whose Name Server to ask
   */
  private reach(
    userId: string,
    transport: ClientTransport,
    worker: number,
  ): ClientOptions {
    const stock =
      transport === 'secureWebSocket' ? null : PortTable.NAME[transport]
    if (stock === null) throw new Error('Listener is missing')

    const own = transport === 'udp' || this.options.apart

    return {
      hostname: '127.0.0.1',
      port: stock + this.offset + (own ? worker * PortTable.STRIDE : 0),
      transport,
      application: 'app',
      version: '1.0',
      userId,
      udp: Campus.QUICK,
    }
  }
}
