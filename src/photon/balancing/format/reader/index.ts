import type { PhotonDictionary } from '../../../binary/dictionary/index.ts'
import type { EventData } from '../../../binary/event/index.ts'
import type { PhotonHashtable } from '../../../binary/hashtable/index.ts'
import { Kind, type KindId } from '../../../binary/kind/index.ts'
import type { ParameterTable } from '../../../binary/parameters/index.ts'
import type { OperationRequest } from '../../../binary/request/index.ts'
import type { OperationResponse } from '../../../binary/response/index.ts'
import { Shape } from '../../../binary/shape/index.ts'
import { type PhotonData, PhotonValue } from '../../../binary/value/index.ts'
import { ErrorCode } from '../../code/error/index.ts'
import { ErrorMessage, ErrorMessages } from '../../code/message/index.ts'
import { DotNetType } from '../../dotnet/index.ts'

/**
 * Reads typed parameters and remembers what was wrong with them
 * @class
 */
export class ParameterReader {
  /**
   * Operation or event code of the message
   */
  public readonly code: number

  /**
   * Return code of a response, zero otherwise
   */
  public readonly returnCode: number

  /**
   * Debug message of a response, or null
   */
  public readonly debugMessage: string | null

  /**
   * What the message carries
   */
  private readonly parameters: ParameterTable

  /**
   * One line per missing or mistyped parameter
   */
  private readonly faults: string[]

  /**
   * @param code operation or event code of the message
   * @param parameters what the message carries
   * @param returnCode return code of a response
   * @param debugMessage debug message of a response, or null
   */
  private constructor(
    code: number,
    parameters: ParameterTable,
    returnCode: number,
    debugMessage: string | null,
  ) {
    this.code = code
    this.parameters = parameters
    this.returnCode = returnCode
    this.debugMessage = debugMessage
    this.faults = []
  }

  /**
   * A reader over a request
   * @param request what a client sent
   */
  public static request(request: OperationRequest): ParameterReader {
    return new ParameterReader(
      request.code,
      request.parameters,
      ErrorCode.OK,
      null,
    )
  }

  /**
   * A reader over a response
   * @param response what a server answered
   */
  public static response(response: OperationResponse): ParameterReader {
    return new ParameterReader(
      response.code,
      response.parameters,
      response.returnCode,
      response.debugMessage,
    )
  }

  /**
   * A reader over an event
   * @param event what a server sent
   */
  public static event(event: EventData): ParameterReader {
    return new ParameterReader(event.code, event.parameters, ErrorCode.OK, null)
  }

  /**
   * Everything wrong with the parameters read so far, or null
   */
  public get fault(): string | null {
    return this.faults.length === 0 ? null : this.faults.join('; ')
  }

  /**
   * Whether the message is a response that reports a failure
   */
  public get failed(): boolean {
    return this.returnCode !== ErrorCode.OK
  }

  /**
   * Notes a parameter that has to be there
   * @param code parameter code
   */
  public require(code: number): this {
    if (this.value(code) !== null) return this

    this.faults.push(ErrorMessages.format(ErrorMessage.MISSING_VALUE, code))

    return this
  }

  /**
   * Whether a parameter is there with a value
   * @param code parameter code
   */
  public has(code: number): boolean {
    return this.value(code) !== null
  }

  /**
   * A parameter of any type, or null
   * @param code parameter code
   */
  public value(code: number): PhotonValue | null {
    const value = this.parameters.get(code)

    return value === null || value.kind === Kind.NULL ? null : value
  }

  /**
   * A string parameter, or null
   * @param code parameter code
   */
  public text(code: number): string | null {
    return this.scalar<string>(code, Kind.STRING)
  }

  /**
   * A bool parameter, or null
   * @param code parameter code
   */
  public flag(code: number): boolean | null {
    return this.scalar<boolean>(code, Kind.BOOL)
  }

  /**
   * A byte parameter, or null
   * @param code parameter code
   */
  public byte(code: number): number | null {
    const value = this.value(code)
    if (value === null) return null

    const number = value.integer()
    if (number !== null && number >= 0 && number <= 255) return number

    return this.mismatch(code, 'System.Byte', value)
  }

  /**
   * An int parameter, or null
   * @param code parameter code
   */
  public int(code: number): number | null {
    return this.scalar<number>(code, Kind.INT)
  }

  /**
   * A parameter the server converts to a byte, or null
   * @param code parameter code
   */
  public convertible(code: number): number | null {
    const value = this.value(code)
    if (value === null) return null

    const flag = value.flag()
    if (flag !== null) return flag ? 1 : 0

    const number = value.integer()
    if (number !== null && number >= 0 && number <= 255) return number

    return this.mismatch(code, 'System.Byte', value)
  }

  /**
   * A byte array parameter, or null
   * @param code parameter code
   */
  public bytes(code: number): Uint8Array | null {
    const value = this.value(code)
    if (value === null) return null

    const raw = value.raw()
    if (raw !== null) return raw

    const numbers = (value.items() ?? [null]).map<number | null>(
      (item: PhotonData): number | null => {
        if (typeof item === 'number') return item
        return item instanceof PhotonValue ? item.integer() : null
      },
    )
    const fits = numbers.every(
      (number: number | null): boolean =>
        number !== null &&
        Number.isInteger(number) &&
        number >= 0 &&
        number <= 255,
    )

    return fits
      ? Uint8Array.from(numbers as number[])
      : this.mismatch(code, 'System.Byte[]', value)
  }

  /**
   * A Hashtable parameter, or null
   * @param code parameter code
   */
  public table(code: number): PhotonHashtable | null {
    const value = this.value(code)
    if (value === null) return null

    return (
      value.table() ??
      this.mismatch(code, 'System.Collections.Hashtable', value)
    )
  }

  /**
   * A Dictionary parameter, or null
   * @param code parameter code
   */
  public dictionary(code: number): PhotonDictionary | null {
    const value = this.value(code)
    if (value === null) return null
    if (value.kind === Kind.DICTIONARY) return value.data as PhotonDictionary

    return this.mismatch(code, 'System.Collections.Generic.Dictionary', value)
  }

  /**
   * A string array parameter, or null
   * @param code parameter code
   */
  public texts(code: number): readonly string[] | null {
    return this.list<string>(code, Kind.STRING, 'System.String[]')
  }

  /**
   * An int array parameter, or null
   * @param code parameter code
   */
  public ints(code: number): readonly number[] | null {
    return this.list<number>(code, Kind.INT, 'System.Int32[]')
  }

  /**
   * A bool array parameter, or null
   * @param code parameter code
   */
  public flags(code: number): readonly boolean[] | null {
    return this.list<boolean>(code, Kind.BOOL, 'System.Boolean[]')
  }

  /**
   * An object array parameter as typed values, or null
   * @param code parameter code
   */
  public values(code: number): readonly PhotonValue[] | null {
    const value = this.value(code)
    if (value === null) return null

    const items = value.items()
    const element = value.shape.element
    if (items === null || element === null) {
      return this.mismatch(code, 'System.Object[]', value)
    }

    if (element.kind === Kind.ANY) return items as readonly PhotonValue[]

    return items.map<PhotonValue>((item: PhotonData): PhotonValue =>
      PhotonValue.of(element, item),
    )
  }

  /**
   * A parameter of one plain type, or null
   * @param code parameter code
   * @param kind type it has to be
   */
  private scalar<T extends PhotonData>(code: number, kind: KindId): T | null {
    const value = this.value(code)
    if (value === null) return null
    if (value.kind === kind) return value.data as T

    return this.mismatch(code, DotNetType.named(Shape.of(kind)), value)
  }

  /**
   * An array parameter of one element type, or null
   * @param code parameter code
   * @param kind type every item has to be
   * @param expected type name for the error message
   */
  private list<T extends PhotonData>(
    code: number,
    kind: KindId,
    expected: string,
  ): readonly T[] | null {
    const value = this.value(code)
    if (value === null) return null

    const items = value.items()
    const element = value.shape.element
    if (items === null || element === null) {
      return this.mismatch(code, expected, value)
    }

    if (element.kind === kind || items.length === 0) {
      return items as readonly T[]
    }

    if (element.kind !== Kind.ANY) return this.mismatch(code, expected, value)

    const typed = items as readonly PhotonValue[]
    if (typed.some((item: PhotonValue): boolean => item.kind !== kind)) {
      return this.mismatch(code, expected, value)
    }

    return typed.map<T>((item: PhotonValue): T => item.data as T)
  }

  /**
   * Notes a parameter of the wrong type
   * @param code parameter code
   * @param expected type name it should have had
   * @param value what arrived
   */
  private mismatch(code: number, expected: string, value: PhotonValue): null {
    this.faults.push(
      ErrorMessages.format(
        ErrorMessage.WRONG_PARAMETER_TYPE,
        code,
        expected,
        DotNetType.of(value),
      ),
    )

    return null
  }
}
