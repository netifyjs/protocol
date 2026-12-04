import { ByteBuf, DecoderError, EncoderError } from '@netifyjs/netify'

import { NameTable } from '../../../../names/index.ts'
import { SfsArray } from '../array/index.ts'
import type { SfsData, SfsEntry } from '../entry/index.ts'
import { SfsObject } from '../object/index.ts'
import { DataType, type DataTypeId } from '../type/index.ts'

/**
 * Turns objects and arrays into SmartFoxServer's binary form and back
 * @class
 */
export class SfsSerializer {
  /**
   * Most bytes a short text or key list can declare
   */
  private static readonly limit: number = 32_767

  /**
   * Most bytes an object key can take
   */
  private static readonly keyLimit: number = 255

  /**
   * Highest wire id that exists
   */
  private static readonly lastType: number = DataType.TEXT

  /**
   * Short strings read before
   */
  private readonly names: NameTable

  /**
   * Starts with no strings kept
   */
  public constructor() {
    this.names = new NameTable()
  }

  /**
   * An object as bytes
   * @param object what to write
   */
  public encode(object: SfsObject): Uint8Array {
    const buffer = ByteBuf.allocate(256)
    this.writeObject(object, buffer)

    return buffer.array.subarray(
      buffer.arrayOffset + buffer.readerIndex,
      buffer.arrayOffset + buffer.writerIndex,
    )
  }

  /**
   * The object a buffer starts with
   * @param buffer bytes that begin with an object's type byte
   */
  public decode(buffer: ByteBuf): SfsObject {
    if (buffer.readableBytes < 3) throw new DecoderError('Object is too short')
    if (buffer.readUint8() !== DataType.SFS_OBJECT) {
      throw new DecoderError('Object is expected')
    }

    return this.readObject(buffer)
  }

  /**
   * Writes an object with its type byte
   * @param object what to write
   * @param buffer where it goes
   */
  public writeObject(object: SfsObject, buffer: ByteBuf): void {
    if (object.size > SfsSerializer.limit) {
      throw new EncoderError('Object has too many keys')
    }

    buffer.writeUint8(DataType.SFS_OBJECT).writeInt16(object.size)
    for (let at = 0; at < object.size; at++) {
      const key = object.keyAt(at)
      const entry = object.entryAt(at)
      if (key === null || entry === null) continue

      this.writeString(key, buffer, SfsSerializer.keyLimit)
      this.writeEntry(entry, buffer)
    }
  }

  /**
   * Writes an array with its type byte
   * @param array what to write
   * @param buffer where it goes
   */
  private writeArray(array: SfsArray, buffer: ByteBuf): void {
    if (array.size > SfsSerializer.limit) {
      throw new EncoderError('Array has too many values')
    }

    buffer.writeUint8(DataType.SFS_ARRAY).writeInt16(array.size)
    for (const entry of array.entries()) {
      this.writeEntry(entry, buffer)
    }
  }

  /**
   * Writes one value with its type byte
   * @param entry the value and its wire type
   * @param buffer where it goes
   */
  private writeEntry(entry: SfsEntry, buffer: ByteBuf): void {
    const value = entry.value

    switch (entry.type) {
      case DataType.SFS_OBJECT:
      case DataType.CLASS:
        this.writeObject(value as SfsObject, buffer)
        return
      case DataType.SFS_ARRAY:
        this.writeArray(value as SfsArray, buffer)
        return
      default:
        buffer.writeUint8(entry.type)
        this.writePlain(entry.type, value, buffer)
    }
  }

  /**
   * Writes a value that isn't a nested object or array
   * @param type its wire id
   * @param value what to write
   * @param buffer where it goes
   */
  private writePlain(type: DataTypeId, value: SfsData, buffer: ByteBuf): void {
    switch (type) {
      case DataType.NULL:
        return
      case DataType.BOOL:
        buffer.writeUint8(value === true ? 1 : 0)
        return
      case DataType.BYTE:
        buffer.writeUint8((value as number) & 0xff)
        return
      case DataType.SHORT:
        buffer.writeInt16(value as number)
        return
      case DataType.INT:
        buffer.writeInt32(value as number)
        return
      case DataType.LONG:
        buffer.writeInt64(BigInt(value as bigint | number))
        return
      case DataType.FLOAT:
        buffer.writeFloat32(value as number)
        return
      case DataType.DOUBLE:
        buffer.writeFloat64(value as number)
        return
      case DataType.UTF_STRING:
        this.writeString(value as string, buffer, SfsSerializer.limit)
        return
      case DataType.TEXT:
        this.writeText(value as string, buffer)
        return
      case DataType.BYTE_ARRAY:
        buffer.writeInt32((value as Uint8Array).length)
        buffer.writeBytes(value as Uint8Array)
        return
      default:
        this.writeList(type, value, buffer)
    }
  }

  /**
   * Writes a typed list with its 2 byte count
   * @param type its wire id
   * @param value the list
   * @param buffer where it goes
   */
  private writeList(type: DataTypeId, value: SfsData, buffer: ByteBuf): void {
    const list = value as readonly (boolean | number | bigint | string)[]
    if (list.length > SfsSerializer.limit) {
      throw new EncoderError('List has too many values')
    }

    buffer.writeInt16(list.length)
    for (const item of list) {
      switch (type) {
        case DataType.BOOL_ARRAY:
          buffer.writeUint8(item === true ? 1 : 0)
          break
        case DataType.SHORT_ARRAY:
          buffer.writeInt16(item as number)
          break
        case DataType.INT_ARRAY:
          buffer.writeInt32(item as number)
          break
        case DataType.LONG_ARRAY:
          buffer.writeInt64(BigInt(item))
          break
        case DataType.FLOAT_ARRAY:
          buffer.writeFloat32(item as number)
          break
        case DataType.DOUBLE_ARRAY:
          buffer.writeFloat64(item as number)
          break
        case DataType.UTF_STRING_ARRAY:
          this.writeString(item as string, buffer, SfsSerializer.limit)
          break
        default:
          throw new EncoderError('Data type is unknown')
      }
    }
  }

  /**
   * Writes a text with a 2 byte length
   * @param text what to write
   * @param buffer where it goes
   * @param limit most bytes it may take
   */
  private writeString(text: string, buffer: ByteBuf, limit: number): void {
    const at = buffer.writerIndex
    buffer.writeInt16(0)

    const size = buffer.writeString(text)
    if (size > limit) throw new EncoderError('Text is too long')

    buffer.setUint16(at, size)
  }

  /**
   * Writes a text with a 4 byte length
   * @param text what to write
   * @param buffer where it goes
   */
  private writeText(text: string, buffer: ByteBuf): void {
    const at = buffer.writerIndex
    buffer.writeInt32(0)

    buffer.setInt32(at, buffer.writeString(text))
  }

  /**
   * Reads an object after its type byte
   * @param buffer where it comes from
   */
  private readObject(buffer: ByteBuf): SfsObject {
    const object = SfsObject.of()

    const count = this.count(buffer.readInt16())
    for (let index = 0; index < count; index++) {
      const size = buffer.readUint16()
      if (size > SfsSerializer.keyLimit) {
        throw new DecoderError('Object key is too long')
      }

      const key = this.names.read(size, buffer)
      const type = this.type(buffer.readUint8())
      object.put(key, type, this.readValue(type, buffer))
    }

    return object
  }

  /**
   * Reads an array after its type byte
   * @param buffer where it comes from
   */
  private readArray(buffer: ByteBuf): SfsArray {
    const array = SfsArray.of()

    const count = this.count(buffer.readInt16())
    for (let index = 0; index < count; index++) {
      const type = this.type(buffer.readUint8())
      array.add(type, this.readValue(type, buffer))
    }

    return array
  }

  /**
   * Reads one value after its type byte
   * @param type its wire id
   * @param buffer where it comes from
   */
  private readValue(type: DataTypeId, buffer: ByteBuf): SfsData {
    switch (type) {
      case DataType.NULL:
        return null
      case DataType.BOOL:
        return this.bool(buffer.readUint8())
      case DataType.BYTE:
        return buffer.readInt8()
      case DataType.SHORT:
        return buffer.readInt16()
      case DataType.INT:
        return buffer.readInt32()
      case DataType.LONG:
        return buffer.readInt64()
      case DataType.FLOAT:
        return buffer.readFloat32()
      case DataType.DOUBLE:
        return buffer.readFloat64()
      case DataType.UTF_STRING:
        return this.names.read(buffer.readUint16(), buffer)
      case DataType.TEXT:
        return buffer.readString(this.count(buffer.readInt32()))
      case DataType.BYTE_ARRAY:
        return buffer.readBytes(this.count(buffer.readInt32()))
      case DataType.SFS_ARRAY:
        return this.readArray(buffer)
      case DataType.SFS_OBJECT:
      case DataType.CLASS:
        return this.readObject(buffer)
      default:
        return this.readList(type, buffer)
    }
  }

  /**
   * Reads a typed list after its type byte
   * @param type its wire id
   * @param buffer where it comes from
   */
  private readList(type: DataTypeId, buffer: ByteBuf): SfsData {
    const count = this.count(buffer.readInt16())

    switch (type) {
      case DataType.BOOL_ARRAY:
        return Array.from<unknown, boolean>({ length: count }, (): boolean =>
          this.bool(buffer.readUint8()),
        )
      case DataType.SHORT_ARRAY:
        return Array.from<unknown, number>({ length: count }, (): number =>
          buffer.readInt16(),
        )
      case DataType.INT_ARRAY:
        return Array.from<unknown, number>({ length: count }, (): number =>
          buffer.readInt32(),
        )
      case DataType.LONG_ARRAY:
        return Array.from<unknown, bigint>({ length: count }, (): bigint =>
          buffer.readInt64(),
        )
      case DataType.FLOAT_ARRAY:
        return Array.from<unknown, number>({ length: count }, (): number =>
          buffer.readFloat32(),
        )
      case DataType.DOUBLE_ARRAY:
        return Array.from<unknown, number>({ length: count }, (): number =>
          buffer.readFloat64(),
        )
      case DataType.UTF_STRING_ARRAY:
        return Array.from<unknown, string>({ length: count }, (): string =>
          buffer.readString(buffer.readUint16()),
        )
      default:
        throw new DecoderError('Data type is unknown')
    }
  }

  /**
   * A count that isn't negative
   * @param value what the wire said
   */
  private count(value: number): number {
    if (value < 0) throw new DecoderError('Size is negative')

    return value
  }

  /**
   * A boolean from its byte
   * @param value what the wire said
   */
  private bool(value: number): boolean {
    if (value > 1) throw new DecoderError('Boolean is invalid')

    return value === 1
  }

  /**
   * A wire id that exists
   * @param value what the wire said
   */
  private type(value: number): DataTypeId {
    if (value > SfsSerializer.lastType) {
      throw new DecoderError('Data type is unknown')
    }

    return value as DataTypeId
  }
}
