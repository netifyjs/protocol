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
import { NameTable } from '../../../names/index.ts'
import { PhotonHashtable } from '../hashtable/index.ts'
import { Kind } from '../kind/index.ts'
import { Shape } from '../shape/index.ts'
import { type PhotonData, PhotonValue } from '../value/index.ts'

/**
 * Type codes of protocol 1.8
 */
const Code = {
  /**
   * Object in a dictionary header
   */
  UNKNOWN: 0,

  /**
   * Bool with a payload byte
   */
  BOOLEAN: 2,

  /**
   * Byte
   */
  BYTE: 3,

  /**
   * Short
   */
  SHORT: 4,

  /**
   * Float
   */
  FLOAT: 5,

  /**
   * Double
   */
  DOUBLE: 6,

  /**
   * String
   */
  STRING: 7,

  /**
   * Null
   */
  NULL: 8,

  /**
   * Int as a zigzag varint
   */
  COMPRESSED_INT: 9,

  /**
   * Long as a zigzag varint
   */
  COMPRESSED_LONG: 10,

  /**
   * Int from 1 to 255
   */
  INT1: 11,

  /**
   * Int from -255 to -1
   */
  INT1_NEGATIVE: 12,

  /**
   * Int from 256 to 65535
   */
  INT2: 13,

  /**
   * Int from -65535 to -256
   */
  INT2_NEGATIVE: 14,

  /**
   * Long from 1 to 255
   */
  LONG1: 15,

  /**
   * Long from -255 to -1
   */
  LONG1_NEGATIVE: 16,

  /**
   * Long from 256 to 65535
   */
  LONG2: 17,

  /**
   * Long from -65535 to -256
   */
  LONG2_NEGATIVE: 18,

  /**
   * Custom type with its code in the next byte
   */
  CUSTOM: 19,

  /**
   * Dictionary
   */
  DICTIONARY: 20,

  /**
   * Hashtable
   */
  HASHTABLE: 21,

  /**
   * Object array
   */
  OBJECT_ARRAY: 23,

  /**
   * Operation request
   */
  REQUEST: 24,

  /**
   * Operation response
   */
  RESPONSE: 25,

  /**
   * Event
   */
  EVENT: 26,

  /**
   * Bool false
   */
  BOOLEAN_FALSE: 27,

  /**
   * Bool true
   */
  BOOLEAN_TRUE: 28,

  /**
   * Short zero
   */
  SHORT_ZERO: 29,

  /**
   * Int zero
   */
  INT_ZERO: 30,

  /**
   * Long zero
   */
  LONG_ZERO: 31,

  /**
   * Float zero
   */
  FLOAT_ZERO: 32,

  /**
   * Double zero
   */
  DOUBLE_ZERO: 33,

  /**
   * Byte zero
   */
  BYTE_ZERO: 34,

  /**
   * Array of arrays
   */
  ARRAY: 64,

  /**
   * Bool array
   */
  BOOLEAN_ARRAY: 66,

  /**
   * Byte array
   */
  BYTE_ARRAY: 67,

  /**
   * Short array
   */
  SHORT_ARRAY: 68,

  /**
   * Float array
   */
  FLOAT_ARRAY: 69,

  /**
   * Double array
   */
  DOUBLE_ARRAY: 70,

  /**
   * String array
   */
  STRING_ARRAY: 71,

  /**
   * Int array
   */
  COMPRESSED_INT_ARRAY: 73,

  /**
   * Long array
   */
  COMPRESSED_LONG_ARRAY: 74,

  /**
   * Array of one custom type
   */
  CUSTOM_ARRAY: 83,

  /**
   * Array of dictionaries
   */
  DICTIONARY_ARRAY: 84,

  /**
   * Array of hashtables
   */
  HASHTABLE_ARRAY: 85,

  /**
   * First type byte of a custom type with a code up to 100
   */
  CUSTOM_SLIM: 128,

  /**
   * Last type byte of a custom type with a code up to 100
   */
  CUSTOM_SLIM_LAST: 228,
} as const

/**
 * GpBinary 1.8, the compact protocol PUN 2 clients speak
 * @class
 */
export class Protocol18 extends BinaryProtocolAdapter {
  /**
   * Custom type codes below this go out in the slim form
   */
  private static readonly slimLimit: number = 100

  /**
   * Largest magnitude the 2 byte int and long forms carry
   */
  private static readonly smallLimit: number = 65_535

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
   * Short strings read before
   */
  private readonly names: NameTable

  /**
   * Sets the protocol's fixed properties
   */
  public constructor() {
    super()

    this.names = new NameTable()
    this.name = 'GpBinaryV18'
    this.version = [1, 8]
    this.endian = 'little'
  }

  /**
   * Reads the 1 byte parameter count
   * @param buffer bytes to read from
   */
  protected decodeParameterCount(buffer: ByteBuf): number {
    return buffer.readUint8()
  }

  /**
   * Writes the 1 byte parameter count
   * @param count number of parameters
   * @param buffer where it goes
   */
  protected encodeParameterCount(count: number, buffer: ByteBuf): void {
    if (count > 255) throw new EncoderError('Too many parameters')

    buffer.writeUint8(count)
  }

  /**
   * Reads a count or length as a compressed unsigned integer
   * @param buffer bytes to read from
   */
  protected decodeCount(buffer: ByteBuf): number {
    let result = 0
    for (let shift = 0; shift < 35; shift += 7) {
      const byte = buffer.readUint8()
      result |= (byte & 127) << shift
      if (byte < 128) break
    }

    return result >>> 0
  }

  /**
   * Reads the value a type code announces
   * @param code type code that was read
   * @param buffer bytes to read from
   */
  protected decodeCoded(code: number, buffer: ByteBuf): PhotonValue {
    if (code >= Code.CUSTOM_SLIM && code <= Code.CUSTOM_SLIM_LAST) {
      return PhotonValue.custom(
        code - Code.CUSTOM_SLIM,
        this.decodeBytes(buffer),
      )
    }

    switch (code) {
      case Code.NULL:
        return PhotonValue.null()
      case Code.BOOLEAN:
        return PhotonValue.bool(buffer.readUint8() > 0)
      case Code.BOOLEAN_FALSE:
        return PhotonValue.bool(false)
      case Code.BOOLEAN_TRUE:
        return PhotonValue.bool(true)
      case Code.BYTE:
        return PhotonValue.byte(buffer.readUint8())
      case Code.BYTE_ZERO:
        return PhotonValue.byte(0)
      case Code.SHORT:
        return PhotonValue.short(buffer.readInt16('little'))
      case Code.SHORT_ZERO:
        return PhotonValue.short(0)
      case Code.FLOAT:
        return PhotonValue.float(buffer.readFloat32('little'))
      case Code.FLOAT_ZERO:
        return PhotonValue.float(0)
      case Code.DOUBLE:
        return PhotonValue.double(buffer.readFloat64('little'))
      case Code.DOUBLE_ZERO:
        return PhotonValue.double(0)
      case Code.STRING:
        return PhotonValue.string(this.decodeString(buffer))
      case Code.BYTE_ARRAY:
        return PhotonValue.bytes(this.decodeBytes(buffer))
      case Code.CUSTOM:
        return PhotonValue.custom(buffer.readUint8(), this.decodeBytes(buffer))
      default:
        return this.decodeNumber(code, buffer)
    }
  }

  /**
   * Writes a value with its type code
   * @param value what to write
   * @param buffer where it goes
   */
  protected encodeValue(value: PhotonValue, buffer: ByteBuf): void {
    const data = value.data

    switch (value.shape.kind) {
      case Kind.NULL:
        buffer.writeUint8(Code.NULL)
        return
      case Kind.BOOL:
        buffer.writeUint8(
          data === true ? Code.BOOLEAN_TRUE : Code.BOOLEAN_FALSE,
        )
        return
      case Kind.BYTE:
        this.encodeTagged(Code.BYTE, Code.BYTE_ZERO, value, buffer)
        return
      case Kind.SHORT:
        this.encodeTagged(Code.SHORT, Code.SHORT_ZERO, value, buffer)
        return
      case Kind.INT:
        this.encodeInt(data as number, buffer)
        return
      case Kind.LONG:
        this.encodeLong(data as bigint, buffer)
        return
      case Kind.CUSTOM:
        this.encodeCustom(value.shape.code ?? 0, data as Uint8Array, buffer)
        return
      case Kind.ARRAY:
        this.encodeArray(
          value.shape,
          data as readonly PhotonData[],
          true,
          buffer,
        )
        return
      default:
        buffer.writeUint8(this.codeOf(value.shape))
        this.encodeBare(value.shape, data, buffer)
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
        buffer.writeInt16(data as number, 'little')
        return
      case Kind.INT:
        this.encodeCount(this.zigzag(data as number), buffer)
        return
      case Kind.LONG:
        this.encodeWide(this.zigzagWide(data as bigint), buffer)
        return
      case Kind.FLOAT:
        buffer.writeFloat32(data as number, 'little')
        return
      case Kind.DOUBLE:
        buffer.writeFloat64(data as number, 'little')
        return
      case Kind.STRING:
        this.encodeString(data as string, buffer)
        return
      case Kind.BYTES:
        this.encodeBytes(data as Uint8Array, buffer)
        return
      case Kind.CUSTOM:
        buffer.writeUint8(shape.code ?? 0)
        this.encodeBytes(data as Uint8Array, buffer)
        return
      default:
        this.encodeNested(shape, data, buffer)
    }
  }

  /**
   * Reads an int, a long or a container
   * @param code type code that was read
   * @param buffer bytes to read from
   */
  private decodeNumber(code: number, buffer: ByteBuf): PhotonValue {
    switch (code) {
      case Code.INT_ZERO:
        return PhotonValue.int(0)
      case Code.COMPRESSED_INT:
        return PhotonValue.int(this.decodeInt(buffer))
      case Code.INT1:
        return PhotonValue.int(buffer.readUint8())
      case Code.INT1_NEGATIVE:
        return PhotonValue.int(0 - buffer.readUint8())
      case Code.INT2:
        return PhotonValue.int(buffer.readUint16('little'))
      case Code.INT2_NEGATIVE:
        return PhotonValue.int(0 - buffer.readUint16('little'))
      case Code.LONG_ZERO:
        return PhotonValue.long(0)
      case Code.COMPRESSED_LONG:
        return PhotonValue.long(this.decodeLong(buffer))
      case Code.LONG1:
        return PhotonValue.long(buffer.readUint8())
      case Code.LONG1_NEGATIVE:
        return PhotonValue.long(0 - buffer.readUint8())
      case Code.LONG2:
        return PhotonValue.long(buffer.readUint16('little'))
      case Code.LONG2_NEGATIVE:
        return PhotonValue.long(0 - buffer.readUint16('little'))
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
      case Code.DICTIONARY:
        return PhotonValue.dictionary(
          this.decodeEntries(this.decodeHeader(buffer), buffer),
        )
      case Code.HASHTABLE:
        return PhotonValue.hashtable(this.decodeHashtable(buffer))
      case Code.OBJECT_ARRAY:
        return this.decodeObjects(buffer)
      case Code.ARRAY:
        return this.decodeArrays(buffer)
      case Code.BOOLEAN_ARRAY:
        return this.decodeBooleans(buffer)
      case Code.SHORT_ARRAY:
        return this.decodeItems(Code.SHORT, 2, buffer)
      case Code.FLOAT_ARRAY:
        return this.decodeItems(Code.FLOAT, 4, buffer)
      case Code.DOUBLE_ARRAY:
        return this.decodeItems(Code.DOUBLE, 8, buffer)
      case Code.STRING_ARRAY:
        return this.decodeItems(Code.STRING, 1, buffer)
      case Code.COMPRESSED_INT_ARRAY:
        return this.decodeItems(Code.COMPRESSED_INT, 1, buffer)
      case Code.COMPRESSED_LONG_ARRAY:
        return this.decodeItems(Code.COMPRESSED_LONG, 1, buffer)
      case Code.HASHTABLE_ARRAY:
        return this.decodeItems(Code.HASHTABLE, 1, buffer)
      case Code.CUSTOM_ARRAY:
        return this.decodeCustoms(buffer)
      case Code.DICTIONARY_ARRAY:
        return this.decodeDictionaries(buffer)
      default:
        throw new DecoderError('Type code is unknown')
    }
  }

  /**
   * Reads an int stored as a zigzag varint
   * @param buffer bytes to read from
   */
  private decodeInt(buffer: ByteBuf): number {
    const raw = this.decodeCount(buffer)

    return (raw >>> 1) ^ -(raw & 1)
  }

  /**
   * Reads a long stored as a zigzag varint
   * @param buffer bytes to read from
   */
  private decodeLong(buffer: ByteBuf): bigint {
    let raw = 0n
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const byte = buffer.readUint8()
      raw |= BigInt(byte & 127) << shift
      if (byte < 128) break
    }

    raw = BigInt.asUintN(64, raw)

    return BigInt.asIntN(64, (raw >> 1n) ^ -(raw & 1n))
  }

  /**
   * Reads a string with its length
   * @param buffer bytes to read from
   */
  private decodeString(buffer: ByteBuf): string {
    return this.names.read(this.size(this.decodeCount(buffer), buffer), buffer)
  }

  /**
   * Reads bytes with their length
   * @param buffer bytes to read from
   */
  private decodeBytes(buffer: ByteBuf): Uint8Array {
    return buffer.readBytes(this.size(this.decodeCount(buffer), buffer))
  }

  /**
   * Reads an object array
   * @param buffer bytes to read from
   */
  private decodeObjects(buffer: ByteBuf): PhotonValue {
    const count = this.size(this.decodeCount(buffer), buffer)

    const items: PhotonValue[] = []
    for (let index = 0; index < count; index++) {
      items.push(this.decodeValue(buffer))
    }

    return PhotonValue.objects(items)
  }

  /**
   * Reads an array whose items are arrays
   * @param buffer bytes to read from
   */
  private decodeArrays(buffer: ByteBuf): PhotonValue {
    const count = this.size(this.decodeCount(buffer), buffer)

    const items: PhotonData[] = []
    let element = Shape.unknown()
    for (let index = 0; index < count; index++) {
      const item = this.decodeValue(buffer)
      if (item.kind !== Kind.ARRAY && item.kind !== Kind.BYTES) {
        throw new DecoderError('Array item is not an array')
      }

      element = this.fit(element, item.shape)
      items.push(item.data)
    }

    if (element.kind === Kind.UNKNOWN) element = Shape.array(element)

    return PhotonValue.array(element, items)
  }

  /**
   * Reads a bit packed bool array
   * @param buffer bytes to read from
   */
  private decodeBooleans(buffer: ByteBuf): PhotonValue {
    const count = this.decodeCount(buffer)
    const packed = buffer.readBytes(this.size(Math.ceil(count / 8), buffer))

    const items: boolean[] = []
    for (let index = 0; index < count; index++) {
      items.push((((packed[index >> 3] ?? 0) >> (index & 7)) & 1) === 1)
    }

    return PhotonValue.array(Shape.bool(), items)
  }

  /**
   * Reads array items that all go by one type code
   * @param code type code of every item
   * @param least fewest bytes one item takes
   * @param buffer bytes to read from
   */
  private decodeItems(
    code: number,
    least: number,
    buffer: ByteBuf,
  ): PhotonValue {
    const count = this.size(this.decodeCount(buffer), buffer, least)

    const items: PhotonData[] = []
    for (let index = 0; index < count; index++) {
      items.push(this.decodeCoded(code, buffer).data)
    }

    return PhotonValue.array(this.shapeOf(code), items)
  }

  /**
   * Reads an array of one custom type
   * @param buffer bytes to read from
   */
  private decodeCustoms(buffer: ByteBuf): PhotonValue {
    const count = this.size(this.decodeCount(buffer), buffer)
    const code = buffer.readUint8()

    const items: Uint8Array[] = []
    for (let index = 0; index < count; index++) {
      items.push(this.decodeBytes(buffer))
    }

    return PhotonValue.array(Shape.custom(code), items)
  }

  /**
   * Reads an array of dictionaries
   * @param buffer bytes to read from
   */
  private decodeDictionaries(buffer: ByteBuf): PhotonValue {
    const header = this.decodeHeader(buffer)
    const count = this.size(this.decodeCount(buffer), buffer)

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
   * Reads a hashtable and drops entries with a null key
   * @param buffer bytes to read from
   */
  private decodeHashtable(buffer: ByteBuf): PhotonHashtable {
    const table = PhotonHashtable.of()

    const count = this.size(this.decodeCount(buffer), buffer, 2)
    for (let index = 0; index < count; index++) {
      const key = this.decodeValue(buffer)
      const value = this.decodeValue(buffer)
      if (key.kind !== Kind.NULL) table.set(key, value)
    }

    return table
  }

  /**
   * Reads the key and value types a dictionary declares
   * @param buffer bytes to read from
   */
  private decodeHeader(buffer: ByteBuf): DictionaryHeader {
    const keyCode = buffer.readUint8()
    const valueCode = buffer.readUint8()

    return {
      keyCode,
      valueCode: valueCode === Code.ARRAY ? Code.UNKNOWN : valueCode,
      key: this.keyShape(keyCode),
      value: this.valueShape(valueCode, buffer),
    }
  }

  /**
   * The declared key type behind a header's first type code
   * @param code type code from the header
   */
  private keyShape(code: number): Shape {
    if (code === Code.UNKNOWN) return Shape.any()

    const shape = this.shapeOf(code)

    switch (shape.kind) {
      case Kind.BOOL:
      case Kind.BYTE:
      case Kind.SHORT:
      case Kind.INT:
      case Kind.LONG:
      case Kind.FLOAT:
      case Kind.DOUBLE:
      case Kind.STRING:
        return shape
      default:
        throw new DecoderError('Dictionary key type is unsupported')
    }
  }

  /**
   * The declared value type behind a header's second type code
   * @param code type code from the header
   * @param buffer bytes the rest of the type comes from
   */
  private valueShape(code: number, buffer: ByteBuf): Shape {
    if (code === Code.UNKNOWN) return Shape.any()
    if (code === Code.ARRAY) return this.arrayShape(buffer)
    if (code !== Code.DICTIONARY) return this.shapeOf(code)

    this.descend()

    const nested = this.decodeHeader(buffer)
    this.ascend()

    return Shape.dictionary(nested.key, nested.value)
  }

  /**
   * The array of arrays type a dictionary declares for its values
   * @param buffer bytes the rest of the type comes from
   */
  private arrayShape(buffer: ByteBuf): Shape {
    this.descend()

    const code = buffer.readUint8()
    const inner =
      code === Code.ARRAY ? this.arrayShape(buffer) : this.shapeOf(code)
    if (inner.kind !== Kind.ARRAY && inner.kind !== Kind.BYTES) {
      throw new DecoderError('Dictionary value type is unsupported')
    }

    this.ascend()

    return Shape.array(inner)
  }

  /**
   * The type a type code stands for
   * @param code type code of an array element or dictionary side
   */
  private shapeOf(code: number): Shape {
    switch (code) {
      case Code.BOOLEAN:
      case Code.BOOLEAN_FALSE:
      case Code.BOOLEAN_TRUE:
        return Shape.bool()
      case Code.BYTE:
      case Code.BYTE_ZERO:
        return Shape.byte()
      case Code.SHORT:
      case Code.SHORT_ZERO:
        return Shape.short()
      case Code.FLOAT:
      case Code.FLOAT_ZERO:
        return Shape.float()
      case Code.DOUBLE:
      case Code.DOUBLE_ZERO:
        return Shape.double()
      case Code.STRING:
        return Shape.string()
      case Code.COMPRESSED_INT:
      case Code.INT1:
      case Code.INT1_NEGATIVE:
      case Code.INT2:
      case Code.INT2_NEGATIVE:
      case Code.INT_ZERO:
        return Shape.int()
      case Code.COMPRESSED_LONG:
      case Code.LONG1:
      case Code.LONG1_NEGATIVE:
      case Code.LONG2:
      case Code.LONG2_NEGATIVE:
      case Code.LONG_ZERO:
        return Shape.long()
      default:
        return this.containerShapeOf(code)
    }
  }

  /**
   * The container or message type a type code stands for
   * @param code type code of an array element or dictionary side
   */
  private containerShapeOf(code: number): Shape {
    switch (code) {
      case Code.HASHTABLE:
        return Shape.hashtable()
      case Code.OBJECT_ARRAY:
        return Shape.array(Shape.any())
      case Code.REQUEST:
        return Shape.request()
      case Code.RESPONSE:
        return Shape.response()
      case Code.EVENT:
        return Shape.event()
      case Code.BYTE_ARRAY:
        return Shape.bytes()
      case Code.BOOLEAN_ARRAY:
        return Shape.array(Shape.bool())
      case Code.SHORT_ARRAY:
        return Shape.array(Shape.short())
      case Code.FLOAT_ARRAY:
        return Shape.array(Shape.float())
      case Code.DOUBLE_ARRAY:
        return Shape.array(Shape.double())
      case Code.STRING_ARRAY:
        return Shape.array(Shape.string())
      case Code.COMPRESSED_INT_ARRAY:
        return Shape.array(Shape.int())
      case Code.COMPRESSED_LONG_ARRAY:
        return Shape.array(Shape.long())
      case Code.HASHTABLE_ARRAY:
        return Shape.array(Shape.hashtable())
      default:
        throw new DecoderError('Dictionary type is unsupported')
    }
  }

  /**
   * The fixed type code of a value's type
   * @param shape the value's type
   */
  private codeOf(shape: Shape): number {
    switch (shape.kind) {
      case Kind.BOOL:
        return Code.BOOLEAN
      case Kind.BYTE:
        return Code.BYTE
      case Kind.SHORT:
        return Code.SHORT
      case Kind.INT:
        return Code.COMPRESSED_INT
      case Kind.LONG:
        return Code.COMPRESSED_LONG
      case Kind.FLOAT:
        return Code.FLOAT
      case Kind.DOUBLE:
        return Code.DOUBLE
      case Kind.STRING:
        return Code.STRING
      case Kind.BYTES:
        return Code.BYTE_ARRAY
      case Kind.HASHTABLE:
        return Code.HASHTABLE
      case Kind.DICTIONARY:
        return Code.DICTIONARY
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
   * Writes a byte or short under its zero code or its plain code
   * @param code type code for a value that isn't zero
   * @param zero type code that stands for zero
   * @param value what to write
   * @param buffer where it goes
   */
  private encodeTagged(
    code: number,
    zero: number,
    value: PhotonValue,
    buffer: ByteBuf,
  ): void {
    if (value.data === 0) {
      buffer.writeUint8(zero)
      return
    }

    buffer.writeUint8(code)
    this.encodeBare(value.shape, value.data, buffer)
  }

  /**
   * Writes an int in the shortest form that holds it
   * @param value what to write
   * @param buffer where it goes
   */
  private encodeInt(value: number, buffer: ByteBuf): void {
    if (this.encodeSmall(value, Code.INT_ZERO, Code.INT1, buffer)) return

    buffer.writeUint8(Code.COMPRESSED_INT)
    this.encodeCount(this.zigzag(value), buffer)
  }

  /**
   * Writes a long in the shortest form that holds it
   * @param value what to write
   * @param buffer where it goes
   */
  private encodeLong(value: bigint, buffer: ByteBuf): void {
    const small = Number(BigInt.asIntN(32, value))
    if (
      BigInt(small) === value &&
      this.encodeSmall(small, Code.LONG_ZERO, Code.LONG1, buffer)
    ) {
      return
    }

    buffer.writeUint8(Code.COMPRESSED_LONG)
    this.encodeWide(this.zigzagWide(value), buffer)
  }

  /**
   * Writes a number in a 1 or 2 byte form and says whether it fitted
   * @param value what to write
   * @param zero type code that stands for zero
   * @param first type code of the 1 byte positive form
   * @param buffer where it goes
   */
  private encodeSmall(
    value: number,
    zero: number,
    first: number,
    buffer: ByteBuf,
  ): boolean {
    const size = Math.abs(value)
    if (size > Protocol18.smallLimit) return false

    if (size === 0) {
      buffer.writeUint8(zero)
      return true
    }

    const sign = value < 0 ? 1 : 0
    if (size <= 255) {
      buffer.writeUint8(first + sign).writeUint8(size)
      return true
    }

    buffer.writeUint8(first + 2 + sign).writeUint16(size, 'little')
    return true
  }

  /**
   * Writes a custom value in the slim or the full form
   * @param code what the type was registered under
   * @param payload bytes its serialiser produced
   * @param buffer where it goes
   */
  private encodeCustom(
    code: number,
    payload: Uint8Array,
    buffer: ByteBuf,
  ): void {
    if (code < Protocol18.slimLimit) {
      buffer.writeUint8(Code.CUSTOM_SLIM + code)
    } else {
      buffer.writeUint8(Code.CUSTOM).writeUint8(code)
    }

    this.encodeBytes(payload, buffer)
  }

  /**
   * An int in zigzag form
   * @param value signed 32 bit integer
   */
  private zigzag(value: number): number {
    return ((value << 1) ^ (value >> 31)) >>> 0
  }

  /**
   * A long in zigzag form
   * @param value signed 64 bit integer
   */
  private zigzagWide(value: bigint): bigint {
    return BigInt.asUintN(64, (value << 1n) ^ (value >> 63n))
  }

  /**
   * Writes a compressed unsigned integer of up to 32 bits
   * @param value unsigned 32 bit integer
   * @param buffer where it goes
   */
  private encodeCount(value: number, buffer: ByteBuf): void {
    let rest = value >>> 0
    while (rest > 127) {
      buffer.writeUint8((rest & 127) | 128)
      rest >>>= 7
    }

    buffer.writeUint8(rest)
  }

  /**
   * Writes a compressed unsigned integer of up to 64 bits
   * @param value unsigned 64 bit integer
   * @param buffer where it goes
   */
  private encodeWide(value: bigint, buffer: ByteBuf): void {
    let rest = value
    while (rest > 127n) {
      buffer.writeUint8(Number(rest & 127n) | 128)
      rest >>= 7n
    }

    buffer.writeUint8(Number(rest))
  }

  /**
   * Writes a string with its length
   * @param text what to write
   * @param buffer where it goes
   */
  private encodeString(text: string, buffer: ByteBuf): void {
    this.encodeCount(Buffer.byteLength(text), buffer)
    buffer.writeString(text)
  }

  /**
   * Writes bytes with their length
   * @param bytes what to write
   * @param buffer where it goes
   */
  private encodeBytes(bytes: Uint8Array, buffer: ByteBuf): void {
    this.encodeCount(bytes.length, buffer)
    buffer.writeBytes(bytes)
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
        this.encodeArray(shape, data as readonly PhotonData[], false, buffer)
        return
      case Kind.HASHTABLE:
        this.encodeHashtable(data as PhotonHashtable, buffer)
        return
      case Kind.DICTIONARY:
        this.encodeHeader(shape, buffer)
        this.encodeEntries(data as PhotonDictionary, buffer)
        return
      default:
        this.encodeMessage(data, buffer)
    }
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
   * Writes an array in the form its element type calls for
   * @param shape the array's type
   * @param items what it holds
   * @param typed whether the type code goes out too
   * @param buffer where it goes
   */
  private encodeArray(
    shape: Shape,
    items: readonly PhotonData[],
    typed: boolean,
    buffer: ByteBuf,
  ): void {
    const element = shape.element ?? Shape.unknown()

    switch (element.kind) {
      case Kind.UNKNOWN:
        throw new EncoderError('Array type is unknown')
      case Kind.BYTE:
      case Kind.NULL:
        throw new EncoderError('Array type is unsupported')
      case Kind.ARRAY:
      case Kind.BYTES:
        this.encodeTyped(Code.ARRAY, element, items, buffer)
        return
      case Kind.DICTIONARY:
        this.encodeDictionaries(element, items, buffer)
        return
      case Kind.ANY:
      case Kind.REQUEST:
      case Kind.RESPONSE:
      case Kind.EVENT:
        if (typed) buffer.writeUint8(Code.OBJECT_ARRAY)
        break
      case Kind.CUSTOM:
        if (typed) buffer.writeUint8(Code.CUSTOM_ARRAY)
        break
      default:
        if (typed) buffer.writeUint8(Code.ARRAY | this.codeOf(element))
    }

    this.encodeItems(element, items, buffer)
  }

  /**
   * Writes an array's count and items, without its type code
   * @param element what every item is
   * @param items what the array holds
   * @param buffer where it goes
   */
  private encodeItems(
    element: Shape,
    items: readonly PhotonData[],
    buffer: ByteBuf,
  ): void {
    this.encodeCount(items.length, buffer)

    if (element.kind === Kind.BOOL) {
      this.encodeBooleans(items, buffer)
      return
    }

    if (element.kind === Kind.CUSTOM) buffer.writeUint8(element.code ?? 0)

    for (const item of items) {
      this.encodeItem(element, item, buffer)
    }
  }

  /**
   * Writes one array item
   * @param element what every item is
   * @param item what to write
   * @param buffer where it goes
   */
  private encodeItem(element: Shape, item: PhotonData, buffer: ByteBuf): void {
    switch (element.kind) {
      case Kind.CUSTOM:
        this.encodeBytes(item as Uint8Array, buffer)
        return
      case Kind.REQUEST:
      case Kind.RESPONSE:
      case Kind.EVENT:
        this.encodeValue(this.wrap(element, item), buffer)
        return
      default:
        this.encodeBare(element, item, buffer)
    }
  }

  /**
   * Writes an array whose items each carry their own type code
   * @param code type code of the array
   * @param element what every item is
   * @param items what the array holds
   * @param buffer where it goes
   */
  private encodeTyped(
    code: number,
    element: Shape,
    items: readonly PhotonData[],
    buffer: ByteBuf,
  ): void {
    buffer.writeUint8(code)
    this.encodeCount(items.length, buffer)

    for (const item of items) {
      this.encodeValue(this.wrap(element, item), buffer)
    }
  }

  /**
   * Writes bools packed 8 to a byte, lowest bit first
   * @param items the bools
   * @param buffer where it goes
   */
  private encodeBooleans(items: readonly PhotonData[], buffer: ByteBuf): void {
    const packed = new Uint8Array(Math.ceil(items.length / 8))
    for (const [index, item] of items.entries()) {
      if (item === true) {
        packed[index >> 3] = (packed[index >> 3] ?? 0) | (1 << (index & 7))
      }
    }

    buffer.writeBytes(packed)
  }

  /**
   * Writes an array of dictionaries with its type code
   * @param element dictionary type of every item
   * @param items the dictionaries
   * @param buffer where it goes
   */
  private encodeDictionaries(
    element: Shape,
    items: readonly PhotonData[],
    buffer: ByteBuf,
  ): void {
    buffer.writeUint8(Code.DICTIONARY_ARRAY)
    this.encodeHeader(element, buffer)
    this.encodeCount(items.length, buffer)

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
   * @param shape the dictionary's type
   * @param buffer where it goes
   */
  private encodeHeader(shape: Shape, buffer: ByteBuf): void {
    buffer.writeUint8(this.keyCode(shape.key ?? Shape.any()))

    for (const code of this.valueCodes(shape.value ?? Shape.any())) {
      buffer.writeUint8(code)
    }
  }

  /**
   * The header code for the key side, or zero
   * @param key declared type of the keys
   */
  private keyCode(key: Shape): number {
    switch (key.kind) {
      case Kind.BYTE:
      case Kind.SHORT:
      case Kind.INT:
      case Kind.LONG:
      case Kind.FLOAT:
      case Kind.DOUBLE:
      case Kind.STRING:
        return this.codeOf(key)
      default:
        return Code.UNKNOWN
    }
  }

  /**
   * The header codes for the value side
   * @param value declared type of the values
   */
  private valueCodes(value: Shape): readonly number[] {
    switch (value.kind) {
      case Kind.BOOL:
      case Kind.BYTE:
      case Kind.SHORT:
      case Kind.INT:
      case Kind.LONG:
      case Kind.FLOAT:
      case Kind.DOUBLE:
      case Kind.STRING:
      case Kind.BYTES:
      case Kind.HASHTABLE:
      case Kind.REQUEST:
      case Kind.RESPONSE:
      case Kind.EVENT:
        return [this.codeOf(value)]
      case Kind.DICTIONARY:
        return [
          Code.DICTIONARY,
          this.keyCode(value.key ?? Shape.any()),
          ...this.valueCodes(value.value ?? Shape.any()),
        ]
      case Kind.ARRAY:
        return this.arrayCodes(value) ?? [Code.UNKNOWN]
      default:
        return [Code.UNKNOWN]
    }
  }

  /**
   * The header codes for an array value type, or null
   * @param shape the array's type
   */
  private arrayCodes(shape: Shape): readonly number[] | null {
    const element = shape.element ?? Shape.unknown()

    switch (element.kind) {
      case Kind.ANY:
        return [Code.OBJECT_ARRAY]
      case Kind.BOOL:
      case Kind.SHORT:
      case Kind.INT:
      case Kind.LONG:
      case Kind.FLOAT:
      case Kind.DOUBLE:
      case Kind.STRING:
      case Kind.HASHTABLE:
        return [Code.ARRAY | this.codeOf(element)]
      case Kind.BYTES:
        return [Code.ARRAY, Code.BYTE_ARRAY]
      case Kind.ARRAY:
        return this.nestedCodes(element)
      default:
        return null
    }
  }

  /**
   * The header codes for an array of arrays value type, or null
   * @param element the inner array's type
   */
  private nestedCodes(element: Shape): readonly number[] | null {
    const inner = this.arrayCodes(element)

    return inner === null ? null : [Code.ARRAY, ...inner]
  }

  /**
   * Writes a dictionary's count and entries
   * @param dictionary what to write
   * @param buffer where it goes
   */
  private encodeEntries(dictionary: PhotonDictionary, buffer: ByteBuf): void {
    const typedKeys = this.keyCode(dictionary.key) === Code.UNKNOWN
    const first = this.valueCodes(dictionary.value)[0]
    const typedValues = first === Code.UNKNOWN || first === Code.ARRAY
    this.encodeCount(dictionary.size, buffer)

    for (const [key, value] of dictionary.entries()) {
      this.encodeSide(dictionary.key, key, typedKeys, buffer)
      this.encodeSide(dictionary.value, value, typedValues, buffer)
    }
  }
}
