/* eslint-disable @typescript-eslint/no-extraneous-class */
import type { PhotonDictionary } from '../../../binary/dictionary/index.ts'
import { EventData } from '../../../binary/event/index.ts'
import { PhotonHashtable } from '../../../binary/hashtable/index.ts'
import { Kind } from '../../../binary/kind/index.ts'
import { ParameterTable } from '../../../binary/parameters/index.ts'
import { OperationRequest } from '../../../binary/request/index.ts'
import { OperationResponse } from '../../../binary/response/index.ts'
import { Shape } from '../../../binary/shape/index.ts'
import { type PhotonData, PhotonValue } from '../../../binary/value/index.ts'

/**
 * Maps JSON values to typed Photon values and back
 * @class
 */
export class JsonValues {
  /**
   * Largest signed 32 bit integer
   */
  private static readonly INT_MAX: number = 2_147_483_647

  /**
   * Largest magnitude a signed 64 bit integer holds exactly as a double
   */
  private static readonly LONG_MAX: number = 2 ** 63

  /**
   * The typed value a JSON value stands for
   * @param json anything JSON can hold
   */
  public static read(json: unknown): PhotonValue {
    if (json === null || json === undefined) return PhotonValue.null()
    if (typeof json === 'boolean') return PhotonValue.bool(json)
    if (typeof json === 'number') return JsonValues.number(json)
    if (typeof json === 'string') return PhotonValue.string(json)
    if (Array.isArray(json)) return JsonValues.list(json as unknown[])
    if (typeof json === 'object') return JsonValues.table(json)

    throw new TypeError('Value is not JSON')
  }

  /**
   * The JSON value a typed value goes out as, bytes as Base64
   * @param value what to send
   */
  public static write(value: PhotonValue): unknown {
    return JsonValues.plain(value.shape, value.data, false)
  }

  /**
   * The JSON value a client reads, bytes as a list of numbers
   * @param value what to send
   */
  public static wire(value: PhotonValue): unknown {
    return JsonValues.plain(value.shape, value.data, true)
  }

  /**
   * The parameter table behind a flat list of codes and values
   * @param vals codes and values in turn, or nothing
   */
  public static parameters(vals: unknown): ParameterTable {
    if (vals === undefined || vals === null) return ParameterTable.of()
    if (!Array.isArray(vals) || vals.length % 2 !== 0) {
      throw new TypeError('Values are invalid')
    }

    const list = vals as unknown[]
    const table = ParameterTable.of()
    for (let index = 0; index < list.length; index += 2) {
      table.set(JsonValues.code(list[index]), JsonValues.read(list[index + 1]))
    }

    return table
  }

  /**
   * A parameter table as a flat list of codes and values
   * @param table what to send
   */
  public static vals(table: ParameterTable): unknown[] {
    const vals: unknown[] = []
    for (const [code, value] of table.entries()) {
      vals.push(code, JsonValues.wire(value))
    }

    return vals
  }

  /**
   * A whole number from 0 to 255 out of a number or its text
   * @param json what stood where a code belongs
   */
  public static code(json: unknown): number {
    const code =
      typeof json === 'string' && /^\d{1,3}$/.test(json) ? Number(json) : json
    if (
      typeof code !== 'number' ||
      !Number.isInteger(code) ||
      code < 0 ||
      code > 255
    ) {
      throw new TypeError('Code is invalid')
    }

    return code
  }

  /**
   * An int, a long or a double, whichever fits first
   * @param json a JSON number
   */
  private static number(json: number): PhotonValue {
    if (!Number.isInteger(json)) return PhotonValue.double(json)
    if (Math.abs(json) <= JsonValues.INT_MAX) return PhotonValue.int(json)
    if (Math.abs(json) < JsonValues.LONG_MAX) return PhotonValue.long(json)

    return PhotonValue.double(json)
  }

  /**
   * A typed array for items of one type, an object array otherwise
   * @param json a JSON array
   */
  private static list(json: readonly unknown[]): PhotonValue {
    const values = json.map<PhotonValue>((item: unknown): PhotonValue =>
      JsonValues.read(item),
    )
    const element = JsonValues.element(values)
    if (element === null) return PhotonValue.objects(values)

    return PhotonValue.array(
      element,
      values.map<PhotonData>((value: PhotonValue): PhotonData =>
        JsonValues.cast(value, element),
      ),
    )
  }

  /**
   * The one type every item fits, or null
   * @param values the items of an array
   */
  private static element(values: readonly PhotonValue[]): Shape | null {
    const [first, ...rest] = values
    if (first === undefined || first.kind === Kind.NULL) return null
    if (first.kind === Kind.ARRAY && first.shape.element?.kind === Kind.ANY) {
      return null
    }

    let element: Shape | null = first.shape
    for (const value of rest) {
      element =
        element === null ? null : JsonValues.common(element, value.shape)
    }

    return element
  }

  /**
   * The type two items share, widening numbers, or null
   * @param left type so far
   * @param right type of the next item
   */
  private static common(left: Shape, right: Shape): Shape | null {
    if (left.equals(right)) return left

    const rank: readonly number[] = [Kind.INT, Kind.LONG, Kind.DOUBLE]
    const wide = Math.max(rank.indexOf(left.kind), rank.indexOf(right.kind))
    const narrow = Math.min(rank.indexOf(left.kind), rank.indexOf(right.kind))
    if (narrow === -1) return null

    return wide === 2 ? Shape.double() : Shape.long()
  }

  /**
   * An item as the array's element type holds it
   * @param value the item with its own type
   * @param element what every item of the array is
   */
  private static cast(value: PhotonValue, element: Shape): PhotonData {
    if (element.kind === Kind.LONG) return BigInt(value.data as number | bigint)
    if (element.kind === Kind.DOUBLE) return Number(value.data)

    return value.data
  }

  /**
   * A hashtable with a string key for each member
   * @param json a JSON object
   */
  private static table(json: object): PhotonValue {
    const table = PhotonHashtable.of()
    for (const [name, member] of Object.entries(json)) {
      table.set(PhotonValue.string(name), JsonValues.read(member))
    }

    return PhotonValue.hashtable(table)
  }

  /**
   * The JSON value for data of a known type
   * @param shape what the data is
   * @param data what to send
   * @param listed whether bytes go out as a list of numbers
   */
  private static plain(
    shape: Shape,
    data: PhotonData,
    listed: boolean,
  ): unknown {
    if (data instanceof PhotonValue) {
      return JsonValues.plain(data.shape, data.data, listed)
    }

    if (data instanceof OperationRequest) return JsonValues.request(data)
    if (data instanceof OperationResponse) return JsonValues.response(data)
    if (data instanceof EventData) return JsonValues.event(data)
    if (data === null) return null

    switch (shape.kind) {
      case Kind.LONG:
        return Number(data)
      case Kind.BYTES:
        return listed
          ? [...(data as Uint8Array)]
          : Buffer.from(data as Uint8Array).toString('base64')
      case Kind.CUSTOM:
        return Buffer.from(data as Uint8Array).toString('base64')
      case Kind.ARRAY:
        return (data as readonly PhotonData[]).map<unknown>(
          (item: PhotonData): unknown =>
            JsonValues.plain(shape.element ?? Shape.any(), item, listed),
        )
      case Kind.HASHTABLE:
        return JsonValues.hashtable(data as PhotonHashtable, listed)
      case Kind.DICTIONARY:
        return JsonValues.dictionary(data as PhotonDictionary, listed)
      default:
        return data
    }
  }

  /**
   * A hashtable as an object, keys as text
   * @param table what to send
   * @param listed whether bytes go out as a list of numbers
   */
  private static hashtable(table: PhotonHashtable, listed: boolean): unknown {
    return Object.fromEntries<unknown>(
      [...table.entries()].map<[string, unknown]>(
        ([key, value]: readonly [PhotonValue, PhotonValue]): [
          string,
          unknown,
        ] => [
          JsonValues.name(JsonValues.write(key)),
          JsonValues.plain(value.shape, value.data, listed),
        ],
      ),
    )
  }

  /**
   * A dictionary as an object, keys as text
   * @param dictionary what to send
   * @param listed whether bytes go out as a list of numbers
   */
  private static dictionary(
    dictionary: PhotonDictionary,
    listed: boolean,
  ): unknown {
    return Object.fromEntries<unknown>(
      [...dictionary.entries()].map<[string, unknown]>(
        ([key, value]: readonly [PhotonData, PhotonData]): [
          string,
          unknown,
        ] => [
          JsonValues.name(JsonValues.plain(dictionary.key, key, false)),
          JsonValues.plain(dictionary.value, value, listed),
        ],
      ),
    )
  }

  /**
   * The member name a key goes out as
   * @param key a key already turned into JSON
   */
  private static name(key: unknown): string {
    return typeof key === 'string' ? key : JSON.stringify(key)
  }

  /**
   * A nested request in the shape a client sends
   * @param request what to send
   */
  public static request(request: OperationRequest): Record<string, unknown> {
    return { req: request.code, vals: JsonValues.vals(request.parameters) }
  }

  /**
   * A response in the shape a client reads
   * @param response what to send
   */
  public static response(response: OperationResponse): Record<string, unknown> {
    const json: Record<string, unknown> = {
      res: response.code,
      err: response.returnCode,
    }
    if (response.debugMessage !== null) json['msg'] = response.debugMessage
    json['vals'] = JsonValues.vals(response.parameters)

    return json
  }

  /**
   * An event in the shape a client reads
   * @param event what to send
   */
  public static event(event: EventData): Record<string, unknown> {
    return { evt: event.code, vals: JsonValues.vals(event.parameters) }
  }
}
