import { DecoderError } from '@netifyjs/netify/errors'

import {
  Arrive,
  Hello,
  Leave,
  Move,
  Refused,
  Resumed,
  RpcReply,
  type Seen,
  State,
  Welcome,
} from '../../control/index.ts'
import type { SchemaType } from '../../schema/index.ts'
import { OwnFeatures } from '../../session/handshake/own/index.ts'
import { resumeFeature } from '../../session/resume/feature/index.ts'
import type { ClientAskOptions } from '../ask/index.ts'
import type { CloseListener } from '../closed/index.ts'
import { ClientConfig } from '../config/index.ts'
import type { EarlyPacket } from '../early/index.ts'
import type { ClientEntities, EntityStore } from '../entities/index.ts'
import { ClientEvents } from '../events/index.ts'
import type { HandshakeListener } from '../greeted/index.ts'
import { ClientInbox, type ClientInboxOptions } from '../inbox/index.ts'
import type { ClientLink, LinkEvents } from '../link/index.ts'
import { MoveMeter } from '../moves/index.ts'
import type { ClientOptions } from '../options/index.ts'
import { ReadyGate } from '../ready/index.ts'
import { ClientResume, type ResumeOutcome } from '../resume/index.ts'
import type { ReconnectBackoff } from '../retry/index.ts'
import { ClientRpc } from '../rpc/index.ts'
import { ClientSession } from '../session/index.ts'
import { ShardTarget } from '../shard/index.ts'
import type { ClientTransport } from '../transport/index.ts'

/**
 * Everything a protocol client does above its transport
 * @class
 */
export abstract class ProtocolClientBase {
  /**
   * Most packets that may overtake the handshake
   */
  private static readonly maxEarly: number = 1024

  /**
   * Opens the connections
   */
  private readonly transport: ClientTransport

  /**
   * Paces reconnect attempts
   */
  private readonly reconnect: ReconnectBackoff

  /**
   * Requests waiting for a reply
   */
  private readonly rpc: ClientRpc

  /**
   * Works out where moves lead
   */
  private readonly shard: ShardTarget

  /**
   * Notices moves that never end
   */
  private readonly moves: MoveMeter

  /**
   * Everyone listening to this client
   */
  private readonly events: ClientEvents

  /**
   * Settles whoever waits for the connection
   */
  private readonly gate: ReadyGate

  /**
   * State of the current connection
   */
  private readonly session: ClientSession

  /**
   * Session that survives a dropped connection, or null
   */
  private readonly resume: ClientResume | null

  /**
   * Copies of the server's entities, or null
   */
  private readonly store: EntityStore | null

  /**
   * What the app reads them through, or null
   */
  private readonly seen: ClientEntities | null

  /**
   * Whether the server is about to hear which frames arrived
   */
  private confirming: boolean

  /**
   * Packets that overtook the handshake
   */
  private early: EarlyPacket[]

  /**
   * Whether the server still has to say which session this is
   */
  private settling: boolean

  /**
   * Whether the session was asked for ahead of the welcome
   */
  private asked: boolean

  /**
   * Whether the server hung up on being asked that early
   */
  private wary: boolean

  /**
   * Address to fall back to after a reroute, or null
   */
  private home: string | null

  /**
   * Inboxes still taking packets
   */
  private readonly inboxes: Set<ClientInbox>

  /**
   * Where links report
   */
  private readonly reports: LinkEvents

  /**
   * Server address in use now
   */
  private url: string

  /**
   * @param url server address
   * @param options settings from the caller
   * @param transport opens the connections
   */
  protected constructor(
    url: string,
    options: ClientOptions,
    transport: ClientTransport,
  ) {
    const config = ClientConfig.resolve(url, options, transport)

    this.transport = transport
    this.reconnect = config.reconnect
    this.rpc = new ClientRpc(
      transport,
      config.rpcTimeout,
      config.maxPendingRpc,
      config.maxRpcBody,
    )
    this.shard = new ShardTarget(
      transport.schemes,
      transport.secure,
      options.resolveShardUrl ?? null,
      options.allowCrossHostMove ?? transport.crossesHosts,
      options.allowDowngrade ?? false,
    )
    this.moves = new MoveMeter()
    this.events = new ClientEvents()
    this.gate = new ReadyGate()
    this.session = new ClientSession()
    this.resume =
      transport.resume === null ? null : new ClientResume(transport.resume)
    this.store = transport.entities?.copies() ?? null
    this.seen = this.store?.view ?? null
    this.confirming = false
    this.early = []
    this.settling = false
    this.asked = false
    this.wary = false
    this.home = null
    this.inboxes = new Set<ClientInbox>()
    this.reports = this.listen()
    this.url = url

    if (this.shard.custom) transport.enableHandoff()

    this.openLink(true)
  }

  /**
   * Whether the link is open and any configured handshake has succeeded
   */
  public get connected(): boolean {
    return this.session.connected
  }

  /**
   * Whether the connection dropped and the session waits for the next one
   */
  public get dropped(): boolean {
    return this.resume?.isDropped ?? false
  }

  /**
   * Entities the player can see
   */
  public get entities(): ClientEntities {
    if (this.seen === null) throw new Error('Protocol has no entities')

    return this.seen
  }

  /**
   * Negotiated handshake version, or null
   */
  public get version(): number | null {
    return this.session.version
  }

  /**
   * Negotiated handshake features
   */
  public get features(): ReadonlySet<string> {
    return this.session.features
  }

  /**
   * Whether a handshake feature was agreed with the server
   * @param feature feature name to check
   */
  public has(feature: string): boolean {
    return this.session.has(feature)
  }

  /**
   * Resolves once the connection is open and any handshake has completed
   */
  public get ready(): Promise<void> {
    if (this.session.connected) return Promise.resolve()
    if (this.session.isClosed())
      return Promise.reject(new Error('Client closed'))

    return this.gate.wait()
  }

  /**
   * Subscribes to inbound packets of one class and returns an unsubscribe callback
   * @param type packet class to listen for
   * @param listener callback invoked with each decoded packet
   */
  public on<P extends object>(
    type: SchemaType<P>,
    listener: (packet: P) => void,
  ): () => void {
    return this.events.on<P>(type, listener)
  }

  /**
   * Keeps every packet from now on for you to await
   * @param options size limit
   */
  public inbox(options: ClientInboxOptions = {}): ClientInbox {
    const inbox = new ClientInbox(options, (): void => {
      this.inboxes.delete(inbox)
    })

    if (this.session.isClosed()) inbox.end(new Error('Client closed'))
    else this.inboxes.add(inbox)

    return inbox
  }

  /**
   * Subscribes to connection open events
   * @param listener callback invoked once ready
   */
  public onOpen(listener: () => void): () => void {
    return this.events.onOpen(listener)
  }

  /**
   * Subscribes to close events
   * @param listener callback invoked with close code and reason
   */
  public onClose(listener: CloseListener): () => void {
    return this.events.onClose(listener)
  }

  /**
   * Subscribes to dropped connections with a session to go back to
   * @param listener callback invoked with close code and reason
   */
  public onDrop(listener: CloseListener): () => void {
    return this.events.onDrop(listener)
  }

  /**
   * Subscribes to sessions picked up again after a drop
   * @param listener callback invoked once packets flow again
   */
  public onReturn(listener: () => void): () => void {
    return this.events.onReturn(listener)
  }

  /**
   * Subscribes to protocol and connection errors
   * @param listener callback invoked with each error
   */
  public onError(listener: (error: Error) => void): () => void {
    return this.events.onError(listener)
  }

  /**
   * Subscribes to handshake completion events
   * @param listener callback invoked with agreed version and features
   */
  public onHandshake(listener: HandshakeListener): () => void {
    return this.events.onHandshake(listener)
  }

  /**
   * Sends a packet, or keeps it for the next connection of a dropped session
   * @param packet outbound packet instance
   */
  public send(packet: object): void {
    if (this.resume?.isOpen === true) {
      this.resume.send(packet)
      return
    }

    const link = this.session.active
    if (!this.session.connected || link === null) {
      throw new Error('Client is not connected')
    }

    link.send(packet)
  }

  /**
   * Sends a correlated RPC request and resolves with the decoded reply packet
   * @param packet outbound request packet
   * @param options optional timeout and abort signal
   */
  public ask<R extends object>(
    packet: object,
    options: ClientAskOptions = {},
  ): Promise<R> {
    if (this.resume?.isOpen === true) {
      return this.rpc.ask<R>(this.resume, packet, options)
    }

    const link = this.session.active
    if (!this.session.connected || link === null) {
      return Promise.reject(new Error('Client is not connected'))
    }

    return this.rpc.ask<R>(link, packet, options)
  }

  /**
   * Permanently closes the client, cancels reconnects and rejects pending RPC calls
   * @param code optional WebSocket close status code
   * @param reason optional close reason text
   */
  public close(code?: number, reason?: string): void {
    if (this.session.isClosed()) return

    this.session.markClosed()
    this.reconnect.cancel()
    this.leave()
    this.resume?.forget()
    this.rpc.abortAll('Client closed')
    this.conclude(new Error('Client closed'))

    const active = this.session.close()
    active?.abandon(code, reason)
  }

  /**
   * Tells the server not to wait for the session
   */
  private leave(): void {
    try {
      this.resume?.leave()
    } catch (cause) {
      this.events.emitError(new Error('Leave failed', { cause }))
    }
  }

  /**
   * Turns link reports into client events
   */
  private listen(): LinkEvents {
    return {
      /**
       * Greets the server
       * @param link connection it happened on
       */
      opened: (link: ClientLink): void => {
        if (this.session.isCurrent(link)) this.handleOpen(link)
      },
      /**
       * Routes a packet
       * @param link connection it happened on
       * @param packet decoded packet
       * @param lane lane it came in on
       */
      received: (link: ClientLink, packet: object, lane: number): void => {
        if (this.session.isCurrent(link)) this.handlePacket(link, packet, lane)
      },
      /**
       * Reports what couldn't be read
       * @param link connection it happened on
       * @param error what was wrong with it
       * @param lane lane it came in on
       */
      garbled: (link: ClientLink, error: Error, lane: number): void => {
        if (!this.session.isCurrent(link)) return

        this.skip(link, lane)
        this.failMessage(link, error)
      },
      /**
       * Counts what was left out
       * @param link connection it happened on
       * @param lane lane it came in on
       */
      skipped: (link: ClientLink, lane: number): void => {
        if (this.session.isCurrent(link)) this.skip(link, lane)
      },
      /**
       * Passes trouble on
       * @param link connection it happened on
       * @param error what went wrong
       */
      failed: (link: ClientLink, error: Error): void => {
        if (!this.session.isCurrent(link)) return
        if (error instanceof DecoderError) this.resume?.forget()

        this.events.emitError(error)
      },
      /**
       * Cleans up and tries again
       * @param link connection it happened on
       * @param code WebSocket close code
       * @param reason text from the other side
       */
      closed: (link: ClientLink, code: number, reason: string): void => {
        if (this.session.isCurrent(link)) this.handleClose(code, reason)
      },
    }
  }

  /**
   * Opens a fresh link to the current address
   * @param initial whether this is the first one
   */
  private openLink(initial = false): void {
    if (this.session.isClosed()) return

    let link: ClientLink
    try {
      link = this.transport.open(this.url, this.reports)
    } catch (cause) {
      if (initial) throw cause

      const error =
        cause instanceof Error
          ? cause
          : new Error('Connection failed', { cause })
      this.session.clearOpenFailure()
      this.events.emitError(error)
      if (!this.session.isClosed() && !this.scheduleReconnect()) {
        this.conclude(error)
      }

      return
    }

    this.session.attach(link)
  }

  /**
   * Counts a packet nobody could read
   * @param link active connection
   * @param lane lane it came in on
   */
  private skip(link: ClientLink, lane: number): void {
    const { resume } = this
    if (resume?.isOpen !== true || !this.session.isGreeted) return
    if (resume.skip(lane)) return

    this.leave()
    resume.forget()
    link.close(1002, 'Packet is invalid')
  }

  /**
   * Greets the server on a new link
   * @param link active connection
   */
  private handleOpen(link: ClientLink): void {
    const { resume } = this
    const terms = this.transport.handshake
    if (terms === null) {
      if (resume === null) {
        this.markReady(link)
        return
      }

      this.settling = true
      this.askForSession(link, resume)
      return
    }

    const returning = resume?.isOpen === true
    try {
      link.transmit(link.control, link.encode(terms.hello(returning)))
    } catch (cause) {
      this.failOpening(link, 'Handshake failed', cause)
      return
    }

    if (!returning || this.wary) return

    this.asked = true
    this.askForSession(link, resume)
  }

  /**
   * Asks for the last session, or a new one
   * @param link active connection
   * @param resume the client's side of it
   */
  private askForSession(link: ClientLink, resume: ClientResume): void {
    try {
      resume.begin(link)
    } catch (cause) {
      this.failOpening(link, 'Resume failed', cause)
    }
  }

  /**
   * Waits for a session once the server agreed to resume
   * @param link active connection
   * @param resume the client's side of it
   */
  private awaitSession(link: ClientLink, resume: ClientResume): void {
    const { asked } = this
    this.asked = false
    this.settling = true
    if (asked) return

    if (resume.isOpen) {
      this.askForSession(link, resume)
      return
    }

    try {
      resume.check(link)
    } catch (cause) {
      this.failOpening(link, 'Resume failed', cause)
    }
  }

  /**
   * Hangs up because the first packets couldn't be sent
   * @param link active connection
   * @param reason what failed
   * @param cause what was thrown
   */
  private failOpening(link: ClientLink, reason: string, cause: unknown): void {
    const error = cause instanceof Error ? cause : new Error(reason, { cause })
    this.events.emitError(error)
    if (!this.session.isCurrent(link)) return

    this.gate.reject(error)
    link.close(1002, reason)
  }

  /**
   * Takes the session the server gave
   * @param link active connection
   * @param reply the server's answer
   */
  private handleResumed(link: ClientLink, reply: Resumed): void {
    const { resume } = this
    if (resume === null) return

    this.settling = false

    let outcome: ResumeOutcome
    try {
      outcome = resume.settle(link, reply)
    } catch (cause) {
      this.giveUp(link, new Error('Replay failed', { cause }))
      return
    }

    if (outcome === 'broken') {
      this.giveUp(link, new Error('Session is lost'))
      return
    }

    if (outcome === 'returned') {
      this.session.markGreeted()
      this.calm()
      this.gate.resolve()
      if (this.events.emitReturn((): boolean => this.session.isCurrent(link))) {
        this.releaseEarly(link)
      }

      return
    }

    if (outcome === 'lost') {
      this.rpc.abortAll('Session is lost')
      this.endSession(1001, 'Session is lost')
      if (!this.session.isCurrent(link)) return
    }

    if (this.markReady(link)) this.emitHandshake(link)
  }

  /**
   * Leaves a session that can't go on
   * @param link active connection
   * @param error why it can't
   */
  private giveUp(link: ClientLink, error: Error): void {
    try {
      link.send(Leave.of({}))
    } catch (cause) {
      this.events.emitError(new Error('Leave failed', { cause }))
    }

    this.events.emitError(error)
    this.lose(1002, 'Session is lost')
    if (this.session.isCurrent(link)) link.close(1002, 'Session is lost')
  }

  /**
   * Gives a session up and tells everyone
   * @param code close code to report
   * @param reason close reason to report
   */
  private lose(code: number, reason: string): void {
    if (this.resume?.isOpen !== true) return

    this.resume.forget()
    this.rpc.abortAll(reason)
    this.endSession(code, reason)
  }

  /**
   * Tells everyone a session ended and forgets its entities
   * @param code close code
   * @param reason why it ended
   */
  private endSession(code: number, reason: string): void {
    this.events.emitClose(code, reason)
    this.store?.restart()
  }

  /**
   * Tells everyone what the handshake agreed on
   * @param link active connection
   */
  private emitHandshake(link: ClientLink): void {
    const { version, features } = this.session
    if (version === null) return

    this.events.emitHandshake(version, [...features], (): boolean =>
      this.session.isCurrent(link),
    )
  }

  /**
   * Handles packets that overtook the handshake
   * @param link active connection
   */
  private releaseEarly(link: ClientLink): void {
    const { early } = this
    if (early.length === 0) return

    this.early = []
    for (const { packet, lane } of early) {
      if (!this.session.isCurrent(link)) return

      this.handlePacket(link, packet, lane)
    }
  }

  /**
   * Marks the active connection ready, sending any pending move token
   * @param link active connection
   */
  private markReady(link: ClientLink): boolean {
    const token = this.session.takeMoveToken()
    if (token !== null) {
      try {
        const arrive = Arrive.of({ token })
        if (this.resume?.isOpen === true) this.resume.send(arrive)
        else link.send(arrive)
      } catch (cause) {
        const error =
          cause instanceof Error
            ? cause
            : new Error('Arrival failed', { cause })
        this.events.emitError(error)
        if (this.session.isCurrent(link)) {
          this.gate.reject(error)
          link.close(1002, 'Arrival failed')
        }

        return false
      }
    }

    this.session.markGreeted()
    this.calm()
    this.gate.resolve()

    if (!this.events.emitOpen((): boolean => this.session.isCurrent(link))) {
      return false
    }

    this.releaseEarly(link)
    return this.session.isCurrent(link)
  }

  /**
   * Routes an inbound packet
   * @param link active connection
   * @param message decoded packet
   * @param lane lane it came in on
   */
  private handlePacket(link: ClientLink, message: object, lane: number): void {
    if (!this.session.isGreeted) {
      this.handleHandshakePacket(link, message, lane)
      return
    }

    const packet =
      this.resume?.isOpen === true
        ? this.unwrap(this.resume, message, lane)
        : message
    if (packet === null) return

    if (packet instanceof RpcReply) {
      this.rpc.settle(packet)
      return
    }

    if (packet instanceof State) {
      this.handleState(link, packet, lane)
      return
    }

    if (packet instanceof Move) {
      this.handleMove(link, packet)
      return
    }

    if (
      packet instanceof Hello ||
      packet instanceof Welcome ||
      packet instanceof Refused ||
      packet instanceof Resumed
    ) {
      const error = new Error('Handshake is repeated')
      this.events.emitError(error)
      if (this.session.isCurrent(link)) {
        link.close(1002, 'Handshake is repeated')
      }

      return
    }

    for (const inbox of this.inboxes) inbox.push(packet)
    this.events.emitPacket(packet)
  }

  /**
   * Takes in changes to entities
   * @param link active connection
   * @param state the changes
   * @param lane lane they came in on
   */
  private handleState(link: ClientLink, state: State, lane: number): void {
    const { store } = this
    if (store === null) return

    let frame: number | null
    try {
      frame = store.apply(state)
    } catch (cause) {
      if (!(cause instanceof DecoderError)) throw cause

      this.leave()
      this.events.emitError(cause)
      this.lose(1002, 'State is invalid')
      if (this.session.isCurrent(link)) link.close(1002, 'State is invalid')
      return
    }

    if (frame === null || frame === 0) return

    if (lane === link.loose) this.confirmSoon(link, store)
    else this.confirm(link, store.seen(frame), link.control)
  }

  /**
   * Confirms every frame of this turn at once
   * @param link active connection
   * @param store copies of the server's entities
   */
  private confirmSoon(link: ClientLink, store: EntityStore): void {
    if (this.confirming) return

    this.confirming = true
    queueMicrotask((): void => {
      this.confirming = false
      try {
        this.confirm(link, store.seen(), link.loose ?? link.control)
      } catch (cause) {
        this.events.emitError(new Error('Confirm failed', { cause }))
      }
    })
  }

  /**
   * Tells the server which frames are here
   * @param link active connection
   * @param seen what's here
   * @param lane lane to answer on
   */
  private confirm(link: ClientLink, seen: Seen, lane: number): void {
    if (!this.session.isCurrent(link) || !link.isOpen) return

    if (this.resume?.isOpen === true) this.resume.sendOn(lane, seen)
    else link.transmit(lane, link.encode(seen))
  }

  /**
   * Takes a packet through the session's log, or gives null
   * @param resume the session
   * @param message decoded packet
   * @param lane lane it came in on
   */
  private unwrap(
    resume: ClientResume,
    message: object,
    lane: number,
  ): object | null {
    if (message instanceof Resumed && message.token === '') {
      resume.forget()
      return null
    }

    try {
      return resume.receive(lane, message)
    } catch (cause) {
      this.events.emitError(
        cause instanceof Error
          ? cause
          : new Error('Decoding failed', { cause }),
      )
      return null
    }
  }

  /**
   * Reports a message decode failure and aborts an unfinished handshake
   * @param link active connection
   * @param error decoding error to report
   */
  private failMessage(link: ClientLink, error: Error): void {
    this.events.emitError(error)
    if (!this.session.isGreeted && this.session.isCurrent(link)) {
      this.gate.reject(error)
      link.close(1002, 'Handshake failed')
    }
  }

  /**
   * Handles the server's Welcome or Refused response before traffic opens
   * @param link active connection
   * @param packet decoded first packet from the server
   * @param lane lane it came in on
   */
  private handleHandshakePacket(
    link: ClientLink,
    packet: object,
    lane: number,
  ): void {
    if (this.settling) {
      if (packet instanceof Resumed) {
        this.handleResumed(link, packet)
        return
      }

      if (packet instanceof Move) {
        this.handleReroute(link, packet)
        return
      }
    }

    if (lane !== link.control && this.holdEarly(packet, lane)) return
    if (this.settling) {
      this.breakOff(link, new Error('Resumed is missing'))
      return
    }

    const terms = this.transport.handshake
    if (terms === null) return

    if (packet instanceof Welcome) {
      const reason = terms.refusal(packet)
      if (reason !== null) {
        const error = new Error(reason)
        this.reconnect.cancel()
        this.session.failPermanently()
        this.events.emitError(error)
        this.conclude(error)
        link.abandon(1000, reason)
        return
      }

      this.session.agree(packet.version, OwnFeatures.without(packet.features))
      link.settle(packet.version, packet.features)
      this.wary = false
      if (this.resume !== null && packet.features.includes(resumeFeature)) {
        this.awaitSession(link, this.resume)
        return
      }

      this.asked = false
      this.lose(1001, 'Session is lost')
      if (!this.session.isCurrent(link)) return
      if (this.markReady(link)) this.emitHandshake(link)

      return
    }

    if (packet instanceof Refused) {
      this.events.emitPacket(packet)
      if (!this.session.isCurrent(link)) return

      const error = new Error(
        packet.reason.length > 0 ? packet.reason : 'Version is refused',
        { cause: packet },
      )
      this.reconnect.cancel()
      this.session.failPermanently()
      this.events.emitError(error)
      this.conclude(error)
      link.abandon(1000, 'Version refused')
      return
    }

    this.breakOff(link, new Error('Welcome is missing'))
  }

  /**
   * Hangs up on a server that broke the handshake
   * @param link active connection
   * @param error what it did wrong
   */
  private breakOff(link: ClientLink, error: Error): void {
    this.events.emitError(error)
    if (!this.session.isCurrent(link)) return

    this.gate.reject(error)
    link.close(1002, error.message)
  }

  /**
   * Keeps a packet that overtook the handshake, false if it can't
   * @param packet decoded packet
   * @param lane lane it came in on
   */
  private holdEarly(packet: object, lane: number): boolean {
    if (
      packet instanceof Welcome ||
      packet instanceof Refused ||
      this.early.length >= ProtocolClientBase.maxEarly
    ) {
      return false
    }

    this.early.push({ packet, lane })
    return true
  }

  /**
   * Goes to the shard that has the session
   * @param link connection to leave
   * @param move where the shard is
   */
  private handleReroute(link: ClientLink, move: Move): void {
    let target: string
    try {
      target = this.shard.resolve(this.url, move.host, move.port)
    } catch (cause) {
      this.breakOff(link, new Error('Shard URL is invalid', { cause }))
      return
    }

    this.reset()
    link.abandon(1000, 'Moved')
    this.home ??= this.url
    this.follow(target)
  }

  /**
   * Connects to another shard, after a break if it keeps happening
   * @param url where the shard is
   */
  private follow(url: string): void {
    this.url = url
    if (this.moves.take(performance.now())) {
      this.openLink()
      return
    }

    const error = new Error('Too many moves')
    this.events.emitError(error)
    if (this.session.isClosed() || this.scheduleReconnect()) return
    if (this.resume?.isOpen !== true) this.endSession(1002, error.message)

    this.conclude(error)
  }

  /**
   * Starts the reconnect delays over once things are quiet
   */
  private calm(): void {
    if (!this.moves.isBusy(performance.now())) this.reconnect.reset()
  }

  /**
   * Forgets the current connection
   */
  private reset(): void {
    this.session.reset()
    this.settling = false
    this.asked = false
    this.early = []
  }

  /**
   * Redirects the client to another shard upon receiving a Move packet
   * @param link connection to leave
   * @param move shard target and token
   */
  private handleMove(link: ClientLink, move: Move): void {
    let nextUrl: string
    try {
      nextUrl = this.shard.resolve(this.url, move.host, move.port)
    } catch (cause) {
      this.events.emitError(
        cause instanceof Error
          ? cause
          : new Error('Shard URL is invalid', { cause }),
      )
      return
    }

    this.resume?.forget()
    this.rpc.abortAll('Connection moved')
    this.reconnect.cancel()
    this.reset()
    link.abandon(1000, 'Moved')
    this.store?.restart()

    this.events.emitPacket(move)
    if (this.session.isClosed() || this.session.hasLink()) return

    this.home = null
    this.session.queueMove(move.token)
    this.follow(nextUrl)
  }

  /**
   * Cleans up after a link closes and plans the next one
   * @param code WebSocket close status code
   * @param reason close reason text
   */
  private handleClose(code: number, reason: string): void {
    if (this.home !== null && !this.session.isGreeted) this.url = this.home
    if (this.asked) this.wary = true

    this.reset()

    const { resume } = this
    if (resume?.isOpen === true) {
      const known = resume.isDropped
      resume.detach()
      if (!known) this.events.emitDrop(code, reason)
    } else {
      this.rpc.abortAll('Connection closed')
      this.endSession(code, reason)
    }

    if (this.session.isClosed()) return
    if (this.scheduleReconnect()) return

    this.conclude(new Error('Connection closed'))
  }

  /**
   * Fails everyone still waiting on this client
   * @param error why it's over
   */
  private conclude(error: Error): void {
    this.lose(1006, error.message)
    this.store?.restart()
    this.gate.reject(error)
    for (const inbox of [...this.inboxes]) inbox.end(error)
  }

  /**
   * Schedules the next reconnect attempt
   */
  private scheduleReconnect(): boolean {
    return this.reconnect.schedule((): void => {
      this.openLink()
    })
  }
}
