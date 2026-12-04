import type { PhotonValue } from '../../../../binary/value/index.ts'
import { PacketAdapter } from '../../adapter/index.ts'

/**
 * Asks a server to call a web service
 * @class
 */
export class WebRpcRequest extends PacketAdapter {
  /**
   * Path of the call
   */
  public readonly uriPath: string

  /**
   * What the call sends, or null
   */
  public readonly parameters: PhotonValue | null

  /**
   * Web flags for the call, or null
   */
  public readonly webFlags: number | null

  /**
   * @param uriPath path of the call
   * @param parameters what the call sends, or null
   * @param webFlags web flags for the call, or null
   */
  private constructor(
    uriPath: string,
    parameters: PhotonValue | null,
    webFlags: number | null,
  ) {
    super()

    this.uriPath = uriPath
    this.parameters = parameters
    this.webFlags = webFlags
  }

  /**
   * A call to one path
   * @param uriPath path of the call
   * @param parameters what the call sends, or null
   * @param webFlags web flags for the call, or null
   */
  public static of(
    uriPath: string,
    parameters: PhotonValue | null = null,
    webFlags: number | null = null,
  ): WebRpcRequest {
    return new WebRpcRequest(uriPath, parameters, webFlags)
  }
}
