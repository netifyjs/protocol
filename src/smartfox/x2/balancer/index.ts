import {
  ConsoleLogger,
  type Logger,
  type ShardLink,
  type ShardMap,
} from '@netifyjs/netify'

import { Courier } from '../../../scale/courier/index.ts'
import { Handoff, type HandoffReturn } from '../../../scale/handoff/index.ts'
import type {
  Authenticator,
  ClusterBalancer,
  GameNode,
} from '../config/index.ts'
import type { LoginAttempt } from '../login/attempt/index.ts'
import { LoginVerdict } from '../login/verdict/index.ts'
import { ErrorCode } from '../packet/error/codes/index.ts'

/**
 * How players are sent between shards
 */
export type ShardBalancerOptions = {
  /**
   * Connects the shards
   */
  readonly link: ShardLink

  /**
   * Gives each shard its port
   */
  readonly shards: ShardMap

  /**
   * Host name clients reach every shard on
   */
  readonly host: string

  /**
   * Zone players log into on their new shard
   */
  readonly zone: string

  /**
   * Goes in front of the link topics the balancer uses
   */
  readonly topic?: string

  /**
   * What travels with a player, their name by default
   * @param userName who's being sent
   * @param request the cluster request that asked for it
   */
  readonly state?: (userName: string, request: object) => unknown

  /**
   * Decides the login of a player who arrived with their state
   * @param attempt what the client sent
   * @param state what travelled with them
   */
  readonly admit?: (
    attempt: LoginAttempt,
    state: unknown,
  ) => LoginVerdict | Promise<LoginVerdict>

  /**
   * Hears about players who never arrived
   */
  readonly returned?: HandoffReturn<unknown>

  /**
   * Hears about handoffs that failed
   */
  readonly logger?: Logger
}

/**
 * Sends players straight to the port of the shard that owns a zone
 * @class
 */
export class ShardBalancer {
  /**
   * Goes in front of the link topics the balancer uses by default
   */
  public static readonly topic: string = 'netify:protocol:smartfox2x:handoff'

  /**
   * How players are sent between shards
   */
  private readonly options: ShardBalancerOptions

  /**
   * Holds the state of players on their way to another shard
   */
  private readonly handoff: Handoff

  /**
   * Hears about handoffs that failed
   */
  private readonly logger: Logger

  /**
   * @param options how players are sent between shards
   */
  private constructor(options: ShardBalancerOptions) {
    this.options = options
    this.logger = options.logger ?? new ConsoleLogger()
    this.handoff = Handoff.of<unknown>(
      Courier.of(options.link, options.topic ?? ShardBalancer.topic),
      options.returned ?? null,
    )
  }

  /**
   * A balancer over a link's shards
   * @param options how players are sent between shards
   */
  public static of(options: ShardBalancerOptions): ShardBalancer {
    if (options.shards.count !== options.link.count) {
      throw new RangeError('Shard count is invalid')
    }

    return new ShardBalancer(options)
  }

  /**
   * The balancer a lobby zone's config takes
   */
  public get cluster(): ClusterBalancer {
    return (userName: string, request: object): Promise<GameNode | null> =>
      this.route(userName, request)
  }

  /**
   * Hands a player off and says where they go, or null
   * @param userName who's being sent
   * @param request the cluster request that asked for it
   */
  public async route(
    userName: string,
    request: object,
  ): Promise<GameNode | null> {
    const { shards, host, zone } = this.options
    const shard = shards.shardOf(zone)
    const state: unknown = this.options.state?.(userName, request) ?? {
      name: userName,
    }

    const token = await this.handoff.depart(shard, userName, state)
    if (token === null) return null

    return { host, port: shards.portOf(shard), zone, token }
  }

  /**
   * An authenticator that lets handed off players in with their token
   * @param fallback checks every other login, or null
   */
  public authenticator(fallback: Authenticator | null = null): Authenticator {
    return async (attempt: LoginAttempt): Promise<LoginVerdict> => {
      const token = this.handoff.tokenOf(attempt.name)
      if (token !== null && attempt.matches(token)) return this.admit(attempt)
      if (fallback !== null) return fallback(attempt)

      return LoginVerdict.refuse(ErrorCode.LOGIN_BAD_PASSWORD, [attempt.name])
    }
  }

  /**
   * Waits for every handed off player to leave
   */
  public drain(): Promise<void> {
    return this.handoff.drain()
  }

  /**
   * Takes an arriving player's state and decides their login
   * @param attempt what the client sent
   */
  private async admit(attempt: LoginAttempt): Promise<LoginVerdict> {
    const state: unknown = await this.handoff
      .arrive(attempt.name)
      .catch((err: unknown): null => {
        this.logger.warn({ err }, 'Handoff failed')
        return null
      })

    if (state === null) {
      return LoginVerdict.refuse(ErrorCode.LOGIN_BAD_PASSWORD, [attempt.name])
    }

    return this.options.admit?.(attempt, state) ?? LoginVerdict.accept()
  }
}
