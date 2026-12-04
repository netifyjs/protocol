import type { SfsObject } from '../../data/object/index.ts'
import type { PrivilegeId } from '../../entity/privilege/index.ts'
import { SfsError } from '../../packet/error/index.ts'

/**
 * What the game decided about a login
 * @class
 */
export class LoginVerdict {
  /**
   * Name the user plays under, null to keep what they asked for
   */
  public readonly name: string | null

  /**
   * What they're allowed to do, null for the zone's usual
   */
  public readonly privilege: PrivilegeId | null

  /**
   * Extra data sent back with the login, or null
   */
  public readonly data: SfsObject | null

  /**
   * Why the login was turned down, or null
   */
  public readonly error: SfsError | null

  /**
   * @param name name the user plays under, or null
   * @param privilege what they're allowed to do, or null
   * @param data extra data sent back with the login, or null
   * @param error why the login was turned down, or null
   */
  private constructor(
    name: string | null,
    privilege: PrivilegeId | null,
    data: SfsObject | null,
    error: SfsError | null,
  ) {
    this.name = name
    this.privilege = privilege
    this.data = data
    this.error = error
  }

  /**
   * Lets the user in
   * @param name name the user plays under, null to keep what they asked for
   * @param privilege what they're allowed to do, null for the zone's usual
   * @param data extra data sent back with the login, or null
   */
  public static accept(
    name: string | null = null,
    privilege: PrivilegeId | null = null,
    data: SfsObject | null = null,
  ): LoginVerdict {
    return new LoginVerdict(name, privilege, data, null)
  }

  /**
   * Turns the user away with one of the client's error codes
   * @param code index into the client's table of error messages
   * @param params values the client puts into the message
   */
  public static refuse(
    code: number,
    params: readonly string[] = [],
  ): LoginVerdict {
    return new LoginVerdict(null, null, null, SfsError.of(code, params))
  }

  /**
   * Turns the user away with a text of the game's own
   * @param reason what the client shows
   */
  public static reject(reason: string): LoginVerdict {
    return new LoginVerdict(null, null, null, SfsError.of(28, [reason]))
  }
}
