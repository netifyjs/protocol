/**
 * Which room a hook is about
 */
export type HookGame = {
  /**
   * Name of the room
   */
  readonly gameId: string

  /**
   * Value of the AppId field
   */
  readonly appId: string

  /**
   * Value of the AppVersion field
   */
  readonly appVersion: string

  /**
   * Value of the Region field
   */
  readonly region: string
}

/**
 * Who a hook is about
 */
export type HookActor = {
  /**
   * Actor number, -1 for none
   */
  readonly number: number

  /**
   * User id of the client
   */
  readonly userId: string

  /**
   * Name the client goes by, or empty
   */
  readonly nickname: string

  /**
   * Values custom authentication left in the token, or null
   */
  readonly authCookie: Readonly<Record<string, unknown>> | null
}

/**
 * Every field a hook may carry, as the plugin's request class names them
 */
type HookFields = {
  /**
   * Seats still kept as the room closes
   */
  readonly ActorCount?: number

  /**
   * Actor number
   */
  readonly ActorNr?: number

  /**
   * Whether the join may make the room
   */
  readonly CreateIfNotExists?: boolean

  /**
   * Options of the request that makes the room
   */
  readonly CreateOptions?: unknown

  /**
   * Content of a forwarded event
   */
  readonly Data?: unknown

  /**
   * Properties of a forwarded change
   */
  readonly Properties?: unknown

  /**
   * Whether the seat is kept
   */
  readonly IsInactive?: boolean

  /**
   * Leave reason code as text
   */
  readonly Reason?: string

  /**
   * The whole room, or null
   */
  readonly State?: unknown

  /**
   * What happened
   */
  readonly Type: string

  /**
   * User id of the client
   */
  readonly UserId?: string

  /**
   * Name the client goes by
   */
  readonly Nickname?: string

  /**
   * Values custom authentication left in the token, or null
   */
  readonly AuthCookie?: Readonly<Record<string, unknown>> | null

  /**
   * Code of a forwarded event
   */
  readonly EvCode?: number

  /**
   * Actor whose properties changed
   */
  readonly TargetActor?: number
}

/**
 * One POST to the web service
 * @class
 */
export class HookRequest {
  /**
   * Where it goes
   */
  public readonly url: string

  /**
   * Its JSON body
   */
  public readonly body: string

  /**
   * @param url where it goes
   * @param game which room it's about
   * @param fields what it says
   */
  private constructor(url: string, game: HookGame, fields: HookFields) {
    this.url = url
    this.body = JSON.stringify(HookRequest.ordered(game, fields))
  }

  /**
   * The fields in the order the plugin writes them, nulls left out
   * @param game which room it's about
   * @param fields what the hook says
   */
  private static ordered(
    game: HookGame,
    fields: HookFields,
  ): Record<string, unknown> {
    const all: Record<string, unknown> = {
      ActorCount: fields.ActorCount,
      ActorNr: fields.ActorNr,
      AppVersion: game.appVersion,
      AppId: game.appId,
      CreateIfNotExists: fields.CreateIfNotExists,
      CreateOptions: fields.CreateOptions,
      Data: fields.Data,
      Properties: fields.Properties,
      GameId: game.gameId,
      IsInactive: fields.IsInactive,
      Reason: fields.Reason,
      Region: game.region,
      State: fields.State,
      Type: fields.Type,
      UserId: fields.UserId,
      Nickname: fields.Nickname,
      AuthCookie: fields.AuthCookie,
      EvCode: fields.EvCode,
      TargetActor: fields.TargetActor,
    }

    return Object.fromEntries<unknown>(
      Object.entries(all).filter(
        (entry: [string, unknown]): boolean =>
          entry[1] !== undefined && entry[1] !== null,
      ),
    )
  }

  /**
   * Tells the web service about a new room
   * @param url where it goes
   * @param game which room
   * @param creator who made it
   * @param options options of the create request
   */
  public static create(
    url: string,
    game: HookGame,
    creator: HookActor,
    options: unknown,
  ): HookRequest {
    const fields: HookFields = {
      Type: 'Create',
      UserId: creator.userId,
      Nickname: creator.nickname,
      ActorNr: 1,
      CreateOptions: options,
      AuthCookie: creator.authCookie,
    }

    return new HookRequest(url, game, fields)
  }

  /**
   * Asks the web service for a saved room
   * @param url where it goes
   * @param game which room
   * @param joiner who wants in
   * @param createIfNotExists whether the join may make the room
   * @param options options of the join request
   */
  public static load(
    url: string,
    game: HookGame,
    joiner: HookActor,
    createIfNotExists: boolean,
    options: unknown,
  ): HookRequest {
    const fields: HookFields = {
      Type: 'Load',
      UserId: joiner.userId,
      Nickname: joiner.nickname,
      ActorNr: joiner.number,
      CreateIfNotExists: createIfNotExists,
      CreateOptions: options,
      AuthCookie: joiner.authCookie,
    }

    return new HookRequest(url, game, fields)
  }

  /**
   * Tells the web service who joined
   * @param url where it goes
   * @param game which room
   * @param joiner who got in
   */
  public static join(
    url: string,
    game: HookGame,
    joiner: HookActor,
  ): HookRequest {
    const fields: HookFields = {
      Type: 'Join',
      UserId: joiner.userId,
      Nickname: joiner.nickname,
      ActorNr: joiner.number,
      AuthCookie: joiner.authCookie,
    }

    return new HookRequest(url, game, fields)
  }

  /**
   * Tells the web service who left
   * @param url where it goes
   * @param game which room
   * @param leaver who left
   * @param type name of the leave reason
   * @param reason leave reason code
   * @param inactive whether the seat is kept
   */
  public static leave(
    url: string,
    game: HookGame,
    leaver: HookActor,
    type: string,
    reason: number,
    inactive: boolean,
  ): HookRequest {
    const fields: HookFields = {
      Type: type,
      UserId: leaver.userId,
      Nickname: leaver.nickname,
      ActorNr: leaver.number,
      IsInactive: inactive,
      Reason: String(reason),
      AuthCookie: leaver.authCookie,
    }

    return new HookRequest(url, game, fields)
  }

  /**
   * Forwards a raised event
   * @param url where it goes
   * @param game which room
   * @param sender who raised it
   * @param code event code
   * @param data content as JSON, or null
   * @param state the whole room, or null
   */
  public static event(
    url: string,
    game: HookGame,
    sender: HookActor,
    code: number,
    data: unknown,
    state: unknown,
  ): HookRequest {
    const fields: HookFields = {
      Type: 'Event',
      UserId: sender.userId,
      Nickname: sender.nickname,
      ActorNr: sender.number,
      Data: data,
      State: state,
      AuthCookie: sender.authCookie,
      EvCode: code,
    }

    return new HookRequest(url, game, fields)
  }

  /**
   * Forwards a property change
   * @param url where it goes
   * @param game which room
   * @param sender who made it
   * @param target actor whose properties changed, 0 for the room
   * @param properties what was written, as JSON
   * @param state the whole room, or null
   */
  public static properties(
    url: string,
    game: HookGame,
    sender: HookActor,
    target: number,
    properties: unknown,
    state: unknown,
  ): HookRequest {
    const fields: HookFields = {
      ...(target === 0 ? {} : { TargetActor: target }),
      Type: target === 0 ? 'Game' : 'Actor',
      UserId: sender.userId,
      Nickname: sender.nickname,
      ActorNr: sender.number,
      Properties: properties,
      State: state,
      AuthCookie: sender.authCookie,
    }

    return new HookRequest(url, game, fields)
  }

  /**
   * Tells the web service a room closed
   * @param url where it goes
   * @param game which room
   * @param actorCount seats still kept
   * @param state the whole room, or null
   */
  public static close(
    url: string,
    game: HookGame,
    actorCount: number,
    state: unknown,
  ): HookRequest {
    const fields: HookFields = {
      Type: actorCount > 0 ? 'Save' : 'Close',
      ActorCount: actorCount,
      State: state,
    }

    return new HookRequest(url, game, fields)
  }
}
