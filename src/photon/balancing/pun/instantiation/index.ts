import { Kind } from '../../../binary/kind/index.ts'
import { Shape } from '../../../binary/shape/index.ts'
import { PhotonValue } from '../../../binary/value/index.ts'
import { InstantiationKey } from '../code/index.ts'
import { ByteKeys } from '../keys/index.ts'

/**
 * The content of an instantiation event
 * @class
 */
export class Instantiation {
  /**
   * Name of the prefab
   */
  public readonly prefab: string

  /**
   * Id of the first view, which names the object
   */
  public readonly instantiationId: number

  /**
   * Server time the object was made at
   */
  public readonly timestamp: number

  /**
   * Ids of every view on the prefab
   */
  public readonly viewIds: readonly number[]

  /**
   * Where the object starts, or null
   */
  public readonly position: PhotonValue | null

  /**
   * How the object is turned, or null
   */
  public readonly rotation: PhotonValue | null

  /**
   * Interest group of the object
   */
  public readonly group: number

  /**
   * Data the game attached, or null
   */
  public readonly data: readonly PhotonValue[] | null

  /**
   * Level prefix of the object
   */
  public readonly prefix: number

  /**
   * @param prefab name of the prefab
   * @param instantiationId id of the first view
   * @param timestamp server time the object was made at
   * @param viewIds ids of every view on the prefab
   * @param position where the object starts, or null
   * @param rotation how the object is turned, or null
   * @param group interest group of the object
   * @param data data the game attached, or null
   * @param prefix level prefix of the object
   */
  private constructor(
    prefab: string,
    instantiationId: number,
    timestamp: number,
    viewIds: readonly number[],
    position: PhotonValue | null,
    rotation: PhotonValue | null,
    group: number,
    data: readonly PhotonValue[] | null,
    prefix: number,
  ) {
    this.prefab = prefab
    this.instantiationId = instantiationId
    this.timestamp = timestamp
    this.viewIds = viewIds
    this.position = position
    this.rotation = rotation
    this.group = group
    this.data = data
    this.prefix = prefix
  }

  /**
   * A new networked object
   * @param prefab name of the prefab
   * @param instantiationId id of the first view
   * @param timestamp server time the object is made at
   * @param viewIds ids of every view on the prefab, or null for one view
   * @param position where the object starts, or null
   * @param rotation how the object is turned, or null
   * @param group interest group of the object
   * @param data data the game attached, or null
   * @param prefix level prefix of the object
   */
  public static of(
    prefab: string,
    instantiationId: number,
    timestamp: number,
    viewIds: readonly number[] | null = null,
    position: PhotonValue | null = null,
    rotation: PhotonValue | null = null,
    group = 0,
    data: readonly PhotonValue[] | null = null,
    prefix = 0,
  ): Instantiation {
    return new Instantiation(
      prefab,
      instantiationId,
      timestamp,
      viewIds ?? [instantiationId],
      position,
      rotation,
      group,
      data,
      prefix,
    )
  }

  /**
   * The object inside an event's content, or null
   * @param data content of an instantiation event, or null
   */
  public static read(data: PhotonValue | null): Instantiation | null {
    const table = data?.table() ?? null
    if (table === null) return null

    const prefab = ByteKeys.get(table, InstantiationKey.PREFAB)?.text() ?? null
    const id = ByteKeys.int(table, InstantiationKey.INSTANTIATION_ID)
    const timestamp = ByteKeys.int(table, InstantiationKey.TIMESTAMP)
    if (prefab === null || id === null || timestamp === null) return null

    const group = ByteKeys.get(table, InstantiationKey.GROUP)

    return new Instantiation(
      prefab,
      id,
      timestamp,
      ByteKeys.ints(ByteKeys.get(table, InstantiationKey.VIEW_IDS)) ?? [id],
      ByteKeys.get(table, InstantiationKey.POSITION),
      ByteKeys.get(table, InstantiationKey.ROTATION),
      group?.kind === Kind.BYTE ? (group.data as number) : 0,
      ByteKeys.objects(ByteKeys.get(table, InstantiationKey.DATA)),
      ByteKeys.get(table, InstantiationKey.PREFIX)?.integer() ?? 0,
    )
  }

  /**
   * A cache removal filter for one object's instantiation
   * @param instantiationId id of the first view
   */
  public static filter(instantiationId: number): PhotonValue {
    return PhotonValue.hashtable(
      ByteKeys.table([
        [InstantiationKey.INSTANTIATION_ID, PhotonValue.int(instantiationId)],
      ]),
    )
  }

  /**
   * The Hashtable a PUN 2 client raises the event with
   */
  public value(): PhotonValue {
    return this.table(this.prefix > 0 ? PhotonValue.byte(this.prefix) : null)
  }

  /**
   * The Hashtable a PUN Classic client raises the event with
   */
  public classic(): PhotonValue {
    return this.table(this.prefix > 0 ? PhotonValue.short(this.prefix) : null)
  }

  /**
   * The Hashtable with a level prefix of either width
   * @param prefix typed level prefix, or null
   */
  private table(prefix: PhotonValue | null): PhotonValue {
    const several = this.viewIds.length > 1

    return PhotonValue.hashtable(
      ByteKeys.table([
        [InstantiationKey.PREFAB, PhotonValue.string(this.prefab)],
        [InstantiationKey.POSITION, this.position],
        [InstantiationKey.ROTATION, this.rotation],
        [
          InstantiationKey.GROUP,
          this.group === 0 ? null : PhotonValue.byte(this.group),
        ],
        [
          InstantiationKey.VIEW_IDS,
          several ? PhotonValue.array(Shape.int(), this.viewIds) : null,
        ],
        [
          InstantiationKey.DATA,
          this.data === null ? null : PhotonValue.objects(this.data),
        ],
        [InstantiationKey.TIMESTAMP, PhotonValue.int(this.timestamp)],
        [
          InstantiationKey.INSTANTIATION_ID,
          PhotonValue.int(this.instantiationId),
        ],
        [InstantiationKey.PREFIX, prefix],
      ]),
    )
  }
}
