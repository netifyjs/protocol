import { GameProperty } from '../../balancing/code/game/index.ts'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import { DotNetType } from '../../balancing/dotnet/index.ts'
import { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { Kind } from '../../binary/kind/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import { MasterFault } from '../fault/index.ts'

/**
 * The room properties a Master reads out of a property table
 * @class
 */
export class WellKnownProperties {
  /**
   * The table with well-known keys as bytes and numbers in their own type
   */
  public readonly table: PhotonHashtable

  /**
   * Most players allowed, or null
   */
  public readonly maxPlayers: number | null

  /**
   * Whether players may join, or null
   */
  public readonly isOpen: boolean | null

  /**
   * Whether lobbies list the room, or null
   */
  public readonly isVisible: boolean | null

  /**
   * User ids with a seat reserved, or null
   */
  public readonly expectedUsers: readonly string[] | null

  /**
   * @param table what the client sent
   * @param complete whether every well-known key is checked
   */
  private constructor(table: PhotonHashtable, complete: boolean) {
    this.table = PhotonHashtable.of()
    for (const [key, value] of table.entries()) {
      this.table.set(key, value)
    }

    this.maxPlayers = this.byte()
    this.isOpen = this.flag(GameProperty.IS_OPEN, 'IsOpen')
    this.isVisible = this.flag(GameProperty.IS_VISIBLE, 'IsVisible')
    this.expectedUsers = null
    if (!complete) return

    this.masterClient()
    this.duration(GameProperty.PLAYER_TTL, 'PlayerTTL')
    this.duration(GameProperty.EMPTY_ROOM_TTL, 'EmptyRoomTTL')
    this.expectedUsers = this.users()
    this.listed()
  }

  /**
   * Checks the three properties a Master keeps
   * @param table what the client sent
   */
  public static state(table: PhotonHashtable): WellKnownProperties {
    return new WellKnownProperties(table, false)
  }

  /**
   * Checks every well-known property of a create or join request
   * @param table what the client sent
   */
  public static request(table: PhotonHashtable): WellKnownProperties {
    return new WellKnownProperties(table, true)
  }

  /**
   * The refusal for a property of the wrong type
   * @param name what the server calls the property
   * @param expected type name the server wants
   * @param value what the client sent
   */
  private static fault(
    name: string,
    expected: string,
    value: PhotonValue,
  ): MasterFault {
    return MasterFault.invalid(
      ErrorMessage.INVALID_PROPERTY_TYPE,
      name,
      expected,
      DotNetType.of(value),
    )
  }

  /**
   * A well-known value, moved under its byte key, or null
   * @param code which property
   */
  private take(code: number): PhotonValue | null {
    const key = PhotonValue.byte(code)
    const value = this.table.get(key)
    if (value !== null) return value

    const wide = PhotonValue.int(code)
    const moved = this.table.get(wide)
    if (moved === null) return null

    this.table.delete(wide)
    this.table.set(key, moved)
    return moved
  }

  /**
   * Max players as a byte, or null
   */
  private byte(): number | null {
    const value = this.take(GameProperty.MAX_PLAYERS)
    if (value === null) return null
    if (value.kind === Kind.BYTE) return value.data as number

    if (value.kind !== Kind.INT && value.kind !== Kind.DOUBLE) {
      throw WellKnownProperties.fault('MaxPlayers', 'System.Byte', value)
    }

    const narrowed = Math.trunc(value.data as number) & 0xff
    this.table.set(
      PhotonValue.byte(GameProperty.MAX_PLAYERS),
      PhotonValue.byte(narrowed),
    )

    return narrowed
  }

  /**
   * A boolean property, or null
   * @param code which property
   * @param name what the server calls it
   */
  private flag(code: number, name: string): boolean | null {
    const value = this.take(code)
    if (value === null) return null

    const flag = value.flag()
    if (flag === null) {
      throw WellKnownProperties.fault(name, 'System.Boolean', value)
    }

    return flag
  }

  /**
   * Checks the master client id
   */
  private masterClient(): void {
    const value = this.take(GameProperty.MASTER_CLIENT_ID)
    if (value === null || value.kind === Kind.NULL) return

    if (value.kind !== Kind.INT) {
      throw WellKnownProperties.fault('MasterClientId', 'System.Int32', value)
    }
  }

  /**
   * Checks a time to live and stores it as an int
   * @param code which property
   * @param name what the server calls it
   */
  private duration(code: number, name: string): void {
    const value = this.take(code)
    if (value === null || value.kind === Kind.INT) return

    if (value.kind !== Kind.BYTE && value.kind !== Kind.DOUBLE) {
      throw WellKnownProperties.fault(name, 'System.Int32', value)
    }

    this.table.set(
      PhotonValue.byte(code),
      PhotonValue.int(Math.trunc(value.data as number) | 0),
    )
  }

  /**
   * The expected users property, or null
   */
  private users(): readonly string[] | null {
    const value = this.take(GameProperty.EXPECTED_USERS)
    if (value === null || value.kind === Kind.NULL) return null

    if (
      value.kind !== Kind.ARRAY ||
      value.shape.element?.kind !== Kind.STRING
    ) {
      throw WellKnownProperties.fault('ExpectedUsers', 'System.String[]', value)
    }

    return value.data as readonly string[]
  }

  /**
   * Checks the keys listed in lobbies
   */
  private listed(): void {
    const value = this.take(GameProperty.PROPS_LISTED_IN_LOBBY)
    if (value === null || value.kind === Kind.NULL) return

    const element = value.shape.element?.kind
    if (
      value.kind !== Kind.ARRAY ||
      (element !== Kind.ANY && element !== Kind.STRING)
    ) {
      throw WellKnownProperties.fault(
        'LobbyProperties',
        'System.Object[]',
        value,
      )
    }
  }
}
