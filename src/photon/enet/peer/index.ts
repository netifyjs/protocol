import { randomInt } from 'node:crypto'

import { AttributeKey, ByteBuf, type Channel } from '@netifyjs/netify'

import { Delivery, Frame } from '../../frame/index.ts'
import type { DatagramSeal } from '../../seal/index.ts'
import { DisconnectReason, EnetClosure } from '../closure/index.ts'
import { Command, CommandFlag, CommandType } from '../command/index.ts'
import { EnetDatagram } from '../datagram/index.ts'
import { Flight } from '../flight/index.ts'
import { Admission, type AdmissionCode, EnetLane } from '../lane/index.ts'
import { EnetSettings } from '../options/index.ts'
import { UnsequencedWindow } from '../window/index.ts'

/**
 * What a peer needs from whoever owns it
 */
export type EnetHooks = {
  /**
   * Puts a datagram on the wire
   * @param datagram bytes ready to send
   */
  transmit(datagram: Uint8Array): void

  /**
   * Hands a message to the application
   * @param frame what arrived
   */
  deliver(frame: Frame): void

  /**
   * The server accepted a connection this side asked for
   */
  established(): void

  /**
   * The connection is over
   */
  closed(): void
}

/**
 * What switches a connection to encrypted datagrams
 */
export type EnetEncryption = {
  /**
   * Encrypts and opens the datagrams
   */
  readonly seal: DatagramSeal

  /**
   * Sequence number offsets by channel, control channel last
   */
  readonly offsets: ArrayLike<number>

  /**
   * Whether the offsets replace the counters, false by default
   */
  readonly absolute?: boolean

  /**
   * Most bytes the seal adds to a block, 64 by default
   */
  readonly overhead?: number
}

/**
 * Where a connection is in its life
 */
const PeerState = {
  /**
   * Nothing has happened yet
   */
  IDLE: 0,

  /**
   * Waiting for the server to accept
   */
  CONNECTING: 1,

  /**
   * Messages flow
   */
  CONNECTED: 2,

  /**
   * Sending what's left before hanging up
   */
  LEAVING: 3,

  /**
   * Over
   */
  CLOSED: 4,
} as const

/**
 * One end of a Photon reliable UDP connection
 * @class
 */
export class EnetPeer {
  /**
   * Where a virtual channel keeps its peer
   */
  public static readonly key: AttributeKey<EnetPeer> =
    new AttributeKey<EnetPeer>('netify:protocol:photon:enet:peer')

  /**
   * Bytes of a connect or verify connect body
   */
  public static readonly greeting: number = 32

  /**
   * Largest round trip an ack is believed to show, in ms
   */
  private static readonly ceiling: number = 10_000

  /**
   * Round trip below which a first sample is rounded up, in ms
   */
  private static readonly floor: number = 15

  /**
   * Timing, limits and the clock
   */
  private readonly settings: EnetSettings

  /**
   * Whoever owns the peer
   */
  private readonly hooks: EnetHooks

  /**
   * Whether this end asked for the connection
   */
  private readonly client: boolean

  /**
   * Reserved byte this end puts on its commands
   */
  private readonly filler: number

  /**
   * Channels in use, by number
   */
  private readonly lanes: Map<number, EnetLane>

  /**
   * The control channel
   */
  private readonly control: EnetLane

  /**
   * Unsequenced messages already seen
   */
  private readonly groups: UnsequencedWindow

  /**
   * Reliable commands waiting for an ack
   */
  private readonly flights: Map<number, Flight>

  /**
   * Peers with something due at the end of this turn
   */
  private static readonly ready: EnetPeer[] = []

  /**
   * Set once the end of this turn is booked
   */
  private static roused = false

  /**
   * Runs the next resend, ping or delayed send
   */
  private readonly tick: () => void

  /**
   * Where the connection is in its life
   */
  private state: number

  /**
   * Id the server gave the client
   */
  private assigned: number

  /**
   * Peer id this end writes in its datagrams
   */
  private tag: number

  /**
   * The client's connection token
   */
  private token: number

  /**
   * Largest datagram for this connection in bytes
   */
  private unit: number

  /**
   * How many channels the client asked for
   */
  private count: number

  /**
   * Whether outgoing datagrams get a checksum
   */
  private checked: boolean

  /**
   * Channels in use, lowest first
   */
  private order: EnetLane[]

  /**
   * Acks waiting to leave
   */
  private acks: Command[]

  /**
   * Commands of the datagram being built
   */
  private batch: Command[]

  /**
   * Bytes of the datagram being built
   */
  private filled: number

  /**
   * Commands waiting in any channel
   */
  private queued: number

  /**
   * Unacked reliable bytes on the wire
   */
  private transit: number

  /**
   * Payload bytes waiting for missing pieces
   */
  private buffered: number

  /**
   * Number of the last unsequenced message sent
   */
  private group: number

  /**
   * Smoothed round trip in ms
   */
  private round: number

  /**
   * How much the round trip wanders, in ms
   */
  private variance: number

  /**
   * Time the last ack arrived in ms
   */
  private heard: number

  /**
   * Clock reading the datagram timestamps count from
   */
  private origin: number

  /**
   * Server clock minus this end's timestamps, or null
   */
  private skew: number | null

  /**
   * Encrypts and opens datagrams, or null
   */
  private seal: DatagramSeal | null

  /**
   * Whether outgoing datagrams are encrypted
   */
  private sealing: boolean

  /**
   * Whether an encrypted datagram has arrived
   */
  private sealed: boolean

  /**
   * Most bytes the seal adds to a block
   */
  private overhead: number

  /**
   * Sequence number offsets by channel, or null
   */
  private offsets: ArrayLike<number> | null

  /**
   * Whether the offsets replace the counters
   */
  private absolute: boolean

  /**
   * Whether the verify connect has been queued
   */
  private greeted: boolean

  /**
   * Whether the client must prove it hears this end before messages flow
   */
  private guarded: boolean

  /**
   * Whether the latest datagram named the id the client was given
   */
  private named: boolean

  /**
   * Whether the client acked the verify connect under its given id
   */
  private heeded: boolean

  /**
   * Whether the closing disconnect has been queued
   */
  private parted: boolean

  /**
   * Whether something must leave right after this datagram
   */
  private urgent: boolean

  /**
   * The pending wake-up, or null
   */
  private timer: Timer | null

  /**
   * Set while the peer waits for the end of this turn
   */
  private listed: boolean

  /**
   * Time the pending wake-up fires in ms
   */
  private due: number

  /**
   * How the connection ended, or null
   */
  private ending: EnetClosure | null

  /**
   * @param settings timing, limits and the clock
   * @param hooks whoever owns the peer
   * @param client whether this end asks for the connection
   */
  private constructor(
    settings: EnetSettings,
    hooks: EnetHooks,
    client: boolean,
  ) {
    this.settings = settings
    this.hooks = hooks
    this.client = client
    this.listed = false
    this.filler = client ? 4 : 0
    this.lanes = new Map<number, EnetLane>()
    this.control = new EnetLane(Command.control)
    this.groups = new UnsequencedWindow()
    this.flights = new Map<number, Flight>()
    this.tick = (): void => {
      this.service(this.settings.clock())
    }
    this.state = PeerState.IDLE
    this.assigned = -1
    this.tag = -1
    this.token = 0
    this.unit = settings.mtu
    this.count = 0
    this.checked = false
    this.order = []
    this.acks = []
    this.batch = []
    this.filled = 0
    this.queued = 0
    this.transit = 0
    this.buffered = 0
    this.group = 0
    this.round = 200
    this.variance = 5
    this.heard = 0
    this.origin = 0
    this.skew = null
    this.seal = null
    this.sealing = false
    this.sealed = false
    this.overhead = 0
    this.offsets = null
    this.absolute = false
    this.greeted = false
    this.guarded = false
    this.named = false
    this.heeded = false
    this.parted = false
    this.urgent = false
    this.timer = null
    this.due = Infinity
    this.ending = null
  }

  /**
   * The peer behind a virtual channel, or null
   * @param channel a connection handlers see
   */
  public static of(channel: Channel): EnetPeer | null {
    return channel.attributes.get<EnetPeer>(EnetPeer.key)
  }

  /**
   * The end that waits for a connect
   * @param settings timing, limits and the clock
   * @param hooks whoever owns the peer
   */
  public static server(settings: EnetSettings, hooks: EnetHooks): EnetPeer {
    return new EnetPeer(settings, hooks, false)
  }

  /**
   * The end that asks for the connection
   * @param settings timing, limits and the clock
   * @param hooks whoever owns the peer
   */
  public static client(settings: EnetSettings, hooks: EnetHooks): EnetPeer {
    return new EnetPeer(settings, hooks, true)
  }

  /**
   * Id the server gave the client, or -1
   */
  public get id(): number {
    return this.assigned
  }

  /**
   * The client's connection token
   */
  public get challenge(): number {
    return this.token
  }

  /**
   * Largest datagram for this connection in bytes
   */
  public get mtu(): number {
    return this.unit
  }

  /**
   * How many channels the client asked for
   */
  public get channels(): number {
    return this.count
  }

  /**
   * Whether messages can be sent
   */
  public get open(): boolean {
    return this.state === PeerState.CONNECTED
  }

  /**
   * Whether datagrams are encrypted
   */
  public get encrypted(): boolean {
    return this.seal !== null
  }

  /**
   * Smoothed round trip in ms
   */
  public get roundTripTime(): number {
    return this.round
  }

  /**
   * The server's clock in ms, or null
   */
  public get serverTime(): number | null {
    if (this.skew === null) return null

    return (this.skew + this.stamp(this.settings.clock())) | 0
  }

  /**
   * How the connection ended, or null
   */
  public get closure(): EnetClosure | null {
    return this.ending
  }

  /**
   * Whether the client has shown it receives what this end sends
   */
  public get proven(): boolean {
    return this.heeded
  }

  /**
   * Starts the server end from a client's connect
   * @param id peer id the client is given
   * @param datagram the datagram the connect came in
   * @param connect the connect command
   * @param guarded whether the client must prove it hears this end first
   */
  public accept(
    id: number,
    datagram: EnetDatagram,
    connect: Command,
    guarded = false,
  ): void {
    if (this.state !== PeerState.IDLE) throw new Error('Peer is in use')
    if (guarded) this.control.sent = randomInt(0x4000_0000)

    this.guarded = guarded

    const body = ByteBuf.wrap(connect.payload)
    const settings = this.settings

    this.assigned = id
    this.tag = body.getInt16(0)
    this.token = datagram.challenge
    this.unit = Math.min(
      Math.max(body.getUint16(2), EnetSettings.smallest),
      settings.mtu,
    )
    this.count = Math.min(Math.max(body.getInt32(8), 1), settings.maxChannels)
    this.heard = settings.clock()
    this.state = PeerState.CONNECTING
  }

  /**
   * Asks the server for a connection
   * @param channels how many channels to ask for
   * @param checked whether datagrams get a checksum
   */
  public connect(channels: number, checked: boolean): void {
    if (this.state !== PeerState.IDLE) throw new Error('Peer is in use')
    if (!(channels >= 1 && channels <= Command.control)) {
      throw new RangeError('Channel count is invalid')
    }

    const now = this.settings.clock()
    const body = ByteBuf.wrap(new Uint8Array(EnetPeer.greeting))
      .setUint16(2, this.unit)
      .setUint32(4, 0x8000)
      .setUint32(8, channels)
      .setUint32(20, 5000)
      .setUint32(24, 2)
      .setUint32(28, 2)

    this.count = channels
    this.checked = checked
    this.token = randomInt(0x7fff_ffff)
    this.origin = now
    this.heard = now
    this.state = PeerState.CONNECTING
    this.enqueue(
      this.control,
      this.steer(CommandType.CONNECT, CommandFlag.RELIABLE, body.array),
    )
    this.service(now)
  }

  /**
   * Takes a datagram from the other end
   * @param datagram what arrived
   */
  public receive(datagram: EnetDatagram): void {
    const opened = this.unwrap(datagram)
    if (opened === null) return

    const now = this.settings.clock()
    for (const command of opened.commands()) {
      if (this.state === PeerState.CLOSED) return
      this.handle(command, opened.time, now)
    }

    if (!this.urgent || this.state === PeerState.CLOSED) return
    this.service(now)
  }

  /**
   * Queues a message for the other end
   * @param frame what to send
   */
  public send(frame: Frame): void {
    const refusal = this.refusal(frame)
    if (refusal !== null) throw new Error(refusal)

    const lane = this.lane(frame.channel)
    const payload = frame.payload.slice()
    const channel = frame.channel

    if (payload.length > this.piece) {
      this.split(lane, payload, frame.delivery)
    } else if (frame.delivery === Delivery.RELIABLE) {
      lane.sent += 1
      this.enqueue(
        lane,
        Command.of(
          CommandType.RELIABLE,
          channel,
          CommandFlag.RELIABLE,
          this.filler,
          lane.sent,
          [],
          payload,
        ),
      )
    } else if (frame.delivery === Delivery.RELIABLE_UNSEQUENCED) {
      lane.loose += 1
      this.enqueue(
        lane,
        Command.of(
          CommandType.LOOSE,
          channel,
          CommandFlag.RELIABLE | CommandFlag.UNSEQUENCED,
          this.filler,
          lane.loose,
          [],
          payload,
        ),
      )
    } else if (frame.delivery === Delivery.UNSEQUENCED) {
      this.group += 1
      this.enqueue(
        lane,
        Command.of(
          CommandType.UNSEQUENCED,
          channel,
          CommandFlag.UNSEQUENCED,
          this.filler,
          0,
          [this.group],
          payload,
        ),
      )
    } else {
      lane.unreliable += 1
      this.enqueue(
        lane,
        Command.of(
          CommandType.UNRELIABLE,
          channel,
          0,
          this.filler,
          lane.sent,
          [lane.unreliable],
          payload,
        ),
      )
    }

    this.wake(this.settings.clock() + this.settings.sendDelay)
  }

  /**
   * Sends everything that's waiting now
   */
  public flush(): void {
    this.service(this.settings.clock())
  }

  /**
   * Switches the connection to encrypted datagrams
   * @param encryption the seal and the sequence number offsets
   */
  public encrypt(encryption: EnetEncryption): void {
    if (this.seal !== null) throw new Error('Connection is already encrypted')
    if (this.state !== PeerState.CONNECTED) {
      throw new Error('Connection is not open')
    }

    this.seal = encryption.seal
    this.sealing = !this.client
    this.overhead = encryption.overhead ?? 64
    this.offsets = encryption.offsets
    this.absolute = encryption.absolute ?? false

    for (const lane of this.order) {
      lane.shift(this.offset(lane.id), this.absolute)
    }

    this.control.shift(this.offset(this.count), this.absolute)
  }

  /**
   * Asks the server for its clock
   */
  public synchronise(): void {
    if (!this.client) throw new Error('Only a client asks for the time')
    if (this.state !== PeerState.CONNECTED) {
      throw new Error('Connection is not open')
    }

    this.enqueue(
      this.control,
      this.steer(CommandType.TIME, CommandFlag.RELIABLE),
    )
    this.service(this.settings.clock())
  }

  /**
   * Hangs up after sending what's queued
   * @param reason reserved byte the other end is shown
   */
  public disconnect(
    reason: number = this.client
      ? DisconnectReason.CLIENT
      : DisconnectReason.LOGIC,
  ): void {
    if (this.state === PeerState.CLOSED) return
    if (this.state === PeerState.LEAVING) return

    const now = this.settings.clock()
    this.ending = EnetClosure.local(reason)

    if (this.state === PeerState.IDLE) {
      this.finish(this.ending)
      return
    }

    if (!this.client && this.state === PeerState.CONNECTED) {
      this.state = PeerState.LEAVING
      this.service(now)
      return
    }

    const flags =
      this.state === PeerState.CONNECTED
        ? CommandFlag.RELIABLE
        : CommandFlag.UNSEQUENCED
    this.fill(now, [])
    this.load(this.steer(CommandType.DISCONNECT, flags, undefined, reason), now)
    this.emit(now)
    this.finish(this.ending)
  }

  /**
   * Hangs up at once
   * @param reason reserved byte the other end is shown
   */
  public abort(reason: number): void {
    if (this.state === PeerState.CLOSED) return

    const now = this.settings.clock()
    if (this.state !== PeerState.IDLE) {
      this.batch = []
      this.filled = 0
      this.load(
        this.steer(
          CommandType.DISCONNECT,
          CommandFlag.UNSEQUENCED,
          undefined,
          reason,
        ),
        now,
      )
      this.emit(now)
    }

    this.finish(EnetClosure.local(reason))
  }

  /**
   * Why a message can't be sent, or null
   * @param frame what the application wrote
   */
  private refusal(frame: Frame): string | null {
    if (this.state !== PeerState.CONNECTED) return 'Connection is not open'
    if (!(frame.channel >= 0 && frame.channel < this.count)) {
      return 'Channel is out of range'
    }

    if (frame.payload.length > this.settings.maxMessageSize) {
      return 'Message is too large'
    }

    return null
  }

  /**
   * Most command bytes one datagram may carry
   */
  private get budget(): number {
    if (this.seal !== null) {
      return this.unit - EnetDatagram.header - Math.max(this.overhead, 4)
    }

    return (
      this.unit -
      EnetDatagram.header -
      (this.checked ? EnetDatagram.checksum : 0)
    )
  }

  /**
   * Most payload bytes one command may carry
   */
  private get piece(): number {
    if (this.seal !== null) return this.budget - Command.piece

    return this.unit - EnetDatagram.header - Command.piece - 4
  }

  /**
   * This end's timestamp for a clock reading
   * @param now clock reading in ms
   */
  private stamp(now: number): number {
    return (now - this.origin) | 0
  }

  /**
   * Sequence number offset of a channel
   * @param index position of the channel, control channel last
   */
  private offset(index: number): number {
    const offsets = this.offsets
    if (offsets === null || offsets.length === 0) return 0

    return offsets[index % offsets.length] ?? 0
  }

  /**
   * State of a data channel
   * @param channel channel number
   */
  private lane(channel: number): EnetLane {
    const existing = this.lanes.get(channel)
    if (existing !== undefined) return existing

    const lane = new EnetLane(channel)
    if (this.offsets !== null) lane.shift(this.offset(channel), this.absolute)

    this.lanes.set(channel, lane)
    this.order.push(lane)
    this.order.sort(
      (left: EnetLane, right: EnetLane): number => left.id - right.id,
    )

    return lane
  }

  /**
   * A command for the control channel
   * @param type what kind of command it is
   * @param flags reliable and unsequenced bits
   * @param payload its body
   * @param reserved disconnect reason, or filler
   */
  private steer(
    type: number,
    flags: number,
    payload: Uint8Array = new Uint8Array(0),
    reserved: number = this.filler,
  ): Command {
    const control = this.control
    if ((flags & CommandFlag.UNSEQUENCED) === 0) control.sent += 1
    else control.loose += 1

    return Command.of(
      type,
      Command.control,
      flags,
      reserved,
      (flags & CommandFlag.UNSEQUENCED) === 0 ? control.sent : control.loose,
      [],
      payload,
    )
  }

  /**
   * Cuts a large message into fragments and queues them
   * @param lane channel the message travels on
   * @param payload the message
   * @param delivery how it was meant to be delivered
   */
  private split(lane: EnetLane, payload: Uint8Array, delivery: number): void {
    const loose =
      delivery === Delivery.UNSEQUENCED ||
      delivery === Delivery.RELIABLE_UNSEQUENCED
    const size = this.piece
    const count = Math.ceil(payload.length / size)
    const start = (loose ? lane.loose : lane.sent) + 1

    for (let index = 0; index < count; index += 1) {
      if (loose) lane.loose += 1
      else lane.sent += 1

      this.enqueue(
        lane,
        Command.of(
          loose ? CommandType.LOOSE_FRAGMENT : CommandType.FRAGMENT,
          lane.id,
          loose
            ? CommandFlag.RELIABLE | CommandFlag.UNSEQUENCED
            : CommandFlag.RELIABLE,
          this.filler,
          start + index,
          [start, count, index, payload.length, index * size],
          payload.subarray(index * size, (index + 1) * size),
        ),
      )
    }
  }

  /**
   * Puts a command in its channel's queue
   * @param lane channel the command travels on
   * @param command what to send
   */
  private enqueue(lane: EnetLane, command: Command): void {
    if (command.reliable) lane.reliables.push(command)
    else lane.unreliables.push(command)

    this.queued += 1
  }

  /**
   * The datagram to work with, or null
   * @param datagram what arrived
   */
  private unwrap(datagram: EnetDatagram): EnetDatagram | null {
    if (this.state === PeerState.IDLE || this.state === PeerState.CLOSED) {
      return null
    }

    if (datagram.challenge !== this.token) return null
    if (!this.client && !this.owns(datagram.peer)) return null

    this.named = datagram.peer === this.assigned

    if (datagram.flags === EnetDatagram.sealed) {
      const opened =
        this.seal === null ? null : EnetDatagram.open(datagram, this.seal)
      if (opened === null) return null

      this.sealed = true
      this.sealing = true
      return opened
    }

    if (this.sealed) return null
    if (!this.client && datagram.flags === EnetDatagram.checked) {
      this.checked = true
    }

    return datagram
  }

  /**
   * Whether a client may put this peer id in its datagrams
   * @param peer id from a datagram header
   */
  private owns(peer: number): boolean {
    return peer === this.assigned || peer === -1 || peer === -2
  }

  /**
   * Acts on one command
   * @param command what arrived
   * @param time header time of its datagram
   * @param now clock reading in ms
   */
  private handle(command: Command, time: number, now: number): void {
    switch (command.type) {
      case CommandType.ACK:
      case CommandType.LOOSE_ACK:
        this.acknowledge(command, time, now)
        return
      case CommandType.DISCONNECT:
        this.depart(command, time, now)
        return
      case CommandType.RELIABLE:
      case CommandType.UNRELIABLE:
      case CommandType.FRAGMENT:
      case CommandType.UNSEQUENCED:
      case CommandType.LOOSE:
      case CommandType.LOOSE_FRAGMENT:
        this.take(command, time, now)
        return
      case CommandType.CONNECT:
        this.greet()
        break
      case CommandType.VERIFY:
        this.verify(command)
        break
      case CommandType.TIME:
        this.urgent = true
        break
      default:
        break
    }

    this.confirm(command, time, now)
  }

  /**
   * Queues the ack a reliable command asks for
   * @param command what arrived
   * @param time header time of its datagram
   * @param now clock reading in ms
   */
  private confirm(command: Command, time: number, now: number): void {
    if (!command.reliable) return

    this.acks.push(Command.ack(command, time, this.filler))
    this.wake(now + this.settings.ackDelay)
  }

  /**
   * Answers a connect with a verify connect
   */
  private greet(): void {
    if (this.client || this.greeted) return

    const body = ByteBuf.wrap(new Uint8Array(EnetPeer.greeting))
      .setInt16(0, this.assigned)
      .setUint16(2, this.unit)
      .setUint32(4, 0x8000)
      .setUint32(8, this.count)
      .setUint32(20, 5000)
      .setUint32(24, 2)
      .setUint32(28, 2)

    this.greeted = true
    this.urgent = true
    this.state = PeerState.CONNECTED
    this.enqueue(
      this.control,
      this.steer(CommandType.VERIFY, CommandFlag.RELIABLE, body.array),
    )
  }

  /**
   * Learns the peer id from the server's verify connect
   * @param command what arrived
   */
  private verify(command: Command): void {
    if (!this.client || this.state !== PeerState.CONNECTING) return
    if (command.payload.length < 2) return

    this.assigned = ByteBuf.wrap(command.payload).getInt16(0)
    this.tag = this.assigned
    this.state = PeerState.CONNECTED
    this.urgent = true
    this.hooks.established()
  }

  /**
   * Takes a command that carries a message
   * @param command what arrived
   * @param time header time of its datagram
   * @param now clock reading in ms
   */
  private take(command: Command, time: number, now: number): void {
    if (this.state !== PeerState.CONNECTED) {
      this.confirm(command, time, now)
      return
    }

    if (command.channel >= this.count) return
    if (this.guarded && !this.heeded) return

    const lane = this.lane(command.channel)
    const before = lane.weight
    const admission = this.admit(lane, command)
    this.buffered += lane.weight - before

    if (admission === Admission.REFUSED) return
    if (
      admission === Admission.BROKEN ||
      this.buffered > this.settings.maxBuffered
    ) {
      this.abort(DisconnectReason.LOGIC)
      return
    }

    this.confirm(command, time, now)

    for (const frame of lane.collect()) {
      this.hooks.deliver(frame)
    }
  }

  /**
   * Runs a message command through its channel's rules
   * @param lane channel the command came on
   * @param command what arrived
   */
  private admit(lane: EnetLane, command: Command): AdmissionCode {
    const settings = this.settings

    switch (command.type) {
      case CommandType.RELIABLE:
      case CommandType.FRAGMENT:
        return lane.order(command, settings.window, settings.maxMessageSize)
      case CommandType.LOOSE:
      case CommandType.LOOSE_FRAGMENT:
        return lane.scatter(command, settings.window, settings.maxMessageSize)
      case CommandType.UNRELIABLE:
        lane.follow(command, settings.window)
        return Admission.FRESH
      default:
        if (this.groups.admit(command.word(0))) {
          this.hooks.deliver(
            Frame.of(command.payload, Delivery.UNSEQUENCED, lane.id),
          )
        }

        return Admission.FRESH
    }
  }

  /**
   * Clears the command an ack is for and learns from its timing
   * @param command the ack
   * @param time header time of its datagram
   * @param now clock reading in ms
   */
  private acknowledge(command: Command, time: number, now: number): void {
    const key = Flight.key(
      command.channel,
      command.type === CommandType.LOOSE_ACK,
      command.word(0),
    )
    const flight = this.flights.get(key)

    this.heard = now
    this.wake(now + this.settings.pingInterval)
    if (flight === undefined) return

    const lane =
      command.channel === Command.control
        ? this.control
        : this.lanes.get(command.channel)
    if (lane !== undefined) lane.flying -= 1

    this.flights.delete(key)
    this.transit -= flight.command.size
    if (this.queued > 0 || this.state === PeerState.LEAVING) this.urgent = true

    const elapsed = (this.stamp(now) - command.word(1)) | 0
    const sample =
      elapsed < 0 || elapsed > EnetPeer.ceiling ? this.round * 4 : elapsed

    switch (flight.command.type) {
      case CommandType.TIME:
        this.align(sample, time, now)
        return
      case CommandType.DISCONNECT:
        this.finish(EnetClosure.local(flight.command.reserved))
        return
      case CommandType.CONNECT:
      case CommandType.VERIFY:
        this.measure(sample)
        this.round = Math.max(sample, EnetPeer.floor)
        if (sample <= EnetPeer.floor) this.variance = 5
        this.heed()
        return
      default:
        this.measure(sample)
    }
  }

  /**
   * Notes that the client acked the verify connect under its given id
   */
  private heed(): void {
    if (this.client || this.heeded || !this.named) return

    this.heeded = true
    if (this.guarded) this.hooks.established()
  }

  /**
   * Folds a round trip sample into the average
   * @param sample round trip in ms
   */
  private measure(sample: number): void {
    const above = sample >= this.round

    this.variance -= Math.trunc(this.variance / 4)
    this.round += Math.trunc((sample - this.round) / 8)

    const drift = Math.trunc((sample - this.round) / 4)
    this.variance += above ? drift : -drift
  }

  /**
   * Works out the server's clock from the ack of a time request
   * @param sample round trip in ms
   * @param time header time of the ack's datagram
   * @param now clock reading in ms
   */
  private align(sample: number, time: number, now: number): void {
    if (sample > this.round) {
      this.enqueue(
        this.control,
        this.steer(CommandType.TIME, CommandFlag.RELIABLE),
      )
      this.urgent = true
      return
    }

    this.skew = (time + (sample >> 1) - this.stamp(now)) | 0
  }

  /**
   * Ends the connection at the other end's request
   * @param command the disconnect
   * @param time header time of its datagram
   * @param now clock reading in ms
   */
  private depart(command: Command, time: number, now: number): void {
    if (command.reliable) {
      this.acks.push(Command.ack(command, time, this.filler))
    }

    this.fill(now, [])

    if (this.client) {
      const flags =
        this.state === PeerState.CONNECTED
          ? CommandFlag.RELIABLE
          : CommandFlag.UNSEQUENCED
      this.load(this.steer(CommandType.DISCONNECT, flags), now)
    }

    this.emit(now)
    this.finish(EnetClosure.remote(command.reserved))
  }

  /**
   * Resends, pings and sends whatever is due
   * @param now clock reading in ms
   */
  private service(now: number): void {
    if (this.state === PeerState.IDLE || this.state === PeerState.CLOSED) {
      return
    }

    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.due = Infinity
    this.urgent = false

    const late = this.overdue(now)
    if (late === null) {
      this.abort(DisconnectReason.TIMEOUT)
      return
    }

    this.idle(now)
    this.fill(now, late)
    this.emit(now)
    this.wake(this.next())
  }

  /**
   * Commands whose ack is late, or null
   * @param now clock reading in ms
   */
  private overdue(now: number): Flight[] | null {
    const settings = this.settings
    const late: Flight[] = []

    for (const flight of this.flights.values()) {
      if (now < flight.last + flight.wait) continue

      const silence = now - flight.first
      if (silence >= settings.maximumTimeout) return null
      if (flight.wait >= flight.limit && silence >= settings.minimumTimeout) {
        return null
      }

      flight.wait *= 2
      late.push(flight)
    }

    return late
  }

  /**
   * Queues a ping or the closing disconnect
   * @param now clock reading in ms
   */
  private idle(now: number): void {
    if (this.flights.size > 0 || this.queued > 0) return

    if (this.state === PeerState.LEAVING && !this.parted) {
      const reason = this.ending?.reason ?? DisconnectReason.LOGIC
      this.parted = true
      this.enqueue(
        this.control,
        this.steer(
          CommandType.DISCONNECT,
          CommandFlag.RELIABLE,
          undefined,
          reason,
        ),
      )
      return
    }

    if (this.state !== PeerState.CONNECTED) return
    if (now - this.heard < this.settings.pingInterval) return

    this.enqueue(
      this.control,
      this.steer(CommandType.PING, CommandFlag.RELIABLE),
    )
  }

  /**
   * Loads acks, resends and queued commands into datagrams
   * @param now clock reading in ms
   * @param late commands to send again
   */
  private fill(now: number, late: readonly Flight[]): void {
    const acks = this.acks
    this.acks = []

    for (const ack of acks) {
      this.load(ack, now)
    }

    for (const flight of late) {
      flight.last = now
      this.load(flight.command, now)
    }

    for (const lane of this.order) {
      this.drain(lane, now)
    }

    this.drain(this.control, now)
  }

  /**
   * Loads what one channel has queued
   * @param lane the channel
   * @param now clock reading in ms
   */
  private drain(lane: EnetLane, now: number): void {
    const settings = this.settings
    const wait = Math.max(
      settings.resendTimeout,
      this.round + 4 * this.variance,
    )

    while (lane === this.control || this.roomy(lane)) {
      const command = lane.reliables.shift()
      if (command === undefined) break

      const flight = Flight.of(command, now, wait, wait * settings.resendLimit)
      this.flights.set(flight.key, flight)
      this.transit += command.size
      this.queued -= 1
      lane.flying += 1
      this.load(command, now)
    }

    for (const command of lane.unreliables) {
      this.load(command, now)
    }

    this.queued -= lane.unreliables.length
    lane.unreliables.length = 0
  }

  /**
   * Whether the wire has room for another reliable command of a channel
   * @param lane the channel
   */
  private roomy(lane: EnetLane): boolean {
    const settings = this.settings

    return (
      this.transit < settings.maxInTransit && lane.flying < settings.sendWindow
    )
  }

  /**
   * Adds a command to the datagram being built
   * @param command what to add
   * @param now clock reading in ms
   */
  private load(command: Command, now: number): void {
    const full =
      this.filled + command.size > this.budget ||
      this.batch.length >= EnetDatagram.limit
    if (full) this.emit(now)

    this.batch.push(command)
    this.filled += command.size
  }

  /**
   * Sends the datagram being built
   * @param now clock reading in ms
   */
  private emit(now: number): void {
    const batch = this.batch
    if (batch.length === 0) return

    this.batch = []
    this.filled = 0
    this.hooks.transmit(
      this.sealing && this.seal !== null
        ? EnetDatagram.seal(
            this.tag,
            this.token,
            this.stamp(now),
            batch,
            this.seal,
          )
        : EnetDatagram.plain(
            this.tag,
            this.token,
            this.stamp(now),
            batch,
            this.checked,
          ),
    )
  }

  /**
   * Time of the next resend or ping in ms
   */
  private next(): number {
    let next = Infinity
    for (const flight of this.flights.values()) {
      next = Math.min(next, flight.last + flight.wait)
    }

    if (this.state === PeerState.CONNECTED && this.flights.size === 0) {
      next = Math.min(next, this.heard + this.settings.pingInterval)
    }

    return next
  }

  /**
   * Makes sure the peer is serviced by a given time
   * @param at clock reading in ms
   */
  private wake(at: number): void {
    if (this.state === PeerState.CLOSED || at >= this.due) return
    if (this.timer !== null) clearTimeout(this.timer)

    const wait = at - this.settings.clock()

    this.due = at
    if (wait > 0) {
      this.timer = setTimeout(this.tick, wait)
      this.timer.unref()
      return
    }

    this.timer = null
    if (this.listed) return

    this.listed = true
    EnetPeer.ready.push(this)
    if (EnetPeer.roused) return

    EnetPeer.roused = true
    setImmediate((): void => {
      EnetPeer.rouse()
    })
  }

  /**
   * Services every peer with something due this turn
   */
  private static rouse(): void {
    const ready = EnetPeer.ready.splice(0)
    EnetPeer.roused = false

    for (const peer of ready) {
      peer.listed = false
    }

    for (const peer of ready) {
      const now = peer.settings.clock()
      if (peer.due <= now) peer.service(now)
    }
  }

  /**
   * Stops everything and tells the owner
   * @param closure how the connection ended
   */
  private finish(closure: EnetClosure): void {
    if (this.state === PeerState.CLOSED) return
    if (this.timer !== null) clearTimeout(this.timer)

    this.state = PeerState.CLOSED
    this.ending ??= closure
    this.timer = null
    this.acks = []
    this.batch = []
    this.order = []
    this.lanes.clear()
    this.flights.clear()
    this.hooks.closed()
  }
}
