/* eslint-disable @typescript-eslint/no-extraneous-class */
import type { RoleName, TransportPorts } from '../config/index.ts'

/**
 * The port of every transport of one server, null for no listener
 */
export type RolePorts = {
  /**
   * Reliable UDP, or null
   */
  readonly udp: number | null

  /**
   * TCP, or null
   */
  readonly tcp: number | null

  /**
   * WebSocket, or null
   */
  readonly webSocket: number | null

  /**
   * WebSocket over TLS, or null
   */
  readonly secureWebSocket: number | null
}

/**
 * How far a worker's ports sit above the configured ones
 */
export type PortShift = {
  /**
   * Added to the UDP port
   */
  readonly udp: number

  /**
   * Added to every other port
   */
  readonly stream: number
}

/**
 * The ports Photon ships with and the ones a server ends up on
 * @class
 */
export class PortTable {
  /**
   * Ports of a stock Name Server
   */
  public static readonly NAME: RolePorts = {
    udp: 5058,
    tcp: 4533,
    webSocket: 9093,
    secureWebSocket: 19_093,
  }

  /**
   * Ports of a stock Master Server
   */
  public static readonly MASTER: RolePorts = {
    udp: 5055,
    tcp: 4530,
    webSocket: 9090,
    secureWebSocket: 19_090,
  }

  /**
   * Ports of a stock Game Server
   */
  public static readonly GAME: RolePorts = {
    udp: 5056,
    tcp: 4531,
    webSocket: 9091,
    secureWebSocket: 19_091,
  }

  /**
   * Ports between one worker and the next
   */
  public static readonly STRIDE: number = 4

  /**
   * No shift at all
   */
  public static readonly STILL: PortShift = { udp: 0, stream: 0 }

  /**
   * The stock ports of one server
   * @param role which server
   */
  public static stock(role: RoleName): RolePorts {
    if (role === 'name') return PortTable.NAME

    return role === 'master' ? PortTable.MASTER : PortTable.GAME
  }

  /**
   * The ports one server asks for
   * @param role which server
   * @param chosen what the configuration says
   * @param secure whether a certificate is there
   * @param shift how far this worker sits above the configured ports
   * @param index place among servers of the same role
   */
  public static plan(
    role: RoleName,
    chosen: TransportPorts = {},
    secure = false,
    shift: PortShift = PortTable.STILL,
    index = 0,
  ): RolePorts {
    const stock = PortTable.stock(role)
    if (!secure && typeof chosen.secureWebSocket === 'number') {
      throw new Error('Certificate is missing')
    }

    return {
      udp: PortTable.port(chosen.udp, stock.udp, shift.udp + index),
      tcp: PortTable.port(chosen.tcp, stock.tcp, shift.stream + index),
      webSocket: PortTable.port(
        chosen.webSocket,
        stock.webSocket,
        shift.stream + index,
      ),
      secureWebSocket: secure
        ? PortTable.port(
            chosen.secureWebSocket,
            stock.secureWebSocket,
            shift.stream + index,
          )
        : null,
    }
  }

  /**
   * One port with its shift, 0 and null as they are
   * @param chosen what the configuration says
   * @param stock port Photon ships with, or null
   * @param shift how far above it this worker sits
   */
  private static port(
    chosen: number | null | undefined,
    stock: number | null,
    shift: number,
  ): number | null {
    if (chosen === null) return null
    if (chosen === undefined) return stock === null ? null : stock + shift
    if (!Number.isInteger(chosen) || chosen < 0 || chosen > 65_535) {
      throw new RangeError('Port is invalid')
    }

    return chosen === 0 ? 0 : chosen + shift
  }
}
