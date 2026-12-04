import * as SFS2X from 'sfs2x-api'

/**
 * What the official client hands its listeners
 */
export type OfficialEvent = {
  /**
   * Whether a connection attempt worked
   */
  readonly success?: boolean

  /**
   * Room the event is about
   */
  readonly room?: SFS2X.SFSRoom

  /**
   * Rooms a search found
   */
  readonly rooms?: SFS2X.SFSRoom[]

  /**
   * User the event is about
   */
  readonly user?: SFS2X.SFSUser

  /**
   * Who sent a message
   */
  readonly sender?: SFS2X.SFSUser

  /**
   * Text of a message
   */
  readonly message?: string

  /**
   * Buddy the event is about
   */
  readonly buddy?: SFS2X.SFSBuddy

  /**
   * Names of the variables that changed
   */
  readonly changedVars?: string[]

  /**
   * Command of an extension response
   */
  readonly cmd?: string

  /**
   * Parameters of an extension response
   */
  readonly params?: SFS2X.SFSObject

  /**
   * Code of an error
   */
  readonly errorCode?: number

  /**
   * Text of an error
   */
  readonly errorMessage?: string

  /**
   * Average round trip in ms
   */
  readonly lagValue?: number

  /**
   * Why the connection ended
   */
  readonly reason?: string
}

/**
 * SmartFoxServer's own JavaScript client, with events you can await
 * @class
 */
export class OfficialClient {
  /**
   * The client itself
   */
  public readonly sfs: SFS2X.SmartFox

  /**
   * Events that arrived and weren't asked for yet, by type
   */
  private readonly arrived: Map<string, OfficialEvent[]>

  /**
   * Who's waiting for an event, by type
   */
  private readonly waiting: Map<string, ((event: OfficialEvent) => void)[]>

  /**
   * @param port where the server's WebSocket endpoint listens
   */
  private constructor(port: number) {
    this.sfs = new SFS2X.SmartFox({
      /**
       * Loopback only
       */
      host: '127.0.0.1',
      /**
       * Where the server's WebSocket endpoint listens
       */
      port,
    })
    this.arrived = new Map<string, OfficialEvent[]>()
    this.waiting = new Map<string, ((event: OfficialEvent) => void)[]>()

    for (const source of [SFS2X.SFSEvent, SFS2X.SFSBuddyEvent]) {
      for (const key of Object.getOwnPropertyNames(source)) {
        const type: unknown = Reflect.get(source, key)
        if (typeof type !== 'string') continue

        this.sfs.addEventListener(
          type,
          (event: OfficialEvent): void => {
            this.take(type, event)
          },
          this,
        )
      }
    }
  }

  /**
   * Connects and logs into a zone
   * @param port where the server's WebSocket endpoint listens
   * @param name who to log in as
   * @param zone which zone to log into
   */
  public static async named(
    port: number,
    name: string,
    zone = 'game',
  ): Promise<OfficialClient> {
    const client = new OfficialClient(port)

    client.sfs.connect()
    await client.next(SFS2X.SFSEvent.CONNECTION)

    client.send(new SFS2X.LoginRequest(name, '', undefined, zone))
    await client.next(SFS2X.SFSEvent.LOGIN)

    return client
  }

  /**
   * Sends a request
   * @param request what to send
   */
  public send(request: object): void {
    this.sfs.send(request)
  }

  /**
   * Sends a request and waits for one event
   * @param request what to send
   * @param type event type to wait for
   */
  public ask(request: object, type: string): Promise<OfficialEvent> {
    this.send(request)

    return this.next(type)
  }

  /**
   * The next event of a type
   * @param type event type to wait for
   */
  public next(type: string): Promise<OfficialEvent> {
    const event = this.arrived.get(type)?.shift()
    if (event !== undefined) return Promise.resolve(event)

    const pending = Promise.withResolvers<OfficialEvent>()
    const waiting = this.waiting.get(type) ?? []
    waiting.push(pending.resolve)
    this.waiting.set(type, waiting)

    return pending.promise
  }

  /**
   * Hands an event to whoever waits for it, or keeps it
   * @param type event type
   * @param event what arrived
   */
  private take(type: string, event: OfficialEvent): void {
    const waiter = this.waiting.get(type)?.shift()
    if (waiter !== undefined) {
      waiter(event)
      return
    }

    const arrived = this.arrived.get(type) ?? []
    arrived.push(event)
    this.arrived.set(type, arrived)
  }
}
