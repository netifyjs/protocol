import { Kind } from '../../../../binary/kind/index.ts'
import { Shape } from '../../../../binary/shape/index.ts'
import { PhotonValue } from '../../../../binary/value/index.ts'
import { ByteKeys } from '../../keys/index.ts'

/**
 * One view's entry in a view update event
 * @class
 */
export class ViewUpdate {
  /**
   * View the values belong to
   */
  public readonly viewId: number

  /**
   * Whether unchanged values were replaced with null
   */
  public readonly compressed: boolean

  /**
   * Indices of values that really are null, or null
   */
  public readonly nulls: readonly number[] | null

  /**
   * What the view's components wrote, in order
   */
  public readonly values: readonly PhotonValue[]

  /**
   * @param viewId view the values belong to
   * @param compressed whether unchanged values were replaced with null
   * @param nulls indices of values that really are null, or null
   * @param values what the view's components wrote, in order
   */
  private constructor(
    viewId: number,
    compressed: boolean,
    nulls: readonly number[] | null,
    values: readonly PhotonValue[],
  ) {
    this.viewId = viewId
    this.compressed = compressed
    this.nulls = nulls
    this.values = values
  }

  /**
   * An entry for one view
   * @param viewId view the values belong to
   * @param values what the view's components wrote, in order
   * @param compressed whether unchanged values were replaced with null
   * @param nulls indices of values that really are null, or null
   */
  public static of(
    viewId: number,
    values: readonly PhotonValue[],
    compressed = false,
    nulls: readonly number[] | null = null,
  ): ViewUpdate {
    return new ViewUpdate(viewId, compressed, nulls, values)
  }

  /**
   * The entry inside one slot of a view update event, or null
   * @param slot what the slot held
   */
  public static read(slot: PhotonValue): ViewUpdate | null {
    const items = ByteKeys.objects(slot)
    const viewId = items?.[0]
    const compressed = items?.[1]
    if (items === null || viewId?.kind !== Kind.INT) return null

    return new ViewUpdate(
      viewId.data as number,
      compressed?.flag() ?? false,
      ByteKeys.ints(items[2] ?? null),
      items.slice(3),
    )
  }

  /**
   * The object array a client puts in a slot
   */
  public value(): PhotonValue {
    return PhotonValue.objects([
      PhotonValue.int(this.viewId),
      PhotonValue.bool(this.compressed),
      this.nulls === null
        ? PhotonValue.null()
        : PhotonValue.array(Shape.int(), this.nulls),
      ...this.values,
    ])
  }
}
