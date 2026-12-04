import { AttributeKey, type Channel } from '@netifyjs/netify'

import type { UpgradeQuery } from '../query/index.ts'
import { Subprotocol, type SubprotocolName } from '../subprotocol/index.ts'

/**
 * What a WebSocket connection settled during its upgrade
 * @class
 */
export class WebSocketNegotiation {
  /**
   * Where each connection keeps its negotiation
   */
  public static readonly key: AttributeKey<WebSocketNegotiation> =
    new AttributeKey<WebSocketNegotiation>(
      'netify:protocol:photon:websocket:negotiation',
    )

  /**
   * Subprotocol the connection speaks
   */
  public readonly subprotocol: SubprotocolName

  /**
   * Path and query the client upgraded on
   */
  public readonly query: UpgradeQuery

  /**
   * Session id sent to a JSON client, or null
   */
  public readonly session: string | null

  /**
   * @param subprotocol subprotocol the connection speaks
   * @param query path and query the client upgraded on
   * @param session session id sent to a JSON client, or null
   */
  private constructor(
    subprotocol: SubprotocolName,
    query: UpgradeQuery,
    session: string | null,
  ) {
    this.subprotocol = subprotocol
    this.query = query
    this.session = session
  }

  /**
   * The outcome of an upgrade
   * @param subprotocol subprotocol the connection speaks
   * @param query path and query the client upgraded on
   * @param session session id sent to a JSON client, or null
   */
  public static of(
    subprotocol: SubprotocolName,
    query: UpgradeQuery,
    session: string | null = null,
  ): WebSocketNegotiation {
    return new WebSocketNegotiation(subprotocol, query, session)
  }

  /**
   * What a connection settled, or null
   * @param channel the connection
   */
  public static on(channel: Channel): WebSocketNegotiation | null {
    return channel.attributes.get<WebSocketNegotiation>(
      WebSocketNegotiation.key,
    )
  }

  /**
   * A subprotocol name the server knows, or null
   * @param name what the handshake agreed on, or null
   */
  public static known(name: string | null): SubprotocolName | null {
    return (
      Object.values<SubprotocolName>(Subprotocol).find(
        (known: SubprotocolName): boolean => known === name,
      ) ?? null
    )
  }

  /**
   * The connection carries JSON text
   */
  public get json(): boolean {
    return this.subprotocol === Subprotocol.JSON
  }

  /**
   * Keeps this on a connection
   * @param channel the connection
   */
  public attach(channel: Channel): void {
    channel.attributes.set<WebSocketNegotiation>(WebSocketNegotiation.key, this)
  }
}
