import { GameProperty } from '../../balancing/code/game/index.ts'
import {
  ErrorMessage,
  ErrorMessages,
} from '../../balancing/code/message/index.ts'
import { DotNetType } from '../../balancing/dotnet/index.ts'
import { ByteKeys } from '../../balancing/pun/keys/index.ts'
import { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { Kind, type KindId } from '../../binary/kind/index.ts'
import { Shape } from '../../binary/shape/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'

/**
 * Turns a sent value into the stored one, or null for a wrong type
 */
type Conversion = (value: PhotonValue) => PhotonValue | null

/**
 * How one well-known room property is checked
 * @class
 */
class PropertyRule {
  /**
   * Name the error message uses
   */
  public readonly name: string

  /**
   * Type the error message asks for
   */
  public readonly expected: string

  /**
   * Gives the value as the room stores it
   */
  public readonly convert: Conversion

  /**
   * @param name name the error message uses
   * @param expected type the error message asks for
   * @param convert gives the value as the room stores it
   */
  public constructor(name: string, expected: string, convert: Conversion) {
    this.name = name
    this.expected = expected
    this.convert = convert
  }
}

/**
 * Room properties with the well-known keys checked and tidied
 * @class
 */
export class WellKnownProperties {
  /**
   * Element kinds an object array can't have
   */
  private static readonly VALUES: readonly KindId[] = [
    Kind.BOOL,
    Kind.BYTE,
    Kind.SHORT,
    Kind.INT,
    Kind.LONG,
    Kind.FLOAT,
    Kind.DOUBLE,
  ]

  /**
   * Checks by property code
   */
  private static readonly RULES: ReadonlyMap<number, PropertyRule> = new Map<
    number,
    PropertyRule
  >([
    [
      GameProperty.MAX_PLAYERS,
      new PropertyRule(
        'MaxPlayers',
        'System.Byte',
        (value: PhotonValue): PhotonValue | null =>
          WellKnownProperties.count(value),
      ),
    ],
    [
      GameProperty.IS_OPEN,
      new PropertyRule(
        'IsOpen',
        'System.Boolean',
        (value: PhotonValue): PhotonValue | null =>
          WellKnownProperties.flag(value),
      ),
    ],
    [
      GameProperty.IS_VISIBLE,
      new PropertyRule(
        'IsVisible',
        'System.Boolean',
        (value: PhotonValue): PhotonValue | null =>
          WellKnownProperties.flag(value),
      ),
    ],
    [
      GameProperty.MASTER_CLIENT_ID,
      new PropertyRule(
        'MasterClientId',
        'System.Int32',
        (value: PhotonValue): PhotonValue | null =>
          WellKnownProperties.actor(value),
      ),
    ],
    [
      GameProperty.PLAYER_TTL,
      new PropertyRule(
        'PlayerTTL',
        'System.Int32',
        (value: PhotonValue): PhotonValue | null =>
          WellKnownProperties.time(value),
      ),
    ],
    [
      GameProperty.EMPTY_ROOM_TTL,
      new PropertyRule(
        'EmptyRoomTTL',
        'System.Int32',
        (value: PhotonValue): PhotonValue | null =>
          WellKnownProperties.time(value),
      ),
    ],
    [
      GameProperty.EXPECTED_USERS,
      new PropertyRule(
        'ExpectedUsers',
        'System.String[]',
        (value: PhotonValue): PhotonValue | null =>
          WellKnownProperties.names(value),
      ),
    ],
    [
      GameProperty.PROPS_LISTED_IN_LOBBY,
      new PropertyRule(
        'LobbyProperties',
        'System.Object[]',
        (value: PhotonValue): PhotonValue | null =>
          WellKnownProperties.keys(value),
      ),
    ],
  ])

  /**
   * The properties with byte keys and stored types
   */
  public readonly properties: PhotonHashtable

  /**
   * What's wrong with them, or null
   */
  public readonly fault: string | null

  /**
   * @param properties the properties with byte keys and stored types
   * @param fault what's wrong with them, or null
   */
  private constructor(properties: PhotonHashtable, fault: string | null) {
    this.properties = properties
    this.fault = fault
  }

  /**
   * Checks the well-known keys of a room property table
   * @param table properties as the client sent them, or null
   */
  public static read(table: PhotonHashtable | null): WellKnownProperties {
    const properties = PhotonHashtable.of()

    for (const [key, value] of table?.entries() ?? []) {
      const rule = WellKnownProperties.rule(key)
      if (rule === null) {
        properties.set(key, value)
        continue
      }

      const stored = rule.convert(value)
      if (stored === null) {
        return new WellKnownProperties(
          properties,
          ErrorMessages.format(
            ErrorMessage.INVALID_PROPERTY_TYPE,
            rule.name,
            rule.expected,
            DotNetType.of(value),
          ),
        )
      }

      properties.set(PhotonValue.byte(key.data as number), stored)
    }

    return new WellKnownProperties(properties, null)
  }

  /**
   * The keys a lobby list shows, without nulls and repeats
   * @param value what property 250 holds, or null
   */
  public static filter(value: PhotonValue | null): readonly PhotonValue[] {
    const seen = new Set<string>()
    const keys: PhotonValue[] = []

    for (const item of ByteKeys.objects(value) ?? []) {
      const identity = item.identity
      if (item.kind === Kind.NULL || identity === null) continue
      if (seen.has(identity)) continue

      seen.add(identity)
      keys.push(item)
    }

    return keys
  }

  /**
   * User ids a string list holds, or null
   * @param value what property 247 holds, or null
   */
  public static users(value: PhotonValue | null): readonly string[] | null {
    const items = ByteKeys.objects(value)
    if (items === null) return null

    return items.map<string>((item: PhotonValue): string => item.text() ?? '')
  }

  /**
   * Whether a property is in a table
   * @param code which property
   */
  public has(code: number): boolean {
    return this.properties.has(PhotonValue.byte(code))
  }

  /**
   * A whole number property, or null
   * @param code which property
   */
  public number(code: number): number | null {
    return ByteKeys.get(this.properties, code)?.integer() ?? null
  }

  /**
   * The value of a property, or null
   * @param code which property
   */
  public value(code: number): PhotonValue | null {
    return ByteKeys.get(this.properties, code)
  }

  /**
   * The check for a key, or null
   * @param key a byte or int key
   */
  private static rule(key: PhotonValue): PropertyRule | null {
    if (key.kind !== Kind.BYTE && key.kind !== Kind.INT) return null

    return WellKnownProperties.RULES.get(key.data as number) ?? null
  }

  /**
   * A byte, int or double cut down to a whole number, or null
   * @param value what the client sent
   */
  private static number(value: PhotonValue): number | null {
    if (value.kind === Kind.BYTE || value.kind === Kind.INT) {
      return value.data as number
    }

    if (value.kind !== Kind.DOUBLE) return null

    const whole = Math.trunc(value.data as number)
    return Number.isFinite(whole) ? whole | 0 : 0
  }

  /**
   * A player limit as a byte, or null
   * @param value what the client sent
   */
  private static count(value: PhotonValue): PhotonValue | null {
    const count = WellKnownProperties.number(value)
    return count === null ? null : PhotonValue.byte(count & 0xff)
  }

  /**
   * An actor number or null as it is, or null for a wrong type
   * @param value what the client sent
   */
  private static actor(value: PhotonValue): PhotonValue | null {
    return value.kind === Kind.INT || value.kind === Kind.NULL ? value : null
  }

  /**
   * A boolean as it is, or null
   * @param value what the client sent
   */
  private static flag(value: PhotonValue): PhotonValue | null {
    return value.kind === Kind.BOOL ? value : null
  }

  /**
   * A byte, int or double as an int, or null
   * @param value what the client sent
   */
  private static time(value: PhotonValue): PhotonValue | null {
    const time = WellKnownProperties.number(value)
    return time === null ? null : PhotonValue.int(time)
  }

  /**
   * A list of strings as a string array, or null
   * @param value what the client sent
   */
  private static names(value: PhotonValue): PhotonValue | null {
    if (value.kind === Kind.NULL) return value

    const element = value.shape.element
    if (element === null) return null
    if (element.kind === Kind.STRING) return value

    const items = ByteKeys.objects(value) ?? []
    if (element.kind !== Kind.ANY && items.length > 0) return null
    if (items.some((item: PhotonValue): boolean => item.text() === null)) {
      return null
    }

    return PhotonValue.array(
      Shape.string(),
      items.map<string>((item: PhotonValue): string => item.text() ?? ''),
    )
  }

  /**
   * An array of objects or null as it is, or null for a wrong type
   * @param value what the client sent
   */
  private static keys(value: PhotonValue): PhotonValue | null {
    if (value.kind === Kind.NULL) return value

    const element = value.shape.element
    const listed =
      value.kind === Kind.ARRAY &&
      element !== null &&
      !WellKnownProperties.VALUES.includes(element.kind)

    return listed ? value : null
  }
}
