/**
 * What a client fills in for the 41 byte init
 */
export type ClassicInitFields = {
  /**
   * Major version of the serialisation protocol
   */
  readonly major: number

  /**
   * Minor version of the serialisation protocol
   */
  readonly minor: number

  /**
   * Shifted id of the client SDK
   */
  readonly sdk: number

  /**
   * Four numbers of the client library version
   */
  readonly version: readonly number[]

  /**
   * Whether the server address is IPv6
   */
  readonly ipv6: boolean

  /**
   * Id of the game
   */
  readonly application: string
}

/**
 * The 41 byte init request of a client without a token
 * @class
 */
export class ClassicInit {
  /**
   * Bytes in the block
   */
  public static readonly SIZE: number = 41

  /**
   * First byte of the block
   */
  public static readonly MAGIC: number = 0xf3

  /**
   * Most characters of an application id
   */
  public static readonly APPLICATION_SIZE: number = 32

  /**
   * Where the application id starts
   */
  private static readonly APPLICATION_AT: number = 9

  /**
   * Bit of the version byte that marks an IPv6 client
   */
  private static readonly IPV6: number = 0x80

  /**
   * Application id a client sends in place of an empty one
   */
  private static readonly DEFAULT_APPLICATION: string = 'LoadBalancing'

  /**
   * Major version of the serialisation protocol
   */
  public readonly major: number

  /**
   * Minor version of the serialisation protocol
   */
  public readonly minor: number

  /**
   * Shifted id of the client SDK
   */
  public readonly sdk: number

  /**
   * Four numbers of the client library version
   */
  public readonly version: readonly number[]

  /**
   * Whether the client reached the server over IPv6
   */
  public readonly ipv6: boolean

  /**
   * Id of the game, cut at 32 characters
   */
  public readonly application: string

  /**
   * @param fields every part of the block
   */
  private constructor(fields: ClassicInitFields) {
    this.major = fields.major
    this.minor = fields.minor
    this.sdk = fields.sdk
    this.version = fields.version
    this.ipv6 = fields.ipv6
    this.application = fields.application
  }

  /**
   * Whether an init block starts like this format
   * @param bytes the init as the transport delivered it
   */
  public static matches(bytes: Uint8Array): boolean {
    return bytes[0] === ClassicInit.MAGIC && (bytes[1] ?? 0xff) === 0
  }

  /**
   * The init a client sends
   * @param fields what the client fills in
   */
  public static of(fields: ClassicInitFields): ClassicInit {
    const [major = -1, minor = -1, build = -1, patch = -1] = fields.version
    const parts = [fields.major, fields.minor, fields.sdk, build, patch]
    if (
      fields.version.length !== 4 ||
      major < 0 ||
      major > 7 ||
      minor < 0 ||
      minor > 15 ||
      parts.some((part: number): boolean => part < 0 || part > 255)
    ) {
      throw new Error('Init fields are out of range')
    }

    return new ClassicInit({
      ...fields,
      application: (fields.application === ''
        ? ClassicInit.DEFAULT_APPLICATION
        : fields.application
      ).slice(0, ClassicInit.APPLICATION_SIZE),
    })
  }

  /**
   * Reads an init block
   * @param bytes the init as the transport delivered it
   */
  public static parse(bytes: Uint8Array): ClassicInit {
    if (bytes.length < ClassicInit.SIZE) throw new Error('Init is cut short')
    if (!ClassicInit.matches(bytes)) throw new Error('Init magic is wrong')

    const block = Buffer.from(bytes.buffer, bytes.byteOffset, ClassicInit.SIZE)
    const packed = block.readUInt8(5)
    const name = block.subarray(ClassicInit.APPLICATION_AT)
    const end = name.indexOf(0)

    return new ClassicInit({
      major: block.readUInt8(2),
      minor: block.readUInt8(3),
      sdk: block.readUInt8(4),
      version: [
        (packed & 0x70) >> 4,
        packed & 0x0f,
        block.readUInt8(6),
        block.readUInt8(7),
      ],
      ipv6: (packed & ClassicInit.IPV6) !== 0,
      application: name.toString('latin1', 0, end === -1 ? name.length : end),
    })
  }

  /**
   * The client library version with dots
   */
  public clientVersion(): string {
    return this.version.join('.')
  }

  /**
   * The block as it goes on the wire
   */
  public bytes(): Uint8Array {
    const [major = 0, minor = 0, build = 0, patch = 0] = this.version
    const block = Buffer.alloc(ClassicInit.SIZE)

    block.writeUInt8(ClassicInit.MAGIC, 0)
    block.writeUInt8(this.major, 2)
    block.writeUInt8(this.minor, 3)
    block.writeUInt8(this.sdk, 4)
    block.writeUInt8(
      (major << 4) | minor | (this.ipv6 ? ClassicInit.IPV6 : 0),
      5,
    )
    block.writeUInt8(build, 6)
    block.writeUInt8(patch, 7)
    block.write(this.application, ClassicInit.APPLICATION_AT, 'latin1')

    return block
  }
}
