import {
  type ByteBuf,
  DecoderError,
  EncoderError,
  type Endian,
} from '@netifyjs/netify'

import { PhotonDictionary } from '../dictionary/index.ts'
import { DisconnectMessage } from '../disconnect/index.ts'
import { EventData } from '../event/index.ts'
import { Kind } from '../kind/index.ts'
import { ParameterTable } from '../parameters/index.ts'
import { OperationRequest } from '../request/index.ts'
import { OperationResponse } from '../response/index.ts'
import type { Shape } from '../shape/index.ts'
import { type PhotonData, PhotonValue } from '../value/index.ts'

/**
 * The declared sides of a dictionary as they were read
 */
export type DictionaryHeader = {
  /**
   * Type code keys are read with, or zero
   */
  readonly keyCode: number

  /**
   * Type code values are read with, or zero
   */
  readonly valueCode: number

  /**
   * Declared key type
   */
  readonly key: Shape

  /**
   * Declared value type
   */
  readonly value: Shape
}

/**
 * What both protocol versions share
 * @class
 */
export abstract class BinaryProtocolAdapter {
  /**
   * Deepest nesting a decoded value may have
   */
  private static readonly depthLimit: number = 32

  /**
   * Name the client libraries know the protocol by
   */
  public abstract readonly name: string

  /**
   * Major and minor version bytes
   */
  public abstract readonly version: readonly [major: number, minor: number]

  /**
   * Byte order of a return code
   */
  protected abstract readonly endian: Endian

  /**
   * Most items that take no bytes one read may produce
   */
  private static readonly emptyLimit: number = 4096

  /**
   * How deep the value being decoded is nested right now
   */
  private depth: number

  /**
   * How many more items that take no bytes this read may produce
   */
  private allowance: number

  /**
   * Starts outside any value
   */
  protected constructor() {
    this.depth = 0
    this.allowance = BinaryProtocolAdapter.emptyLimit
  }

  /**
   * Reads one value that starts with its type code
   * @param buffer bytes to read from
   */
  public readValue(buffer: ByteBuf): PhotonValue {
    this.begin()

    try {
      return this.decodeValue(buffer)
    } catch (cause) {
      throw this.failure(cause)
    }
  }

  /**
   * Writes one value with its type code
   * @param value what to write
   * @param buffer where it goes
   */
  public writeValue(value: PhotonValue, buffer: ByteBuf): void {
    this.encodeValue(value, buffer)
  }

  /**
   * Reads a parameter table
   * @param buffer bytes to read from
   */
  public readParameters(buffer: ByteBuf): ParameterTable {
    this.begin()

    try {
      return this.decodeParameters(buffer)
    } catch (cause) {
      throw this.failure(cause)
    }
  }

  /**
   * Writes a parameter table
   * @param parameters what to write
   * @param buffer where it goes
   */
  public writeParameters(parameters: ParameterTable, buffer: ByteBuf): void {
    this.encodeParameters(parameters, buffer)
  }

  /**
   * Reads the body of an operation request
   * @param buffer bytes to read from
   */
  public readRequest(buffer: ByteBuf): OperationRequest {
    this.begin()

    try {
      return this.decodeRequest(buffer)
    } catch (cause) {
      throw this.failure(cause)
    }
  }

  /**
   * Writes the body of an operation request
   * @param request what to write
   * @param buffer where it goes
   */
  public writeRequest(request: OperationRequest, buffer: ByteBuf): void {
    this.encodeRequest(request, buffer)
  }

  /**
   * Reads the body of an operation response
   * @param buffer bytes to read from
   */
  public readResponse(buffer: ByteBuf): OperationResponse {
    this.begin()

    try {
      return this.decodeResponse(buffer)
    } catch (cause) {
      throw this.failure(cause)
    }
  }

  /**
   * Writes the body of an operation response
   * @param response what to write
   * @param buffer where it goes
   */
  public writeResponse(response: OperationResponse, buffer: ByteBuf): void {
    this.encodeResponse(response, buffer)
  }

  /**
   * Reads the body of an event
   * @param buffer bytes to read from
   */
  public readEvent(buffer: ByteBuf): EventData {
    this.begin()

    try {
      return this.decodeEvent(buffer)
    } catch (cause) {
      throw this.failure(cause)
    }
  }

  /**
   * Writes the body of an event
   * @param event what to write
   * @param buffer where it goes
   */
  public writeEvent(event: EventData, buffer: ByteBuf): void {
    this.encodeEvent(event, buffer)
  }

  /**
   * Reads the body of a disconnect message
   * @param buffer bytes to read from
   */
  public readDisconnect(buffer: ByteBuf): DisconnectMessage {
    this.begin()

    try {
      const code = buffer.readInt16(this.endian)
      const debugMessage = this.decodeValue(buffer).text()

      return DisconnectMessage.of(
        code,
        debugMessage,
        this.decodeParameters(buffer),
      )
    } catch (cause) {
      throw this.failure(cause)
    }
  }

  /**
   * Writes the body of a disconnect message
   * @param message what to write
   * @param buffer where it goes
   */
  public writeDisconnect(message: DisconnectMessage, buffer: ByteBuf): void {
    buffer.writeInt16(message.code, this.endian)
    this.encodeDebugMessage(message.debugMessage, buffer)
    this.encodeParameters(message.parameters, buffer)
  }

  /**
   * Reads the value a type code announces
   * @param code type code that was read
   * @param buffer bytes to read from
   */
  protected abstract decodeCoded(code: number, buffer: ByteBuf): PhotonValue

  /**
   * Reads how many items a container holds
   * @param buffer bytes to read from
   */
  protected abstract decodeCount(buffer: ByteBuf): number

  /**
   * Writes a value with its type code
   * @param value what to write
   * @param buffer where it goes
   */
  protected abstract encodeValue(value: PhotonValue, buffer: ByteBuf): void

  /**
   * Writes what a value holds, without its type code
   * @param shape the value's type
   * @param data what it holds
   * @param buffer where it goes
   */
  protected abstract encodeBare(
    shape: Shape,
    data: PhotonData,
    buffer: ByteBuf,
  ): void

  /**
   * Reads how many parameters a table holds
   * @param buffer bytes to read from
   */
  protected abstract decodeParameterCount(buffer: ByteBuf): number

  /**
   * Writes how many parameters a table holds
   * @param count number of parameters
   * @param buffer where it goes
   */
  protected abstract encodeParameterCount(count: number, buffer: ByteBuf): void

  /**
   * Reads a type code and the value after it
   * @param buffer bytes to read from
   */
  protected decodeValue(buffer: ByteBuf): PhotonValue {
    return this.decodeCoded(buffer.readUint8(), buffer)
  }

  /**
   * Reads a dictionary's count and entries
   * @param header declared key and value types
   * @param buffer bytes to read from
   */
  protected decodeEntries(
    header: DictionaryHeader,
    buffer: ByteBuf,
  ): PhotonDictionary {
    const count = this.size(this.decodeCount(buffer), buffer)

    const entries: [PhotonValue, PhotonValue][] = []
    let key = header.key
    let value = header.value
    for (let index = 0; index < count; index++) {
      const entry: [PhotonValue, PhotonValue] = [
        this.decodeCoded(this.entryCode(header.keyCode, buffer), buffer),
        this.decodeCoded(this.entryCode(header.valueCode, buffer), buffer),
      ]

      if (key.kind !== Kind.ANY) key = this.fit(key, entry[0].shape)
      if (value.kind !== Kind.ANY) value = this.fit(value, entry[1].shape)
      entries.push(entry)
    }

    const dictionary = PhotonDictionary.of(key, value)
    for (const [entryKey, entryValue] of entries) {
      if (entryKey.kind === Kind.NULL) continue

      dictionary.set(
        key.kind === Kind.ANY ? entryKey : entryKey.data,
        value.kind === Kind.ANY ? entryValue : entryValue.data,
      )
    }

    return dictionary
  }

  /**
   * An array of dictionaries that all carry the array's declared types
   * @param items the dictionaries as they were read
   * @param element dictionary type every item fits
   */
  protected dictionaries(
    items: readonly PhotonDictionary[],
    element: Shape,
  ): PhotonValue {
    if (element.key === null || element.value === null) {
      throw new DecoderError('Element types differ')
    }

    const fitted: PhotonDictionary[] = []
    for (const item of items) {
      const copy = PhotonDictionary.of(element.key, element.value)
      for (const [key, value] of item.entries()) {
        copy.set(key, value)
      }

      fitted.push(copy)
    }

    return PhotonValue.array(element, fitted)
  }

  /**
   * Writes one key or value of a dictionary
   * @param shape declared type of the side
   * @param data what the entry holds on that side
   * @param typed whether it goes out with a type code
   * @param buffer where it goes
   */
  protected encodeSide(
    shape: Shape,
    data: PhotonData,
    typed: boolean,
    buffer: ByteBuf,
  ): void {
    if (typed) {
      this.encodeValue(this.wrap(shape, data), buffer)
    } else {
      this.encodeBare(shape, data, buffer)
    }
  }

  /**
   * Reads a parameter table
   * @param buffer bytes to read from
   */
  protected decodeParameters(buffer: ByteBuf): ParameterTable {
    const table = ParameterTable.of()
    this.descend()

    const count = this.size(this.decodeParameterCount(buffer), buffer, 2)
    for (let index = 0; index < count; index++) {
      const code = buffer.readUint8()
      table.set(code, this.decodeValue(buffer))
    }

    this.ascend()

    return table
  }

  /**
   * Writes a parameter table
   * @param parameters what to write
   * @param buffer where it goes
   */
  protected encodeParameters(
    parameters: ParameterTable,
    buffer: ByteBuf,
  ): void {
    this.encodeParameterCount(parameters.size, buffer)

    for (let at = 0; at < parameters.size; at++) {
      const code = parameters.codeAt(at)
      const value = parameters.valueAt(at)
      if (code === null || value === null) continue

      buffer.writeUint8(code)
      this.encodeValue(value, buffer)
    }
  }

  /**
   * Reads the body of an operation request
   * @param buffer bytes to read from
   */
  protected decodeRequest(buffer: ByteBuf): OperationRequest {
    const code = buffer.readUint8()

    return OperationRequest.of(code, this.decodeParameters(buffer))
  }

  /**
   * Writes the body of an operation request
   * @param request what to write
   * @param buffer where it goes
   */
  protected encodeRequest(request: OperationRequest, buffer: ByteBuf): void {
    buffer.writeUint8(request.code)
    this.encodeParameters(request.parameters, buffer)
  }

  /**
   * Reads the body of an operation response
   * @param buffer bytes to read from
   */
  protected decodeResponse(buffer: ByteBuf): OperationResponse {
    const code = buffer.readUint8()
    const returnCode = buffer.readInt16(this.endian)
    const debugMessage = this.decodeValue(buffer).text()

    return OperationResponse.of(
      code,
      returnCode,
      debugMessage,
      this.decodeParameters(buffer),
    )
  }

  /**
   * Writes the body of an operation response
   * @param response what to write
   * @param buffer where it goes
   */
  protected encodeResponse(response: OperationResponse, buffer: ByteBuf): void {
    buffer.writeUint8(response.code)
    buffer.writeInt16(response.returnCode, this.endian)
    this.encodeDebugMessage(response.debugMessage, buffer)
    this.encodeParameters(response.parameters, buffer)
  }

  /**
   * Reads the body of an event
   * @param buffer bytes to read from
   */
  protected decodeEvent(buffer: ByteBuf): EventData {
    const code = buffer.readUint8()

    return EventData.of(code, this.decodeParameters(buffer))
  }

  /**
   * Writes the body of an event
   * @param event what to write
   * @param buffer where it goes
   */
  protected encodeEvent(event: EventData, buffer: ByteBuf): void {
    buffer.writeUint8(event.code)
    this.encodeParameters(event.parameters, buffer)
  }

  /**
   * Writes the body of a nested request, response or event
   * @param data the message a value holds
   * @param buffer where it goes
   */
  protected encodeMessage(data: PhotonData, buffer: ByteBuf): void {
    if (data instanceof OperationRequest) {
      this.encodeRequest(data, buffer)
      return
    }

    if (data instanceof OperationResponse) {
      this.encodeResponse(data, buffer)
      return
    }

    if (data instanceof EventData) {
      this.encodeEvent(data, buffer)
      return
    }

    throw new EncoderError('Value has no type')
  }

  /**
   * A count that fits in the bytes left to read
   * @param value what the wire said
   * @param buffer bytes the items come from
   * @param least fewest bytes one item takes
   */
  protected size(value: number, buffer: ByteBuf, least = 1): number {
    if (value < 0) throw new DecoderError('Size is negative')
    if (value * least > buffer.readableBytes) {
      throw new DecoderError('Size is past the end')
    }

    return value
  }

  /**
   * Charges items that take no bytes to the read's allowance
   * @param count what the wire said
   */
  protected spend(count: number): number {
    this.allowance -= count
    if (this.allowance < 0) throw new DecoderError('Too many empty items')

    return count
  }

  /**
   * Steps into a container
   */
  protected descend(): void {
    this.depth++
    if (this.depth > BinaryProtocolAdapter.depthLimit) {
      throw new DecoderError('Value is nested too deeply')
    }
  }

  /**
   * Steps out of a container
   */
  protected ascend(): void {
    this.depth--
  }

  /**
   * A shape that both a declared type and a decoded value fit
   * @param declared type known so far
   * @param found type of the value that was read
   */
  protected fit(declared: Shape, found: Shape): Shape {
    const merged = declared.merge(found)
    if (merged === null) throw new DecoderError('Element types differ')

    return merged
  }

  /**
   * A typed value from what a side of declared type holds
   * @param shape declared type of the side
   * @param data what the side holds
   */
  protected wrap(shape: Shape, data: PhotonData): PhotonValue {
    if (shape.kind !== Kind.ANY) return PhotonValue.of(shape, data)
    if (data instanceof PhotonValue) return data

    throw new EncoderError('Value has no type')
  }

  /**
   * The type code one key or value is read with
   * @param declared type code from the header, or zero
   * @param buffer bytes a per entry code comes from
   */
  private entryCode(declared: number, buffer: ByteBuf): number {
    return declared === 0 ? buffer.readUint8() : declared
  }

  /**
   * Writes a debug message as a typed string or null
   * @param message the text, or null
   * @param buffer where it goes
   */
  private encodeDebugMessage(message: string | null, buffer: ByteBuf): void {
    const value =
      message === null || message === ''
        ? PhotonValue.null()
        : PhotonValue.string(message)

    this.encodeValue(value, buffer)
  }

  /**
   * Resets the limits for a new read
   */
  private begin(): void {
    this.depth = 0
    this.allowance = BinaryProtocolAdapter.emptyLimit
  }

  /**
   * The error a failed read should surface as
   * @param cause whatever was thrown
   */
  private failure(cause: unknown): Error {
    if (cause instanceof RangeError) {
      return new DecoderError('Value is cut short', { cause })
    }

    if (cause instanceof Error) return cause

    return new DecoderError('Value is invalid', { cause })
  }
}
