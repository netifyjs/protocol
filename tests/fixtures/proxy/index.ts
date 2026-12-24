import { createSocket, type RemoteInfo, type Socket as Udp } from 'node:dgram'
import { once } from 'node:events'
import {
  connect,
  createServer,
  type AddressInfo,
  type Server,
  type Socket,
} from 'node:net'

/**
 * How rough a UDP proxy gets
 */
export type TestWeather = {
  /**
   * Share of packets lost, from 0 to 1
   */
  readonly loss: number

  /**
   * Longest delay in ms
   */
  readonly jitter: number
}

/**
 * Bad network between a client and a server
 * @class
 */
export class TestProxy {
  /**
   * Port clients connect to
   */
  public readonly port: number

  /**
   * Sends new connections to another port
   */
  public readonly aim: (port: number) => void

  /**
   * Swallows traffic from now on
   */
  public readonly stall: () => void

  /**
   * Kills every connection and lets new ones through
   */
  public readonly cut: () => void

  /**
   * Kills the client half of every connection
   */
  public readonly orphan: () => void

  /**
   * Stops for good
   */
  public readonly close: () => void

  /**
   * @param port port clients connect to
   * @param aim sends new connections to another port
   * @param stall swallows traffic from now on
   * @param cut kills every connection
   * @param orphan kills the client half of every connection
   * @param close stops for good
   */
  private constructor(
    port: number,
    aim: (port: number) => void,
    stall: () => void,
    cut: () => void,
    orphan: () => void,
    close: () => void,
  ) {
    this.port = port
    this.aim = aim
    this.stall = stall
    this.cut = cut
    this.orphan = orphan
    this.close = close
  }

  /**
   * Sits in front of a TCP or WebSocket server
   * @param target port of the server
   */
  public static async tcp(target: number): Promise<TestProxy> {
    const inner = new Set<Socket>()
    const outer = new Set<Socket>()
    let stalled = false
    let goal = target

    const server: Server = createServer((client: Socket): void => {
      const upstream = connect(goal, '127.0.0.1')
      outer.add(client)
      inner.add(upstream)
      const pass =
        (to: Socket): ((data: Buffer) => void) =>
        (data: Buffer): void => {
          if (!stalled && !to.destroyed) to.write(data)
        }

      client.on('data', pass(upstream))
      upstream.on('data', pass(client))
      client.on('end', (): void => {
        upstream.end()
      })
      client.on('error', (): undefined => undefined)
      upstream.on('error', (): undefined => undefined)
      upstream.on('close', (): void => {
        client.destroy()
      })
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')

    const drop = (sockets: Set<Socket>): void => {
      for (const socket of sockets) socket.destroy()

      sockets.clear()
      stalled = false
    }

    return new TestProxy(
      (server.address() as AddressInfo).port,
      (port: number): void => {
        goal = port
      },
      (): void => {
        stalled = true
      },
      (): void => {
        drop(outer)
        drop(inner)
      },
      (): void => {
        drop(outer)
      },
      (): void => {
        drop(outer)
        drop(inner)
        server.close()
      },
    )
  }

  /**
   * Sits in front of a UDP server
   * @param target port of the server
   * @param weather how rough it gets
   */
  public static async udp(
    target: number,
    weather: TestWeather = { loss: 0, jitter: 0 },
  ): Promise<TestProxy> {
    const routes = new Map<number, Udp>()
    const dead = new Set<number>()
    let stalled = false
    let goal = target

    const front = createSocket('udp4')
    front.on('message', (data: Buffer, from: RemoteInfo): void => {
      if (stalled || dead.has(from.port)) return

      let back = routes.get(from.port)
      if (back === undefined) {
        back = createSocket('udp4')
        back.on('message', (reply: Buffer): void => {
          TestProxy.brave(weather, (): void => {
            if (!stalled && !dead.has(from.port)) {
              front.send(reply, from.port, from.address)
            }
          })
        })
        routes.set(from.port, back)
      }

      const way = back
      TestProxy.brave(weather, (): void => {
        if (!dead.has(from.port)) way.send(data, goal, '127.0.0.1')
      })
    })
    front.bind(0, '127.0.0.1')
    await once(front, 'listening')

    const cut = (): void => {
      for (const [port, back] of routes) {
        dead.add(port)
        back.close()
      }

      routes.clear()
      stalled = false
    }

    return new TestProxy(
      front.address().port,
      (port: number): void => {
        goal = port
      },
      (): void => {
        stalled = true
      },
      cut,
      cut,
      (): void => {
        cut()
        front.close()
      },
    )
  }

  /**
   * Loses a packet or holds it up
   * @param weather how rough it gets
   * @param send passes the packet on
   */
  private static brave(weather: TestWeather, send: () => void): void {
    if (Math.random() < weather.loss) return

    if (weather.jitter === 0) send()
    else setTimeout(send, Math.random() * weather.jitter)
  }
}
