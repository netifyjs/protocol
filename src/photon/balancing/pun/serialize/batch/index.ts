import { PhotonHashtable } from '../../../../binary/hashtable/index.ts'
import { Kind } from '../../../../binary/kind/index.ts'
import { PhotonValue } from '../../../../binary/value/index.ts'
import { PunLimit } from '../../code/index.ts'
import { ByteKeys } from '../../keys/index.ts'
import { ViewUpdate } from '../view/index.ts'

/**
 * The content of a view update event
 * @class
 */
export class ViewBatch {
  /**
   * Server time the updates were sent at
   */
  public readonly timestamp: number

  /**
   * Level prefix of the sender
   */
  public readonly prefix: number

  /**
   * One entry per view
   */
  public readonly views: readonly ViewUpdate[]

  /**
   * @param timestamp server time the updates were sent at
   * @param prefix level prefix of the sender
   * @param views one entry per view
   */
  private constructor(
    timestamp: number,
    prefix: number,
    views: readonly ViewUpdate[],
  ) {
    this.timestamp = timestamp
    this.prefix = prefix
    this.views = views
  }

  /**
   * Updates for some views
   * @param timestamp server time the updates are sent at
   * @param views one entry per view
   * @param prefix level prefix of the sender
   */
  public static of(
    timestamp: number,
    views: readonly ViewUpdate[],
    prefix = 0,
  ): ViewBatch {
    return new ViewBatch(timestamp, prefix, views)
  }

  /**
   * The updates inside an event's content from either PUN, or null
   * @param data content of a view update event, or null
   */
  public static read(data: PhotonValue | null): ViewBatch | null {
    const table = data?.table() ?? null
    if (table !== null) return ViewBatch.classic(table)

    const items = ByteKeys.objects(data)
    const timestamp = items?.[0]
    if (items === null || timestamp?.kind !== Kind.INT) return null

    return new ViewBatch(
      timestamp.data as number,
      items[1]?.integer() ?? 0,
      ViewBatch.entries(items.slice(2)),
    )
  }

  /**
   * The updates inside the Hashtable PUN Classic sends, or null
   * @param table content of a view update event
   */
  private static classic(table: PhotonHashtable): ViewBatch | null {
    const timestamp = ByteKeys.int(table, 0)
    if (timestamp === null) return null

    const slots: PhotonValue[] = []
    for (let key: number = PunLimit.CLASSIC_FIRST_ENTRY; key <= 255; key++) {
      const slot = ByteKeys.get(table, key)
      if (slot === null) break
      slots.push(slot)
    }

    return new ViewBatch(
      timestamp,
      ByteKeys.get(table, 1)?.integer() ?? 0,
      ViewBatch.entries(slots),
    )
  }

  /**
   * The entries at the front of some slots
   * @param slots what follows the header
   */
  private static entries(slots: readonly PhotonValue[]): ViewUpdate[] {
    const views: ViewUpdate[] = []
    for (const slot of slots) {
      const view = ViewUpdate.read(slot)
      if (view === null) break
      views.push(view)
    }

    return views
  }

  /**
   * The object array a PUN 2 client raises the event with
   */
  public value(): PhotonValue {
    return PhotonValue.objects([
      PhotonValue.int(this.timestamp),
      this.prefix === 0 ? PhotonValue.null() : PhotonValue.byte(this.prefix),
      ...this.views.map<PhotonValue>((view: ViewUpdate): PhotonValue =>
        view.value(),
      ),
    ])
  }

  /**
   * The Hashtable a PUN Classic client raises the event with
   */
  public classic(): PhotonValue {
    const table = PhotonHashtable.of()
      .set(PhotonValue.byte(0), PhotonValue.int(this.timestamp))
      .set(PhotonValue.byte(1), PhotonValue.short(this.prefix))

    this.views.forEach((view: ViewUpdate, index: number): void => {
      table.set(
        PhotonValue.byte(PunLimit.CLASSIC_FIRST_ENTRY + index),
        view.value(),
      )
    })

    return PhotonValue.hashtable(table)
  }
}
