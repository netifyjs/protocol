import type { CustomAuthentication } from '../../balancing/entity/authentication/index.ts'
import type { EnetOptions } from '../../enet/options/index.ts'
import type { SubprotocolName } from '../../websocket/subprotocol/index.ts'

/**
 * A way a client reaches the servers
 */
export type ClientTransport = 'udp' | 'tcp' | 'webSocket' | 'secureWebSocket'

/**
 * Everything a client needs to log in and play
 */
export type ClientOptions = {
  /**
   * Host name or IP of the Name Server
   */
  readonly hostname: string

  /**
   * Port of the Name Server for the chosen transport
   */
  readonly port: number

  /**
   * How every server is reached
   */
  readonly transport: ClientTransport

  /**
   * Serialisation the client speaks, GpBinary 1.8 by default
   */
  readonly protocol?: SubprotocolName

  /**
   * Id of the game
   */
  readonly application: string

  /**
   * Version of the game
   */
  readonly version: string

  /**
   * Who's playing, picked by the server by default
   */
  readonly userId?: string

  /**
   * Region the client asks for, eu by default
   */
  readonly region?: string

  /**
   * Custom authentication the login brings, none by default
   */
  readonly authentication?: CustomAuthentication

  /**
   * Logs in once and shows the token as it connects, off by default
   */
  readonly once?: boolean

  /**
   * Encrypts logins, on by default for binary protocols
   */
  readonly encrypt?: boolean

  /**
   * Accepts certificates nobody signed, off by default
   */
  readonly insecure?: boolean

  /**
   * Timing and limits of reliable UDP
   */
  readonly udp?: EnetOptions
}
