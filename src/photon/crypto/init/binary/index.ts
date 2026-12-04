/**
 * Bits of the flags field in a version 3 init
 */
export const InitFlag = {
  /**
   * The client has a datagram encryptor
   */
  ENCRYPTION: 1,

  /**
   * The server address is IPv6
   */
  IPV6: 2,

  /**
   * The client is a release build
   */
  RELEASE_SDK: 4,
} as const

/**
 * What a client fills in for a version 3 init
 */
export type BinaryInitFields = {
  /**
   * Bits from the init flags
   */
  readonly flags: number

  /**
   * 16 or 18, the serialisation protocol
   */
  readonly protocol: number

  /**
   * Four bytes of the client library version
   */
  readonly version: Uint8Array

  /**
   * Shifted id of the client SDK
   */
  readonly sdk: number

  /**
   * Id of the game
   */
  readonly application: string

  /**
   * Binary token, or null
   */
  readonly token: Uint8Array | null

  /**
   * Serialised parameter table that ends the block
   */
  readonly parameters: Uint8Array
}

/**
 * The binary init request of version 3
 * @class
 */
export class BinaryInit {
  /**
   * First byte of the block
   */
  public static readonly MAGIC: number = 0xf5

  /**
   * Key of the custom init object in the parameter table
   */
  public static readonly CUSTOM_OBJECT: number = 0

  /**
   * Key reserved for platform details in the parameter table
   */
  public static readonly EXTRA_PLATFORM_PARAMS: number = 1

  /**
   * Bytes in front of the application id
   */
  private static readonly FIXED_SIZE: number = 11

  /**
   * Application id a client sends in place of an empty one
   */
  private static readonly DEFAULT_APPLICATION: string = 'Master'

  /**
   * Bits from the init flags
   */
  public readonly flags: number

  /**
   * 16 or 18, the serialisation protocol
   */
  public readonly protocol: number

  /**
   * Four bytes of the client library version
   */
  public readonly version: Uint8Array

  /**
   * Shifted id of the client SDK
   */
  public readonly sdk: number

  /**
   * Id of the game
   */
  public readonly application: string

  /**
   * Binary token, or null
   */
  public readonly token: Uint8Array | null

  /**
   * Serialised parameter table that ends the block
   */
  public readonly parameters: Uint8Array

  /**
   * @param fields every part of the block
   */
  private constructor(fields: BinaryInitFields) {
    this.flags = fields.flags
    this.protocol = fields.protocol
    this.version = fields.version
    this.sdk = fields.sdk
    this.application = fields.application
    this.token = fields.token
    this.parameters = fields.parameters
  }

  /**
   * Whether an init block starts like this format
   * @param bytes the init as the transport delivered it
   */
  public static matches(bytes: Uint8Array): boolean {
    return bytes[0] === BinaryInit.MAGIC
  }

  /**
   * The init a client sends
   * @param fields what the client fills in
   */
  public static of(fields: BinaryInitFields): BinaryInit {
    const reason = BinaryInit.refusal(fields)
    if (reason !== null) throw new Error(reason)

    return new BinaryInit({
      ...fields,
      application:
        fields.application === ''
          ? BinaryInit.DEFAULT_APPLICATION
          : fields.application,
    })
  }

  /**
   * Reads an init block
   * @param bytes the init as the transport delivered it
   */
  public static parse(bytes: Uint8Array): BinaryInit {
    const block = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length)
    if (block.length < BinaryInit.FIXED_SIZE) {
      throw new Error('Init is cut short')
    }

    if (block[0] !== BinaryInit.MAGIC) throw new Error('Init magic is wrong')

    const tokenAt = BinaryInit.FIXED_SIZE + block.readUInt8(10)
    if (block.length < tokenAt + 2) throw new Error('Init is cut short')

    const tokenSize = block.readUInt16BE(tokenAt)
    const parametersAt = tokenAt + 2 + tokenSize
    if (block.length < parametersAt) throw new Error('Init is cut short')

    const fields: BinaryInitFields = {
      flags: block.readUInt16BE(1),
      protocol: block.readUInt8(3),
      version: bytes.subarray(4, 8),
      sdk: block.readUInt8(8),
      application: block.toString('utf8', BinaryInit.FIXED_SIZE, tokenAt),
      token: tokenSize === 0 ? null : bytes.subarray(tokenAt + 2, parametersAt),
      parameters: bytes.subarray(parametersAt),
    }

    const reason = BinaryInit.refusal(fields)
    if (reason !== null) throw new Error(reason)

    return new BinaryInit(fields)
  }

  /**
   * Why some fields can't make a block, or null
   * @param fields every part of the block
   */
  private static refusal(fields: BinaryInitFields): string | null {
    if (fields.protocol !== 16 && fields.protocol !== 18) {
      return 'Protocol version is unknown'
    }

    if (fields.version.length !== 4) return 'Client version is the wrong length'
    if (Buffer.byteLength(fields.application) > 255) return 'AppId is too long'
    if ((fields.token?.length ?? 0) > 0xffff) return 'Token is too long'

    return null
  }

  /**
   * Whether the client announced a datagram encryptor
   */
  public encrypted(): boolean {
    return (this.flags & InitFlag.ENCRYPTION) !== 0
  }

  /**
   * Whether the client reached the server over IPv6
   */
  public ipv6(): boolean {
    return (this.flags & InitFlag.IPV6) !== 0
  }

  /**
   * The block as it goes on the wire
   */
  public bytes(): Uint8Array {
    const application = Buffer.from(this.application)
    const token = this.token ?? new Uint8Array(0)

    const head = Buffer.alloc(BinaryInit.FIXED_SIZE)
    head.writeUInt8(BinaryInit.MAGIC, 0)
    head.writeUInt16BE(this.flags, 1)
    head.writeUInt8(this.protocol, 3)
    head.set(this.version, 4)
    head.writeUInt8(this.sdk, 8)
    head.writeUInt8(application.length, 10)

    const size = Buffer.alloc(2)
    size.writeUInt16BE(token.length)

    return Buffer.concat([head, application, size, token, this.parameters])
  }
}
