import { Kind } from '../../../binary/kind/index.ts'
import { PhotonValue } from '../../../binary/value/index.ts'
import { RpcKey } from '../code/index.ts'
import { ByteKeys } from '../keys/index.ts'

/**
 * The content of an RPC event
 * @class
 */
export class Rpc {
  /**
   * View the call is for
   */
  public readonly viewId: number

  /**
   * Server time the call was sent at, or null
   */
  public readonly timestamp: number | null

  /**
   * Name of the method, or null
   */
  public readonly method: string | null

  /**
   * Index of the method in the shared RPC list, or null
   */
  public readonly shortcut: number | null

  /**
   * Arguments of the call, or null
   */
  public readonly parameters: readonly PhotonValue[] | null

  /**
   * Level prefix of the view
   */
  public readonly prefix: number

  /**
   * @param viewId view the call is for
   * @param timestamp server time the call was sent at, or null
   * @param method name of the method, or null
   * @param shortcut index of the method in the shared RPC list, or null
   * @param parameters arguments of the call, or null
   * @param prefix level prefix of the view
   */
  private constructor(
    viewId: number,
    timestamp: number | null,
    method: string | null,
    shortcut: number | null,
    parameters: readonly PhotonValue[] | null,
    prefix: number,
  ) {
    this.viewId = viewId
    this.timestamp = timestamp
    this.method = method
    this.shortcut = shortcut
    this.parameters = parameters
    this.prefix = prefix
  }

  /**
   * A call to a method by name
   * @param viewId view the call is for
   * @param method name of the method
   * @param timestamp server time the call is sent at
   * @param parameters arguments of the call, or null
   * @param prefix level prefix of the view
   */
  public static named(
    viewId: number,
    method: string,
    timestamp: number,
    parameters: readonly PhotonValue[] | null = null,
    prefix = 0,
  ): Rpc {
    return new Rpc(viewId, timestamp, method, null, parameters, prefix)
  }

  /**
   * A call to a method by its index in the shared RPC list
   * @param viewId view the call is for
   * @param shortcut index of the method
   * @param timestamp server time the call is sent at
   * @param parameters arguments of the call, or null
   * @param prefix level prefix of the view
   */
  public static indexed(
    viewId: number,
    shortcut: number,
    timestamp: number,
    parameters: readonly PhotonValue[] | null = null,
    prefix = 0,
  ): Rpc {
    return new Rpc(viewId, timestamp, null, shortcut, parameters, prefix)
  }

  /**
   * The call inside an event's content, or null
   * @param data content of an RPC event, or null
   */
  public static read(data: PhotonValue | null): Rpc | null {
    const table = data?.table() ?? null
    if (table === null) return null

    const viewId = ByteKeys.int(table, RpcKey.VIEW_ID)
    if (viewId === null) return null

    const shortcut = ByteKeys.get(table, RpcKey.SHORTCUT)

    return new Rpc(
      viewId,
      ByteKeys.int(table, RpcKey.TIMESTAMP),
      ByteKeys.get(table, RpcKey.METHOD)?.text() ?? null,
      shortcut?.kind === Kind.BYTE ? (shortcut.data as number) : null,
      ByteKeys.objects(ByteKeys.get(table, RpcKey.ARGUMENTS)),
      ByteKeys.get(table, RpcKey.PREFIX)?.integer() ?? 0,
    )
  }

  /**
   * A cache removal filter for the buffered calls of a view
   * @param viewId view whose calls go, or 0 for any view
   * @param method name or list index of the one method to remove, or null
   */
  public static filter(
    viewId: number,
    method: string | number | null = null,
  ): PhotonValue {
    return PhotonValue.hashtable(
      ByteKeys.table([
        [RpcKey.VIEW_ID, viewId === 0 ? null : PhotonValue.int(viewId)],
        [
          RpcKey.SHORTCUT,
          typeof method === 'number' ? PhotonValue.byte(method) : null,
        ],
        [
          RpcKey.METHOD,
          typeof method === 'string' ? PhotonValue.string(method) : null,
        ],
      ]),
    )
  }

  /**
   * The Hashtable a client raises the call with
   */
  public value(): PhotonValue {
    const filled = this.parameters !== null && this.parameters.length > 0

    return PhotonValue.hashtable(
      ByteKeys.table([
        [RpcKey.VIEW_ID, PhotonValue.int(this.viewId)],
        [
          RpcKey.PREFIX,
          this.prefix > 0 ? PhotonValue.short(this.prefix) : null,
        ],
        [
          RpcKey.TIMESTAMP,
          this.timestamp === null ? null : PhotonValue.int(this.timestamp),
        ],
        [
          RpcKey.METHOD,
          this.method === null ? null : PhotonValue.string(this.method),
        ],
        [
          RpcKey.ARGUMENTS,
          filled ? PhotonValue.objects(this.parameters) : null,
        ],
        [
          RpcKey.SHORTCUT,
          this.shortcut === null ? null : PhotonValue.byte(this.shortcut),
        ],
      ]),
    )
  }
}
