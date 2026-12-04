import { PhotonClient } from '../../../src/photon/client/bot/index.ts'
import type {
  ClientOptions,
  ClientTransport,
} from '../../../src/photon/client/options/index.ts'
import type { InitFields } from '../../../src/photon/message/init/request/index.ts'
import { PortTable } from '../../../src/photon/server/ports/index.ts'
import { Subprotocol } from '../../../src/photon/websocket/subprotocol/index.ts'
import type { Report } from '../district/index.ts'

/**
 * Clients for a deployment of several shards, and what the shards report
 * @class
 */
export class Census {
  /**
   * The init request of a GpBinary 1.8 client
   */
  public static readonly INIT: InitFields = {
    protocol: Subprotocol.GP_BINARY_V18,
    application: 'app',
  }

  /**
   * How far each transport's listener sits above a server's first port
   */
  public static readonly OFFSETS: Readonly<Record<ClientTransport, number>> = {
    udp: 0,
    tcp: 0,
    webSocket: 10,
    secureWebSocket: 60,
  }

  /**
   * First port of the deployment's row
   */
  public readonly port: number

  /**
   * First port the shards answer questions on
   */
  public readonly probe: number

  /**
   * Number of shards
   */
  private readonly count: number

  /**
   * Clients that are still around
   */
  private readonly clients: PhotonClient[]

  /**
   * @param port first port of the deployment's row
   * @param probe first port the shards answer questions on
   * @param count number of shards
   */
  public constructor(port: number, probe: number, count: number) {
    this.port = port
    this.probe = probe
    this.count = count
    this.clients = []
  }

  /**
   * A client that has logged in and reached the Master
   * @param userId who's playing
   * @param extra transport, protocol and login the test picks
   * @param shard whose Name Server to ask
   */
  public async client(
    userId: string,
    extra: Partial<ClientOptions> = {},
    shard = 0,
  ): Promise<PhotonClient> {
    const transport = extra.transport ?? 'tcp'
    const options: ClientOptions = {
      ...this.options(transport, shard),
      userId,
      ...extra,
    }
    const client = PhotonClient.of(options)
    this.clients.push(client)

    return client.connect()
  }

  /**
   * How a client reaches the Name Server of one shard
   * @param transport how every server is reached
   * @param shard whose Name Server to ask
   */
  public options(transport: ClientTransport, shard = 0): ClientOptions {
    return {
      hostname: '127.0.0.1',
      port: this.listener(Census.OFFSETS[transport], shard),
      transport,
      application: 'app',
      version: '1.0',
      insecure: true,
      udp: { ackDelay: 0, sendDelay: 0, resendTimeout: 20 },
    }
  }

  /**
   * The port one shard listens on
   * @param offset how far the listener sits above the first port
   * @param shard which shard
   */
  public listener(offset: number, shard: number): number {
    return this.port + offset + shard * PortTable.STRIDE
  }

  /**
   * What one shard says about itself, or null
   * @param shard which shard
   */
  public async report(shard: number): Promise<Report | null> {
    try {
      const answer = await fetch(
        `http://127.0.0.1:${String(this.probe + shard)}/`,
      )

      return (await answer.json()) as Report
    } catch {
      return null
    }
  }

  /**
   * What every shard that answers says about itself
   */
  public async reports(): Promise<Report[]> {
    const reports: Report[] = []
    for (let shard = 0; shard < this.count; shard++) {
      const report = await this.report(shard)
      if (report !== null) reports.push(report)
    }

    return reports
  }

  /**
   * The shard a room lives on, or null
   * @param room name of the room
   */
  public async home(room: string): Promise<Report | null> {
    const reports = await this.reports()

    return (
      reports.find((report: Report): boolean => report.rooms.includes(room)) ??
      null
    )
  }

  /**
   * Waits for a shard to answer from a process other than the one given
   * @param shard which shard
   * @param pid the process that went away, 0 for any
   */
  public async back(shard: number, pid = 0): Promise<Report> {
    for (;;) {
      const report = await this.report(shard)
      if (report !== null && report.pid !== pid) return report

      await Bun.sleep(25)
    }
  }

  /**
   * Disconnects every client that's still connected
   */
  public async leave(): Promise<void> {
    for (const client of this.clients.splice(0)) {
      await client.disconnect().catch((): void => undefined)
    }
  }
}
