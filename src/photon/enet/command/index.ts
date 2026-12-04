import type { ByteBuf } from '@netifyjs/netify'

/**
 * Numbers that name each command on the wire
 */
export const CommandType = {
  /**
   * Confirms a reliable command
   */
  ACK: 1,

  /**
   * Opens a connection
   */
  CONNECT: 2,

  /**
   * Accepts a connection
   */
  VERIFY: 3,

  /**
   * Ends a connection
   */
  DISCONNECT: 4,

  /**
   * Keeps a quiet connection alive
   */
  PING: 5,

  /**
   * A message that must arrive in order
   */
  RELIABLE: 6,

  /**
   * A message that may be lost
   */
  UNRELIABLE: 7,

  /**
   * One piece of a large ordered message
   */
  FRAGMENT: 8,

  /**
   * A message that may be lost or out of order
   */
  UNSEQUENCED: 11,

  /**
   * Asks for the server's clock
   */
  TIME: 12,

  /**
   * A message that must arrive, in any order
   */
  LOOSE: 14,

  /**
   * One piece of a large unordered message
   */
  LOOSE_FRAGMENT: 15,

  /**
   * Confirms an unordered reliable command
   */
  LOOSE_ACK: 16,
} as const

/**
 * Bits of the flags byte in a command header
 */
export const CommandFlag = {
  /**
   * The sender wants an ack
   */
  RELIABLE: 1,

  /**
   * The command has no place in an order
   */
  UNSEQUENCED: 2,
} as const

/**
 * One command of a datagram
 * @class
 */
export class Command {
  /**
   * Bytes every command starts with
   */
  public static readonly header: number = 12

  /**
   * Bytes a fragment spends before its payload
   */
  public static readonly piece: number = 32

  /**
   * Channel of connection control commands
   */
  public static readonly control: number = 255

  /**
   * How many 4 byte fields follow the header, by type
   */
  private static readonly fields: ReadonlyMap<number, number> = new Map<
    number,
    number
  >([
    [CommandType.ACK, 2],
    [CommandType.LOOSE_ACK, 2],
    [CommandType.UNRELIABLE, 1],
    [CommandType.UNSEQUENCED, 1],
    [CommandType.FRAGMENT, 5],
    [CommandType.LOOSE_FRAGMENT, 5],
  ])

  /**
   * What kind of command this is
   */
  public readonly type: number

  /**
   * Channel it belongs to
   */
  public readonly channel: number

  /**
   * Reliable and unsequenced bits
   */
  public readonly flags: number

  /**
   * Disconnect reason, or filler
   */
  public readonly reserved: number

  /**
   * Reliable sequence number
   */
  public readonly sequence: number

  /**
   * The 4 byte fields between header and payload
   */
  public readonly words: readonly number[]

  /**
   * Everything after the fields
   */
  public readonly payload: Uint8Array

  /**
   * @param type what kind of command this is
   * @param channel channel it belongs to
   * @param flags reliable and unsequenced bits
   * @param reserved disconnect reason, or filler
   * @param sequence reliable sequence number
   * @param words the 4 byte fields between header and payload
   * @param payload everything after the fields
   */
  private constructor(
    type: number,
    channel: number,
    flags: number,
    reserved: number,
    sequence: number,
    words: readonly number[],
    payload: Uint8Array,
  ) {
    this.type = type
    this.channel = channel
    this.flags = flags
    this.reserved = reserved
    this.sequence = sequence
    this.words = words
    this.payload = payload
  }

  /**
   * A command with any header and body
   * @param type what kind of command this is
   * @param channel channel it belongs to
   * @param flags reliable and unsequenced bits
   * @param reserved disconnect reason, or filler
   * @param sequence reliable sequence number
   * @param words the 4 byte fields between header and payload
   * @param payload everything after the fields
   */
  public static of(
    type: number,
    channel: number,
    flags: number,
    reserved: number,
    sequence: number,
    words: readonly number[] = [],
    payload: Uint8Array = new Uint8Array(0),
  ): Command {
    return new Command(type, channel, flags, reserved, sequence, words, payload)
  }

  /**
   * The ack a reliable command asks for
   * @param command what arrived
   * @param sent header time of the datagram it came in
   * @param reserved filler byte of the sender
   */
  public static ack(command: Command, sent: number, reserved: number): Command {
    const type = command.unsequenced ? CommandType.LOOSE_ACK : CommandType.ACK

    return new Command(
      type,
      command.channel,
      0,
      reserved,
      0,
      [command.sequence, sent],
      new Uint8Array(0),
    )
  }

  /**
   * The command at the reader's position, or null
   * @param buffer the commands of a datagram
   */
  public static read(buffer: ByteBuf): Command | null {
    if (buffer.readableBytes < Command.header) return null

    const type = buffer.readUint8()
    const channel = buffer.readUint8()
    const flags = buffer.readUint8()
    const reserved = buffer.readUint8()
    const size = buffer.readInt32()
    const sequence = buffer.readInt32()
    const fields = Command.fields.get(type) ?? 0
    const rest = size - Command.header - fields * 4
    if (rest < 0 || size - Command.header > buffer.readableBytes) return null

    const words: number[] = []
    for (let index = 0; index < fields; index += 1) {
      words.push(buffer.readInt32())
    }

    const payload = buffer.readBytes(rest)
    return new Command(type, channel, flags, reserved, sequence, words, payload)
  }

  /**
   * Whether the sender wants an ack
   */
  public get reliable(): boolean {
    return (this.flags & CommandFlag.RELIABLE) !== 0
  }

  /**
   * Whether the command has no place in an order
   */
  public get unsequenced(): boolean {
    return (this.flags & CommandFlag.UNSEQUENCED) !== 0
  }

  /**
   * Bytes the command takes in a datagram
   */
  public get size(): number {
    return Command.header + this.words.length * 4 + this.payload.length
  }

  /**
   * One of the 4 byte fields, or 0
   * @param index position after the header
   */
  public word(index: number): number {
    return this.words[index] ?? 0
  }

  /**
   * Appends the command to a datagram
   * @param buffer the datagram being built
   */
  public write(buffer: ByteBuf): void {
    buffer
      .writeUint8(this.type)
      .writeUint8(this.channel)
      .writeUint8(this.flags)
      .writeUint8(this.reserved)
      .writeInt32(this.size)
      .writeInt32(this.sequence)

    for (const word of this.words) {
      buffer.writeInt32(word)
    }

    buffer.writeBytes(this.payload)
  }
}
