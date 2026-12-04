import { Courier } from '../courier/index.ts'

/**
 * Hears about a player who never arrived on their new shard
 * @param key who they are
 * @param state what was handed off
 */
export type HandoffReturn<S> = (key: string, state: S) => void

/**
 * A player on their way here
 */
type Expected = {
  /**
   * Claims their state
   */
  readonly token: string

  /**
   * Shard they're coming from
   */
  readonly from: number

  /**
   * Forgets them if they never show up
   */
  readonly timer: Timer
}

/**
 * A player this shard sent away
 */
type Departed<S> = {
  /**
   * Claims their state
   */
  readonly token: string

  /**
   * Forgets them once nobody could still come back
   */
  readonly timer: Timer

  /**
   * Their state if it already came back, or null
   */
  kept: Kept<S> | null
}

/**
 * State taken back from a handoff that failed
 */
type Kept<S> = {
  /**
   * What was handed off
   */
  readonly state: S
}

/**
 * Word of a player on their way, as it crosses the link
 */
type Notice = readonly [key: string, token: string]

/**
 * Sends players straight to another shard with their state waiting for them
 * @class
 */
export class Handoff<S = unknown> {
  /**
   * How long an expected player is remembered, in ms
   */
  private static readonly patience: number = 30_000

  /**
   * Carries word of players between shards
   */
  private readonly courier: Courier

  /**
   * Hears about players who never arrived, or null
   */
  private readonly returned: HandoffReturn<S> | null

  /**
   * Players on their way here, by key
   */
  private readonly expected: Map<string, Expected>

  /**
   * Players this shard sent away, by key
   */
  private readonly departed: Map<string, Departed<S>>

  /**
   * @param courier carries word of players between shards
   * @param returned hears about players who never arrived, or null
   */
  private constructor(courier: Courier, returned: HandoffReturn<S> | null) {
    this.courier = courier
    this.returned = returned
    this.expected = new Map<string, Expected>()
    this.departed = new Map<string, Departed<S>>()

    this.courier
      .answer('expect', (data: unknown, from: number): true => {
        const [key, token] = data as Notice
        this.expect(key, token, from)

        return true
      })
      .on('failed', (data: unknown): void => {
        const [key, token] = data as Notice
        void this.recall(key, token)
      })
  }

  /**
   * A handoff desk for one prefix
   * @param courier carries word of players between shards
   * @param returned hears about players who never arrived, or null
   */
  public static of<S>(
    courier: Courier,
    returned: HandoffReturn<S> | null = null,
  ): Handoff<S> {
    return new Handoff<S>(courier, returned)
  }

  /**
   * Keeps a player's state for their new shard and gives their token, or null
   * @param shard where they're going
   * @param key who they are
   * @param state anything structured clone can copy
   */
  public async depart(
    shard: number,
    key: string,
    state: S,
  ): Promise<string | null> {
    const token = this.courier.link.handoff(shard, state)
    const notice: Notice = [key, token]

    try {
      await this.courier.ask<true>(shard, 'expect', notice)
    } catch (cause) {
      await this.courier.link.recall<S>(token)
      if (cause instanceof Error && cause.message === Courier.down) return null

      throw new Error('Handoff failed', { cause })
    }

    this.remember(key, token)
    return token
  }

  /**
   * The token a player on their way here was given, or null
   * @param key who they are
   */
  public tokenOf(key: string): string | null {
    return (
      this.expected.get(key)?.token ?? this.departed.get(key)?.token ?? null
    )
  }

  /**
   * Takes the state of a player who arrived or came back, or null
   * @param key who they are
   */
  public async arrive(key: string): Promise<S | null> {
    const expected = this.expected.get(key)
    if (expected === undefined) return this.takeBack(key)

    clearTimeout(expected.timer)
    this.expected.delete(key)

    let state: S | null
    try {
      state = await this.courier.link.claim<S>(expected.token)
    } catch (cause) {
      this.fail(key, expected)
      throw new Error('Handoff failed', { cause })
    }

    if (state === null) this.fail(key, expected)
    return state
  }

  /**
   * Waits for every handed off player to leave
   */
  public drain(): Promise<void> {
    return this.courier.link.drain()
  }

  /**
   * Remembers a player this shard sent away
   * @param key who they are
   * @param token claims their state
   */
  private remember(key: string, token: string): void {
    const known = this.departed.get(key)
    if (known !== undefined) clearTimeout(known.timer)

    const timer = setTimeout((): void => {
      if (this.departed.get(key)?.token === token) this.departed.delete(key)
    }, Handoff.patience)
    timer.unref()

    this.departed.set(key, { token, timer, kept: null })
  }

  /**
   * Gives a player who came back the state they left with, or null
   * @param key who they are
   */
  private async takeBack(key: string): Promise<S | null> {
    const departed = this.departed.get(key)
    if (departed === undefined) return null

    clearTimeout(departed.timer)
    this.departed.delete(key)
    if (departed.kept !== null) return departed.kept.state

    return this.courier.link.recall<S>(departed.token)
  }

  /**
   * Remembers a player on their way here
   * @param key who they are
   * @param token claims their state
   * @param from the shard they're coming from
   */
  private expect(key: string, token: string, from: number): void {
    const known = this.expected.get(key)
    if (known !== undefined) clearTimeout(known.timer)

    const timer = setTimeout((): void => {
      if (this.expected.get(key)?.token === token) this.expected.delete(key)
    }, Handoff.patience)
    timer.unref()

    this.expected.set(key, { token, from, timer })
  }

  /**
   * Tells a player's old shard they never arrived
   * @param key who they are
   * @param expected what was known about them
   */
  private fail(key: string, expected: Expected): void {
    const notice: Notice = [key, expected.token]
    this.courier.tell(expected.from, 'failed', notice)
  }

  /**
   * Takes back a player who never arrived
   * @param key who they are
   * @param token from depart
   */
  private async recall(key: string, token: string): Promise<void> {
    const state = await this.courier.link.recall<S>(token)
    if (state === null) return

    const departed = this.departed.get(key)
    if (departed?.token === token) departed.kept = { state }

    this.returned?.(key, state)
  }
}
