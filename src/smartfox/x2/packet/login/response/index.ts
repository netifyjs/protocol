import type { SfsObject } from '../../../data/object/index.ts'
import { Privilege, type PrivilegeId } from '../../../entity/privilege/index.ts'
import type { Room } from '../../../entity/room/index.ts'
import type { SfsError } from '../../../packet/error/index.ts'

/**
 * The server's answer to a login
 * @class
 */
export class LoginResponse {
  /**
   * Id the user got
   */
  public readonly id: number

  /**
   * Name the server accepted
   */
  public readonly name: string

  /**
   * What the user may do
   */
  public readonly privilege: PrivilegeId

  /**
   * Zone they're now in
   */
  public readonly zone: string

  /**
   * Rooms they can see from the start
   */
  public readonly rooms: readonly Room[]

  /**
   * Seconds a dropped session is held, 0 for none
   */
  public readonly reconnectionSeconds: number

  /**
   * Extra data from the login handler, or null
   */
  public readonly params: SfsObject | null

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param id id the user got
   * @param name name the server accepted
   * @param privilege what the user may do
   * @param zone zone they're now in
   * @param rooms rooms they can see from the start
   * @param reconnectionSeconds seconds a dropped session is held, 0 for none
   * @param params extra data from the login handler, or null
   * @param error why it failed, or null
   */
  private constructor(
    id: number,
    name: string,
    privilege: PrivilegeId,
    zone: string,
    rooms: readonly Room[],
    reconnectionSeconds: number,
    params: SfsObject | null,
    error: SfsError | null,
  ) {
    this.id = id
    this.name = name
    this.privilege = privilege
    this.zone = zone
    this.rooms = rooms
    this.reconnectionSeconds = reconnectionSeconds
    this.params = params
    this.error = error
  }

  /**
   * A login that went through
   * @param id id the user got
   * @param name name the server accepted
   * @param privilege what the user may do
   * @param zone zone they're now in
   * @param rooms rooms they can see from the start
   * @param reconnectionSeconds seconds a dropped session is held, 0 for none
   * @param params extra data from the login handler, or null
   */
  public static success(
    id: number,
    name: string,
    privilege: PrivilegeId,
    zone: string,
    rooms: readonly Room[],
    reconnectionSeconds = 0,
    params: SfsObject | null = null,
  ): LoginResponse {
    return new LoginResponse(
      id,
      name,
      privilege,
      zone,
      rooms,
      reconnectionSeconds,
      params,
      null,
    )
  }

  /**
   * A login the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): LoginResponse {
    return new LoginResponse(-1, '', Privilege.GUEST, '', [], 0, null, error)
  }

  /**
   * Key in the extra data that names the cluster node
   */
  public static readonly nodeKey: string = '_sid'

  /**
   * Cluster node the user landed on, or null
   */
  public get nodeId(): string | null {
    return this.params?.getUtfString(LoginResponse.nodeKey) ?? null
  }
}
