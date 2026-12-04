import { crc32 } from 'node:zlib'

import { ByteBuf } from '@netifyjs/netify'

import type { DatagramSeal } from '../../seal/index.ts'
import { Command } from '../command/index.ts'

/**
 * One datagram with its header taken apart
 * @class
 */
export class EnetDatagram {
  /**
   * Bytes a plain datagram starts with
   */
  public static readonly header: number = 12

  /**
   * Clear bytes an encrypted datagram starts with
   */
  public static readonly clear: number = 7

  /**
   * Bytes an encrypted block spends before its commands
   */
  public static readonly inner: number = 5

  /**
   * Bytes of a checksum
   */
  public static readonly checksum: number = 4

  /**
   * Flags byte of a datagram with a checksum
   */
  public static readonly checked: number = 0xcc

  /**
   * Flags byte of an encrypted datagram
   */
  public static readonly sealed: number = 0x01

  /**
   * Most commands one datagram may carry
   */
  public static readonly limit: number = 100

  /**
   * Bytes of a region ping
   */
  private static readonly probe: number = 13

  /**
   * Byte a region ping repeats
   */
  private static readonly filler: number = 0x7d

  /**
   * Who the sender says it is
   */
  public readonly peer: number

  /**
   * The flags byte
   */
  public readonly flags: number

  /**
   * The sender's connection token
   */
  public readonly challenge: number

  /**
   * How many commands the sender says follow
   */
  public readonly count: number

  /**
   * The sender's clock in ms
   */
  public readonly time: number

  /**
   * The commands, or what a seal has to open first
   */
  public readonly body: Uint8Array

  /**
   * @param peer who the sender says it is
   * @param flags the flags byte
   * @param challenge the sender's connection token
   * @param count how many commands the sender says follow
   * @param time the sender's clock in ms
   * @param body the commands
   */
  private constructor(
    peer: number,
    flags: number,
    challenge: number,
    count: number,
    time: number,
    body: Uint8Array,
  ) {
    this.peer = peer
    this.flags = flags
    this.challenge = challenge
    this.count = count
    this.time = time
    this.body = body
  }

  /**
   * Whether these bytes are a region ping
   * @param bytes everything that arrived
   */
  public static probes(bytes: Uint8Array): boolean {
    if (bytes.length !== EnetDatagram.probe) return false

    return bytes
      .subarray(0, EnetDatagram.probe - 1)
      .every((byte: number): boolean => byte === EnetDatagram.filler)
  }

  /**
   * The datagram in these bytes, or null
   * @param bytes everything that arrived
   */
  public static read(bytes: Uint8Array): EnetDatagram | null {
    if (bytes.length < EnetDatagram.clear) return null

    const buffer = ByteBuf.wrap(bytes)
    const peer = buffer.readInt16()
    const flags = buffer.readUint8()
    if (flags === EnetDatagram.sealed) {
      return new EnetDatagram(peer, flags, buffer.readInt32(), 0, 0, bytes)
    }

    if (bytes.length < EnetDatagram.header) return null

    const count = buffer.readUint8()
    const time = buffer.readInt32()
    const challenge = buffer.readInt32()
    if (flags !== EnetDatagram.checked) {
      const body = bytes.subarray(EnetDatagram.header)
      return new EnetDatagram(peer, flags, challenge, count, time, body)
    }

    const start = EnetDatagram.header + EnetDatagram.checksum
    if (bytes.length < start) return null
    if (buffer.readUint32() !== EnetDatagram.sum(bytes)) return null

    const body = bytes.subarray(start)
    return new EnetDatagram(peer, flags, challenge, count, time, body)
  }

  /**
   * The datagram inside an encrypted one, or null
   * @param datagram the encrypted datagram
   * @param seal opens datagrams of this connection
   */
  public static open(
    datagram: EnetDatagram,
    seal: DatagramSeal,
  ): EnetDatagram | null {
    const block = seal.open(datagram.body)
    if (block === null || block.length < EnetDatagram.inner) return null

    const buffer = ByteBuf.wrap(block)
    const count = buffer.readUint8()
    const time = buffer.readInt32()

    return new EnetDatagram(
      datagram.peer,
      datagram.flags,
      datagram.challenge,
      count,
      time,
      block.subarray(EnetDatagram.inner),
    )
  }

  /**
   * Bytes of a plain datagram
   * @param peer who the receiver is
   * @param challenge the connection token
   * @param time the sender's clock in ms
   * @param commands what it carries
   * @param checked whether it gets a checksum
   */
  public static plain(
    peer: number,
    challenge: number,
    time: number,
    commands: readonly Command[],
    checked: boolean,
  ): Uint8Array {
    const start = EnetDatagram.header + (checked ? EnetDatagram.checksum : 0)
    const buffer = ByteBuf.allocate(start + EnetDatagram.weigh(commands))
      .writeInt16(peer)
      .writeUint8(checked ? EnetDatagram.checked : 0)
      .writeUint8(commands.length)
      .writeInt32(time)
      .writeInt32(challenge)
    if (checked) buffer.writeUint32(0)

    for (const command of commands) {
      command.write(buffer)
    }

    const bytes = buffer.toUint8Array()
    if (checked) buffer.setUint32(EnetDatagram.header, EnetDatagram.sum(bytes))

    return bytes
  }

  /**
   * Bytes of an encrypted datagram
   * @param peer who the receiver is
   * @param challenge the connection token
   * @param time the sender's clock in ms
   * @param commands what it carries
   * @param seal encrypts datagrams of this connection
   */
  public static seal(
    peer: number,
    challenge: number,
    time: number,
    commands: readonly Command[],
    seal: DatagramSeal,
  ): Uint8Array {
    const header = ByteBuf.allocate(EnetDatagram.clear)
      .writeInt16(peer)
      .writeUint8(EnetDatagram.sealed)
      .writeInt32(challenge)
      .toUint8Array()
    const block = ByteBuf.allocate(
      EnetDatagram.inner + EnetDatagram.weigh(commands),
    )
      .writeUint8(commands.length)
      .writeInt32(time)

    for (const command of commands) {
      command.write(block)
    }

    return Buffer.concat([header, seal.seal(header, block.toUint8Array())])
  }

  /**
   * Bytes a list of commands takes
   * @param commands what a datagram carries
   */
  private static weigh(commands: readonly Command[]): number {
    let total = 0
    for (const command of commands) {
      total += command.size
    }

    return total
  }

  /**
   * Photon's checksum of a datagram
   * @param bytes the whole datagram
   */
  private static sum(bytes: Uint8Array): number {
    const head = crc32(bytes.subarray(0, EnetDatagram.header))
    const blank = crc32(new Uint8Array(EnetDatagram.checksum), head)
    const start = EnetDatagram.header + EnetDatagram.checksum

    return ~crc32(bytes.subarray(start), blank) >>> 0
  }

  /**
   * The commands that parse, in order
   */
  public commands(): Command[] {
    const buffer = ByteBuf.wrap(this.body)
    const commands: Command[] = []

    while (commands.length < this.count) {
      const command = Command.read(buffer)
      if (command === null) break
      commands.push(command)
    }

    return commands
  }
}
