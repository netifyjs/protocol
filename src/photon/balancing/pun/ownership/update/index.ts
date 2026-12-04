import { Shape } from '../../../../binary/shape/index.ts'
import { PhotonValue } from '../../../../binary/value/index.ts'
import { ByteKeys } from '../../keys/index.ts'

/**
 * A view with the actor that owns it
 */
export type ViewOwner = readonly [viewId: number, owner: number]

/**
 * The content of an ownership update event
 * @class
 */
export class OwnershipUpdate {
  /**
   * Views whose owner differs from their creator
   */
  public readonly owners: readonly ViewOwner[]

  /**
   * @param owners views whose owner differs from their creator
   */
  private constructor(owners: readonly ViewOwner[]) {
    this.owners = owners
  }

  /**
   * An update for some views
   * @param owners views with the actors that own them
   */
  public static of(owners: readonly ViewOwner[]): OwnershipUpdate {
    return new OwnershipUpdate(owners)
  }

  /**
   * The update inside an event's content, or null
   * @param data content of an ownership update event, or null
   */
  public static read(data: PhotonValue | null): OwnershipUpdate | null {
    const numbers = ByteKeys.ints(data)
    if (numbers === null) return null

    const owners: ViewOwner[] = []
    for (let index = 0; index + 1 < numbers.length; index += 2) {
      owners.push([numbers[index] ?? 0, numbers[index + 1] ?? 0])
    }

    return new OwnershipUpdate(owners)
  }

  /**
   * The int array of pairs a client raises the event with
   */
  public value(): PhotonValue {
    return PhotonValue.array(Shape.int(), this.owners.flat())
  }
}
