/* eslint-disable @typescript-eslint/no-extraneous-class */
import { PhotonHashtable } from '../../../binary/hashtable/index.ts'
import { PhotonValue } from '../../../binary/value/index.ts'

/**
 * Gives the well-known properties of a JSON client their byte keys
 * @class
 */
export class JsonKeys {
  /**
   * Room property codes a JSON client sends as text
   */
  public static readonly ROOM: readonly number[] = [
    255, 254, 253, 250, 248, 247, 246, 245,
  ]

  /**
   * Player property codes a JSON client sends as text
   */
  public static readonly ACTOR: readonly number[] = [255]

  /**
   * A copy of a table with some text keys turned into byte keys
   * @param table properties as a JSON client sent them
   * @param codes property codes to look for
   */
  public static promote(
    table: PhotonHashtable,
    codes: readonly number[],
  ): PhotonHashtable {
    const names = new Set<string>(codes.map<string>(String))
    const promoted = PhotonHashtable.of()

    for (const [key, value] of table.entries()) {
      const name = key.text()
      promoted.set(
        name !== null && names.has(name) ? PhotonValue.byte(Number(name)) : key,
        value,
      )
    }

    return promoted
  }
}
