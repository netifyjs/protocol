import { PhotonClient } from '../../../src/photon/client/bot/index.ts'
import type { ClientOptions } from '../../../src/photon/client/options/index.ts'
import type { EnetOptions } from '../../../src/photon/enet/options/index.ts'
import type {
  PhotonConfig,
  TransportPorts,
} from '../../../src/photon/server/config/index.ts'
import { PhotonServer } from '../../../src/photon/server/host/index.ts'
import type { RolePorts } from '../../../src/photon/server/ports/index.ts'
import { Certificates } from '../certificate/index.ts'

/**
 * A whole Photon deployment on loopback with clients that walk through it
 * @class
 */
export class Campus {
  /**
   * Reliable UDP that doesn't wait around
   */
  public static readonly QUICK: EnetOptions = {
    ackDelay: 0,
    sendDelay: 0,
    resendTimeout: 20,
  }

  /**
   * Any free port for every transport
   */
  public static readonly FREE: TransportPorts = {
    udp: 0,
    tcp: 0,
    webSocket: 0,
    secureWebSocket: 0,
  }

  /**
   * The deployment
   */
  public readonly server: PhotonServer

  /**
   * Clients that are still around
   */
  private readonly clients: PhotonClient[]

  /**
   * @param server the deployment
   */
  private constructor(server: PhotonServer) {
    this.server = server
    this.clients = []
  }

  /**
   * What a deployment on free loopback ports is set up with
   * @param extra what a test changes
   */
  public static async config(
    extra: Partial<PhotonConfig> = {},
  ): Promise<PhotonConfig> {
    return {
      token: { tokenKey: 'token key', hmacKey: 'hmac key' },
      bind: '127.0.0.1',
      tls: await Certificates.selfSigned(),
      name: { ports: Campus.FREE },
      master: { ports: Campus.FREE, gameChangesPublishInterval: 20 },
      games: [{ ports: Campus.FREE }],
      udp: Campus.QUICK,
      ...extra,
    }
  }

  /**
   * Binds a deployment on free loopback ports
   * @param extra what a test changes
   */
  public static async open(extra: Partial<PhotonConfig> = {}): Promise<Campus> {
    const config = await Campus.config(extra)

    return new Campus(await PhotonServer.of(config).bind())
  }

  /**
   * Ports the Name Server got
   */
  public get name(): RolePorts {
    const ports = this.server.ports.name
    if (ports === null) throw new Error('Name Server is missing')

    return ports
  }

  /**
   * A client that has logged in and reached the Master
   * @param userId who's playing
   * @param extra transport, protocol and login the test picks
   */
  public async client(
    userId: string,
    extra: Partial<ClientOptions> = {},
  ): Promise<PhotonClient> {
    const transport = extra.transport ?? 'tcp'
    const port = this.name[transport]
    if (port === null) throw new Error('Listener is missing')

    const options: ClientOptions = {
      hostname: '127.0.0.1',
      port,
      transport,
      application: 'app',
      version: '1.0',
      userId,
      insecure: true,
      udp: Campus.QUICK,
      ...extra,
    }
    const client = PhotonClient.of(options)
    this.clients.push(client)

    return client.connect()
  }

  /**
   * Disconnects every client and closes every listener
   */
  public async close(): Promise<void> {
    for (const client of this.clients) {
      await client.disconnect()
    }

    await this.server.shutdown()
  }
}
