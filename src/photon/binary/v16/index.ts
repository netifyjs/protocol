import {
  type ByteBuf,
  DecoderError,
  EncoderError,
  type Endian,
} from '@netifyjs/netify'

import {
  BinaryProtocolAdapter,
  type DictionaryHeader,
} from '../adapter/index.ts'
import type { PhotonDictionary } from '../dictionary/index.ts'
import { PhotonHashtable } from '../hashtable/index.ts'
import { Kind } from '../kind/index.ts'
import { Shape } from '../shape/index.ts'
import { type PhotonData, PhotonValue } from '../value/index.ts'

/**
 * Type codes of protocol 1.6
 */
const Code = {
  /**
   * Object in a dictionary header, null as a value
   */
  UNKNOWN: 0,

  /**
   * Null
   */
  NULL: 42,

  /**
   * Dictionary
   */
  DICTIONARY: 68,

  /**
   * String array with a 2 byte count
   */
  STRING_ARRAY: 97,

  /**
   * Byte
   */
  BYTE: 98,

  /**
   * Custom type
   */
  CUSTOM: 99,

  /**
   * Double
   */
  DOUBLE: 100,

  /**
   * Event
   */
  EVENT: 101,

  /**
   * Float
   */
  FLOAT: 102,

  /**
   * Hashtable
   */
  HASHTABLE: 104,

  /**
   * Int
   */
  INTEGER: 105,

  /**
   * Short
   */
  SHORT: 107,

  /**
   * Long
   */
  LONG: 108,

  /**
   * Int array with a 4 byte count
   */
  INTEGER_ARRAY: 110,

  /**
   * Bool
   */
  BOOLEAN: 111,

  /**
   * Operation response
   */
  RESPONSE: 112,

  /**
   * Operation request
   */
  REQUEST: 113,

  /**
   * String
   */
  STRING: 115,

  /**
   * Byte array
   */
  BYTE_ARRAY: 120,

  /**
   * Array of one element type
   */
  ARRAY: 121,

  /**
   * Object array
   */
  OBJECT_ARRAY: 122,
} as const

/**
 * GpBinary 1.6, the big-endian protocol older clients speak
 * @class
 */
export class Protocol16 extends BinaryProtocolAdapter {
  /**
   * Largest count or length a 2 byte prefix can carry
   */
  private static readonly limit: number = 32_767

  /**
   * Name the client libraries know the protocol by
   */
  public readonly name: string

  /**
   * Major and minor version bytes
   */
  public readonly version: readonly [major: number, minor: number]

  /**
   * Byte order of a return code
   */
  protected readonly endian: Endian

  /**
   * Sets the protocol's fixed properties
   */
  public constructor() {
    super()

    this.name = 'GpBinaryV16'
    this.version = [1, 6]
    this.endian = 'big'
  }

  /**
   * Writes a value with its type code
   * @param value what to write
   * @param buffer where it goes
   */
  protected encodeValue(value: PhotonValue, buffer: ByteBuf): void {
    buffer.writeUint8(this.codeOf(value.shape))
    this.encodeBare(value.shape, value.data, buffer)
  }

  /**
   * Reads the 2 byte parameter count
   * @param buffer bytes to read from
   */
  protected decodeParameterCount(buffer: ByteBuf): number {
    return buffer.readInt16()
  }

  /**
   * Writes the 2 byte parameter count
   * @param count number of parameters
   * @param buffer where it goes
   */
  protected encodeParameterCount(count: number, buffer: ByteBuf): void {
    this.encodeCount(count, buffer)
  }

  /**
   * Reads the 2 byte count of a container
   * @param buffer bytes to read from
   */
  protected decodeCount(buffer: ByteBuf): number {
    return buffer.readInt16()
  }

  /**
   * Reads the value a type code announces
   * @param code type code that was read
   * @param buffer bytes to read from
   */
  protected decodeCoded(code: number, buffer: ByteBuf): PhotonValue {
    switch (code) {
      case Code.UNKNOWN:
      case Code.NULL:
        return PhotonValue.null()
      case Code.BYTE:
        return PhotonValue.byte(buffer.readUint8())
      case Code.BOOLEAN:
        return PhotonValue.bool(buffer.readUint8() !== 0)
      case Code.SHORT:
        return PhotonValue.short(buffer.readInt16())
      case Code.INTEGER:
        return PhotonValue.int(buffer.readInt32())
      case Code.LONG:
        return PhotonValue.long(buffer.readInt64())
      case Code.FLOAT:
        return PhotonValue.float(buffer.readFloat32())
      case Code.DOUBLE:
        return PhotonValue.double(buffer.readFloat64())
      case Code.STRING:
        return PhotonValue.string(this.decodeString(buffer))
      case Code.BYTE_ARRAY:
        return PhotonValue.bytes(
          buffer.readBytes(this.size(buffer.readInt32(), buffer)),
        )
      case Code.CUSTOM:
        return PhotonValue.custom(
          buffer.readUint8(),
          this.decodePayload(buffer),
        )
      case Code.REQUEST:
        return PhotonValue.request(this.decodeRequest(buffer))
      case Code.RESPONSE:
        return PhotonValue.response(this.decodeResponse(buffer))
      case Code.EVENT:
        return PhotonValue.event(this.decodeEvent(buffer))
      default:
        return this.decodeContainer(code, buffer)
    }
  }

  /**
   * Reads an array, table or dictionary and tracks how deep it sits
   * @param code type code that was read
   * @param buffer bytes to read from
   */
  private decodeContainer(code: number, buffer: ByteBuf): PhotonValue {
    this.descend()

    const value = this.decodeNested(code, buffer)
    this.ascend()

    return value
  }

  /**
   * Reads the array, table or dictionary a type code announces
   * @param code type code that was read
   * @param buffer bytes to read from
   */
  private decodeNested(code: number, buffer: ByteBuf): PhotonValue {
    switch (code) {
      case Code.STRING_ARRAY:
        return this.decodeStrings(buffer)
      case Code.INTEGER_ARRAY:
        return this.decodeIntegers(buffer)
      case Code.ARRAY:
        return this.decodeArray(buffer)
      case Code.OBJECT_ARRAY:
        return this.decodeObjects(buffer)
      case Code.HASHTABLE:
        return PhotonValue.hashtable(this.decodeHashtable(buffer))
      case Code.DICTIONARY:
        return PhotonValue.dictionary(
          this.decodeEntries(this.decodeHeader(buffer, true), buffer),
        )
      default:
        throw new DecoderError('Type code is unknown')
    }
  }

  /**
   * Reads a string with its 2 byte length
   * @param buffer bytes to read from
   */
  private decodeString(buffer: ByteBuf): string {
    return buffer.readString(this.size(buffer.readInt16(), buffer))
  }

  /**
   * Reads custom type bytes with their 2 byte length
   * @param buffer bytes to read from
   */
  private decodePayload(buffer: ByteBuf): Uint8Array {
    return buffer.readBytes(this.size(buffer.readInt16(), buffer))
  }

  /**
   * Reads the legacy string array
   * @param buffer bytes to read from
   */
  private decodeStrings(buffer: ByteBuf): PhotonValue {
    const count = this.size(buffer.readInt16(), buffer, 2)

    const items: string[] = []
    for (let index = 0; index < count; index++) {
      items.push(this.decodeString(buffer))
    }

    return PhotonValue.array(Shape.string(), items)
  }

  /**
   * Reads the legacy int array
   * @param buffer bytes to read from
   */
  private decodeIntegers(buffer: ByteBuf): PhotonValue {
    const count = this.size(buffer.readInt32(), buffer, 4)

    const items: number[] = []
    for (let index = 0; index < count; index++) {
      items.push(buffer.readInt32())
    }

    return PhotonValue.array(Shape.int(), items)
  }

  /**
   * Reads an object array
   * @param buffer bytes to read from
   */
  private decodeObjects(buffer: ByteBuf): PhotonValue {
    const count = this.size(buffer.readInt16(), buffer)

    const items: PhotonValue[] = []
    for (let index = 0; index < count; index++) {
      items.push(this.decodeValue(buffer))
    }

    return PhotonValue.objects(items)
  }

  /**
   * Reads a hashtable and drops entries with a null key
   * @param buffer bytes to read from
   */
  private decodeHashtable(buffer: ByteBuf): PhotonHashtable {
    const table = PhotonHashtable.of()

    const count = this.size(buffer.readInt16(), buffer, 2)
    for (let index = 0; index < count; index++) {
      const key = this.decodeValue(buffer)
      const value = this.decodeValue(buffer)
      if (key.kind !== Kind.NULL) table.set(key, value)
    }

    return table
  }

  /**
   * Reads a typed array after its type code
   * @param buffer bytes to read from
   */
  private decodeArray(buffer: ByteBuf): PhotonValue {
    const count = this.size(buffer.readInt16(), buffer, 0)
    const code = buffer.readUint8()

    switch (code) {
      case Code.BYTE:
        return PhotonValue.bytes(buffer.readBytes(this.size(count, buffer)))
      case Code.UNKNOWN:
      case Code.NULL:
        return PhotonValue.objects(
          new Array<PhotonValue>(this.spend(count)).fill(PhotonValue.null()),
        )
      case Code.CUSTOM:
        return this.decodeCustoms(count, buffer)
      case Code.DICTIONARY:
        return this.decodeDictionaries(count, buffer)
      default:
        return this.decodeItems(count, code, buffer)
    }
  }

  /**
   * Reads the items of an array of one custom type
   * @param count how many items follow
   * @param buffer bytes to read from
   */
  private decodeCustoms(count: number, buffer: ByteBuf): PhotonValue {
    const code = buffer.readUint8()
    this.size(count, buffer, 2)

    const items: Uint8Array[] = []
    for (let index = 0; index < count; index++) {
      items.push(this.decodePayload(buffer))
    }

    return PhotonValue.array(Shape.custom(code), items)
  }

  /**
   * Reads the items of an array of dictionaries
   * @param count how many items follow
   * @param buffer bytes to read from
   */
  private decodeDictionaries(count: number, buffer: ByteBuf): PhotonValue {
    const header = this.decodeHeader(buffer, false)
    this.size(count, buffer, 2)

    const items: PhotonDictionary[] = []
    let element = Shape.dictionary(header.key, header.value)
    for (let index = 0; index < count; index++) {
      const item = this.decodeEntries(header, buffer)
      element = this.fit(element, Shape.dictionary(item.key, item.value))
      items.push(item)
    }

    return this.dictionaries(items, element)
  }

  /**
   * Reads array items that all go by one type code
   * @param count how many items follow
   * @param code type code of every item
   * @param buffer bytes to read from
   */
  private decodeItems(
    count: number,
    code: number,
    buffer: ByteBuf,
  ): PhotonValue {
    let element = this.shapeOf(code)
    this.size(count, buffer)

    const items: PhotonData[] = []
    for (let index = 0; index < count; index++) {
      const item = this.decodeCoded(code, buffer)
      element = this.fit(element, item.shape)
      items.push(item.data)
    }

    if (element.kind === Kind.UNKNOWN) element = Shape.array(element)

    return PhotonValue.array(element, items)
  }

  /**
   * Reads the key and value types a dictionary declares
   * @param buffer bytes to read from
   * @param lenient whether the null code also means a type code per entry
   */
  private decodeHeader(buffer: ByteBuf, lenient: boolean): DictionaryHeader {
    const keyCode = buffer.readUint8()
    const valueCode = buffer.readUint8()
    if (keyCode === Code.DICTIONARY || keyCode === Code.ARRAY) {
      throw new DecoderError('Dictionary key type is unsupported')
    }

    const key = this.sideOf(keyCode, buffer, lenient)
    const value = this.sideOf(valueCode, buffer, lenient)

    return {
      keyCode: key.kind === Kind.ANY ? Code.UNKNOWN : keyCode,
      valueCode: value.kind === Kind.ANY ? Code.UNKNOWN : valueCode,
      key,
      value,
    }
  }

  /**
   * The declared type behind one type code of a dictionary header
   * @param code type code from the header
   * @param buffer bytes a nested header comes from
   * @param lenient whether the null code also means a type code per entry
   */
  private sideOf(code: number, buffer: ByteBuf, lenient: boolean): Shape {
    if (code === Code.UNKNOWN) return Shape.any()
    if (code === Code.NULL) return lenient ? Shape.any() : Shape.nothing()
    if (code === Code.CUSTOM) {
      throw new DecoderError('Dictionary type is unsupported')
    }

    if (code !== Code.DICTIONARY) return this.shapeOf(code)

    this.descend()

    const nested = this.decodeHeader(buffer, lenient)
    this.ascend()

    return Shape.dictionary(nested.key, nested.value)
  }

  /**
   * The type a type code stands for
   * @param code type code of an array element or dictionary side
   */
  private shapeOf(code: number): Shape {
    switch (code) {
      case Code.BYTE:
        return Shape.byte()
      case Code.BOOLEAN:
        return Shape.bool()
      case Code.SHORT:
        return Shape.short()
      case Code.INTEGER:
        return Shape.int()
      case Code.LONG:
        return Shape.long()
      case Code.FLOAT:
        return Shape.float()
      case Code.DOUBLE:
        return Shape.double()
      case Code.STRING:
        return Shape.string()
      case Code.BYTE_ARRAY:
        return Shape.bytes()
      case Code.STRING_ARRAY:
        return Shape.array(Shape.string())
      case Code.INTEGER_ARRAY:
        return Shape.array(Shape.int())
      case Code.ARRAY:
        return Shape.unknown()
      case Code.OBJECT_ARRAY:
        return Shape.array(Shape.any())
      case Code.HASHTABLE:
        return Shape.hashtable()
      case Code.REQUEST:
        return Shape.request()
      case Code.RESPONSE:
        return Shape.response()
      case Code.EVENT:
        return Shape.event()
      default:
        throw new DecoderError('Type code is unknown')
    }
  }

  /**
   * The type code a value of some type is written under
   * @param shape the value's type
   */
  private codeOf(shape: Shape): number {
    switch (shape.kind) {
      case Kind.NULL:
        return Code.NULL
      case Kind.BOOL:
        return Code.BOOLEAN
      case Kind.BYTE:
        return Code.BYTE
      case Kind.SHORT:
        return Code.SHORT
      case Kind.INT:
        return Code.INTEGER
      case Kind.LONG:
        return Code.LONG
      case Kind.FLOAT:
        return Code.FLOAT
      case Kind.DOUBLE:
        return Code.DOUBLE
      case Kind.STRING:
        return Code.STRING
      case Kind.BYTES:
        return Code.BYTE_ARRAY
      case Kind.ARRAY:
        return shape.element?.kind === Kind.ANY ? Code.OBJECT_ARRAY : Code.ARRAY
      case Kind.HASHTABLE:
        return Code.HASHTABLE
      case Kind.DICTIONARY:
        return Code.DICTIONARY
      case Kind.CUSTOM:
        return Code.CUSTOM
      case Kind.REQUEST:
        return Code.REQUEST
      case Kind.RESPONSE:
        return Code.RESPONSE
      case Kind.EVENT:
        return Code.EVENT
      default:
        throw new EncoderError('Value has no type')
    }
  }

  /**
   * Writes what a value holds, without its type code
   * @param shape the value's type
   * @param data what it holds
   * @param buffer where it goes
   */
  protected encodeBare(shape: Shape, data: PhotonData, buffer: ByteBuf): void {
    switch (shape.kind) {
      case Kind.ANY:
        this.encodeValue(this.wrap(shape, data), buffer)
        return
      case Kind.NULL:
        return
      case Kind.BOOL:
        buffer.writeUint8(data === true ? 1 : 0)
        return
      case Kind.BYTE:
        buffer.writeUint8(data as number)
        return
      case Kind.SHORT:
        buffer.writeInt16(data as number)
        return
      case Kind.INT:
        buffer.writeInt32(data as number)
        return
      case Kind.LONG:
        buffer.writeInt64(data as bigint)
        return
      case Kind.FLOAT:
        buffer.writeFloat32(data as number)
        return
      case Kind.DOUBLE:
        buffer.writeFloat64(data as number)
        return
      case Kind.STRING:
        this.encodeString(data as string, buffer)
        return
      case Kind.BYTES:
        buffer.writeInt32((data as Uint8Array).length)
        buffer.writeBytes(data as Uint8Array)
        return
      case Kind.CUSTOM:
        buffer.writeUint8(shape.code ?? 0)
        this.encodePayload(data as Uint8Array, buffer)
        return
      default:
        this.encodeNested(shape, data, buffer)
    }
  }

  /**
   * Writes a container or nested message, without its type code
   * @param shape the value's type
   * @param data what it holds
   * @param buffer where it goes
   */
  private encodeNested(shape: Shape, data: PhotonData, buffer: ByteBuf): void {
    switch (shape.kind) {
      case Kind.ARRAY:
        this.encodeArray(shape, data as readonly PhotonData[], buffer)
        return
      case Kind.HASHTABLE:
        this.encodeHashtable(data as PhotonHashtable, buffer)
        return
      case Kind.DICTIONARY:
        this.encodeHeader(data as PhotonDictionary, buffer)
        this.encodeEntries(data as PhotonDictionary, buffer)
        return
      default:
        this.encodeMessage(data, buffer)
    }
  }

  /**
   * Writes a count as 2 bytes
   * @param count how many items follow
   * @param buffer where it goes
   */
  private encodeCount(count: number, buffer: ByteBuf): void {
    if (count > Protocol16.limit) throw new EncoderError('Too many entries')

    buffer.writeInt16(count)
  }

  /**
   * Writes a string with its 2 byte length
   * @param text what to write
   * @param buffer where it goes
   */
  private encodeString(text: string, buffer: ByteBuf): void {
    const at = buffer.writerIndex
    buffer.writeInt16(0)

    const size = buffer.writeString(text)
    if (size > Protocol16.limit) throw new EncoderError('Text is too long')

    buffer.setInt16(at, size)
  }

  /**
   * Writes custom type bytes with their 2 byte length
   * @param payload bytes the type's serialiser produced
   * @param buffer where it goes
   */
  private encodePayload(payload: Uint8Array, buffer: ByteBuf): void {
    if (payload.length > Protocol16.limit) {
      throw new EncoderError('Custom data is too long')
    }

    buffer.writeInt16(payload.length).writeBytes(payload)
  }

  /**
   * Writes a hashtable's count and typed entries
   * @param table what to write
   * @param buffer where it goes
   */
  private encodeHashtable(table: PhotonHashtable, buffer: ByteBuf): void {
    this.encodeCount(table.size, buffer)

    for (const [key, value] of table.entries()) {
      this.encodeValue(key, buffer)
      this.encodeValue(value, buffer)
    }
  }

  /**
   * Writes an array's count, element type and items
   * @param shape the array's type
   * @param items what it holds
   * @param buffer where it goes
   */
  private encodeArray(
    shape: Shape,
    items: readonly PhotonData[],
    buffer: ByteBuf,
  ): void {
    const element = shape.element ?? Shape.unknown()
    this.encodeCount(items.length, buffer)

    switch (element.kind) {
      case Kind.ANY:
        break
      case Kind.UNKNOWN:
        throw new EncoderError('Array type is unknown')
      case Kind.BYTE:
      case Kind.NULL:
        throw new EncoderError('Array type is unsupported')
      case Kind.CUSTOM:
        buffer.writeUint8(Code.CUSTOM).writeUint8(element.code ?? 0)
        break
      case Kind.DICTIONARY:
        this.encodeDictionaries(element, items, buffer)
        return
      default:
        buffer.writeUint8(this.codeOf(element))
    }

    for (const item of items) {
      if (element.kind === Kind.CUSTOM) {
        this.encodePayload(item as Uint8Array, buffer)
      } else {
        this.encodeBare(element, item, buffer)
      }
    }
  }

  /**
   * Writes the element type and items of an array of dictionaries
   * @param element dictionary type of every item
   * @param items the dictionaries
   * @param buffer where it goes
   */
  private encodeDictionaries(
    element: Shape,
    items: readonly PhotonData[],
    buffer: ByteBuf,
  ): void {
    buffer.writeUint8(Code.DICTIONARY)
    this.encodeSides(element, buffer)

    for (const item of items) {
      const dictionary = item as PhotonDictionary
      if (!Shape.dictionary(dictionary.key, dictionary.value).equals(element)) {
        throw new EncoderError('Dictionary types differ')
      }

      this.encodeEntries(dictionary, buffer)
    }
  }

  /**
   * Writes the key and value types a dictionary declares
   * @param dictionary what's being written
   * @param buffer where it goes
   */
  private encodeHeader(dictionary: PhotonDictionary, buffer: ByteBuf): void {
    this.encodeSides(Shape.dictionary(dictionary.key, dictionary.value), buffer)
  }

  /**
   * Writes the type codes of a dictionary type's two sides
   * @param shape the dictionary's type
   * @param buffer where it goes
   */
  private encodeSides(shape: Shape, buffer: ByteBuf): void {
    buffer.writeUint8(this.sideCode(shape.key ?? Shape.any(), true))
    buffer.writeUint8(this.sideCode(shape.value ?? Shape.any(), false))
  }

  /**
   * The header code for one side, or zero
   * @param side declared type of the keys or the values
   * @param key whether the side holds the keys
   */
  private sideCode(side: Shape, key: boolean): number {
    switch (side.kind) {
      case Kind.ANY:
      case Kind.UNKNOWN:
      case Kind.NULL:
      case Kind.DICTIONARY:
      case Kind.CUSTOM:
        return Code.UNKNOWN
      case Kind.ARRAY:
        return key || side.element?.kind !== Kind.ANY
          ? Code.UNKNOWN
          : Code.OBJECT_ARRAY
      default:
        return this.codeOf(side)
    }
  }

  /**
   * Writes a dictionary's count and entries
   * @param dictionary what to write
   * @param buffer where it goes
   */
  private encodeEntries(dictionary: PhotonDictionary, buffer: ByteBuf): void {
    const typedKeys = this.sideCode(dictionary.key, true) === Code.UNKNOWN
    const typedValues = this.sideCode(dictionary.value, false) === Code.UNKNOWN
    this.encodeCount(dictionary.size, buffer)

    for (const [key, value] of dictionary.entries()) {
      this.encodeSide(dictionary.key, key, typedKeys, buffer)
      this.encodeSide(dictionary.value, value, typedValues, buffer)
    }
  }
}
