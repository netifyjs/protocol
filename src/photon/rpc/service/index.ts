import type { PhotonValue } from '../../binary/value/index.ts'

/**
 * One WebRPC call a client asked for
 */
export type WebRpcCall = {
  /**
   * Path of the call
   */
  readonly uriPath: string

  /**
   * What the client sends along, or null
   */
  readonly parameters: PhotonValue | null

  /**
   * Web flags of the call, or null
   */
  readonly webFlags: number | null

  /**
   * Who's calling, or null
   */
  readonly userId: string | null

  /**
   * Values custom authentication left in the token, or null
   */
  readonly authCookie: Readonly<Record<string, unknown>> | null
}

/**
 * What a web service answered
 */
export type WebRpcResult = {
  /**
   * Result code of the web service
   */
  readonly resultCode: number

  /**
   * What the web service returned, or null
   */
  readonly parameters: PhotonValue | null

  /**
   * Result in words, or null
   */
  readonly message: string | null

  /**
   * Debug message of the response, empty if left out
   */
  readonly debugMessage?: string
}

/**
 * Runs WebRPC calls for a server
 */
export type WebRpcService = {
  /**
   * Runs one call
   * @param call path, parameters and caller
   */
  call(call: WebRpcCall): Promise<WebRpcResult>
}
