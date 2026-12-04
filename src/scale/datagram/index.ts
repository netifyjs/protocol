import {
  ConsoleLogger,
  type Logger,
  type PacketAddress,
} from '@netifyjs/netify'

import type { Courier } from '../courier/index.ts'

/**
 * Whether a forwarded datagram belonged to a session on this shard
 */
export type DatagramVerdict = 'taken' | 'missed'

/**
 * Runs a protocol's datagram logic on a shard without the socket
 * @param bytes one datagram
 * @param sender where it came from
 * @param via the shard that holds the socket
 */
export type DatagramReceiver = (
  bytes: Uint8Array,
  sender: PacketAddress,
  via: number,
) => DatagramVerdict | Promise<DatagramVerdict>

/**
 * Writes a datagram on the shard that holds the socket
 * @param bytes one datagram
 * @param recipient where it goes
 */
export type DatagramWriter = (
  bytes: Uint8Array,
  recipient: PacketAddress,
) => void

/**
 * A datagram as it crosses the link
 */
type Forwarded = {
  /**
   * The datagram
   */
  readonly bytes: Uint8Array

  /**
   * Host it came from or goes to
   */
  readonly hostname: string

  /**
   * Port it came from or goes to
   */
  readonly port: number

  /**
   * Whether the sender was known to belong to the target
   */
  readonly direct: boolean
}

/**
 * Passes datagrams between the shard that binds the port and the shards that own the peers
 * @class
 */
export class DatagramSwitch {
  /**
   * Bytes in front of the host name of a packed datagram
   */
  private static readonly HEAD: number = 4

  /**
   * Turns host names into bytes
   */
  private static readonly encoder: TextEncoder = new TextEncoder()

  /**
   * Turns host name bytes back into text
   */
  private static readonly decoder: TextDecoder = new TextDecoder()

  /**
   * Carries datagrams between shards
   */
  private readonly courier: Courier

  /**
   * Runs the protocol on forwarded datagrams
   */
  private readonly receiver: DatagramReceiver

  /**
   * Hears about datagrams the protocol choked on
   */
  private readonly logger: Logger

  /**
   * Shard each known address belongs to
   */
  private readonly claims: Map<string, number>

  /**
   * Bound for the link's watcher list
   */
  private readonly lost: (shard: number) => void

  /**
   * Writes to the socket, or null
   */
  private writer: DatagramWriter | null

  /**
   * @param courier carries datagrams between shards
   * @param receiver runs the protocol on forwarded datagrams
   * @param logger hears about datagrams the protocol choked on
   */
  private constructor(
    courier: Courier,
    receiver: DatagramReceiver,
    logger: Logger,
  ) {
    this.courier = courier
    this.receiver = receiver
    this.logger = logger
    this.claims = new Map<string, number>()
    this.writer = null
    this.lost = (shard: number): void => {
      for (const [key, owner] of this.claims) {
        if (owner === shard) this.claims.delete(key)
      }
    }

    this.courier
      .onBytes('in', (packed: Uint8Array, from: number): void => {
        void this.take(DatagramSwitch.unpack(packed), from)
      })
      .onBytes('out', (packed: Uint8Array, from: number): void => {
        const out = DatagramSwitch.unpack(packed)
        const recipient = { hostname: out.hostname, port: out.port }
        this.claims.set(DatagramSwitch.key(recipient), from)
        this.writer?.(out.bytes, recipient)
      })
      .on('claim', (data: unknown, from: number): void => {
        this.claims.set(data as string, from)
      })
      .on('gone', (data: unknown, from: number): void => {
        if (this.claims.get(data as string) === from) {
          this.claims.delete(data as string)
        }
      })
      .onBytes('miss', (packed: Uint8Array, from: number): void => {
        const missed = DatagramSwitch.unpack(packed)
        const sender = { hostname: missed.hostname, port: missed.port }
        if (this.claims.get(DatagramSwitch.key(sender)) === from) {
          this.claims.delete(DatagramSwitch.key(sender))
        }

        this.scatter(missed.bytes, sender, from)
      })
    this.courier.watch(this.lost)
  }

  /**
   * A switch with no known addresses
   * @param courier carries datagrams between shards
   * @param receiver runs the protocol on forwarded datagrams
   * @param logger hears about datagrams the protocol choked on
   */
  public static of(
    courier: Courier,
    receiver: DatagramReceiver,
    logger: Logger = new ConsoleLogger(),
  ): DatagramSwitch {
    return new DatagramSwitch(courier, receiver, logger)
  }

  /**
   * One text for an address
   * @param address a host and port
   */
  public static key(address: PacketAddress): string {
    return `${address.hostname}|${String(address.port)}`
  }

  /**
   * A datagram and its address as one run of bytes
   * @param bytes one datagram
   * @param address where it came from or goes to
   * @param direct whether the sender was known to belong to the target
   */
  private static pack(
    bytes: Uint8Array,
    address: PacketAddress,
    direct: boolean,
  ): Uint8Array {
    const host = DatagramSwitch.encoder.encode(address.hostname)
    const packed = new Uint8Array(
      DatagramSwitch.HEAD + host.length + bytes.length,
    )

    packed[0] = direct ? 1 : 0
    packed[1] = address.port >>> 8
    packed[2] = address.port & 0xff
    packed[3] = host.length
    packed.set(host, DatagramSwitch.HEAD)
    packed.set(bytes, DatagramSwitch.HEAD + host.length)

    return packed
  }

  /**
   * Reads back what pack wrote
   * @param packed bytes off the link
   */
  private static unpack(packed: Uint8Array): Forwarded {
    const end = DatagramSwitch.HEAD + (packed[3] ?? 0)

    return {
      bytes: packed.subarray(end),
      hostname: DatagramSwitch.decoder.decode(
        packed.subarray(DatagramSwitch.HEAD, end),
      ),
      port: ((packed[1] ?? 0) << 8) | (packed[2] ?? 0),
      direct: packed[0] === 1,
    }
  }

  /**
   * Says how datagrams leave on the shard that holds the socket
   * @param writer writes one datagram
   */
  public bind(writer: DatagramWriter): void {
    this.writer = writer
  }

  /**
   * Whether an address belongs to a session on another shard
   * @param sender where a datagram came from
   */
  public knows(sender: PacketAddress): boolean {
    return this.claims.has(DatagramSwitch.key(sender))
  }

  /**
   * Passes a datagram to the shard that owns its sender, or to every other shard
   * @param bytes one datagram
   * @param sender where it came from
   */
  public forward(bytes: Uint8Array, sender: PacketAddress): void {
    const owner = this.claims.get(DatagramSwitch.key(sender))
    if (owner === undefined) {
      this.scatter(bytes, sender, null)
      return
    }

    this.courier.sendBytes(
      owner,
      'in',
      DatagramSwitch.pack(bytes, sender, true),
    )
  }

  /**
   * Sends a datagram out through the shard that holds the socket
   * @param via the shard that holds the socket
   * @param bytes one datagram
   * @param recipient where it goes
   */
  public emit(via: number, bytes: Uint8Array, recipient: PacketAddress): void {
    this.courier.sendBytes(
      via,
      'out',
      DatagramSwitch.pack(bytes, recipient, true),
    )
  }

  /**
   * Tells the shard that holds the socket an address is free again
   * @param via the shard that holds the socket
   * @param address where a session's datagrams came from
   */
  public release(via: number, address: PacketAddress): void {
    this.courier.send(via, 'gone', DatagramSwitch.key(address))
  }

  /**
   * Stops listening to the link
   */
  public shutdown(): void {
    this.courier.unwatch(this.lost)
  }

  /**
   * Passes a datagram to every other shard but one
   * @param bytes one datagram
   * @param sender where it came from
   * @param except a shard that already turned it down, or null
   */
  private scatter(
    bytes: Uint8Array,
    sender: PacketAddress,
    except: number | null,
  ): void {
    const packed = DatagramSwitch.pack(bytes, sender, false)

    for (const shard of this.courier.others) {
      if (shard !== except) this.courier.sendBytes(shard, 'in', packed)
    }
  }

  /**
   * Runs the protocol on a forwarded datagram and reports back
   * @param forwarded what the shard with the socket sent
   * @param from the shard with the socket
   */
  private async take(forwarded: Forwarded, from: number): Promise<void> {
    const sender = { hostname: forwarded.hostname, port: forwarded.port }
    let verdict: DatagramVerdict
    try {
      verdict = await this.receiver(forwarded.bytes, sender, from)
    } catch (err) {
      this.logger.warn({ err }, 'Datagram failed')
      return
    }

    if (verdict === 'taken' && !forwarded.direct) {
      this.courier.send(from, 'claim', DatagramSwitch.key(sender))
    }

    if (verdict === 'missed' && forwarded.direct) {
      this.courier.sendBytes(
        from,
        'miss',
        DatagramSwitch.pack(forwarded.bytes, sender, true),
      )
    }
  }
}
