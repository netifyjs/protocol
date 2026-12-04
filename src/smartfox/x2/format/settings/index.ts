import type { SfsObject } from '../../data/object/index.ts'
import { MatchExpression } from '../../entity/match/index.ts'
import { Room } from '../../entity/room/index.ts'
import type {
  GameSettings,
  MMOSettings,
  RoomEvents,
  RoomExtension,
  RoomPermissions,
  RoomSettings,
} from '../../entity/settings/index.ts'
import { RoomVariable } from '../../entity/variable/room/index.ts'
import { Vec3D } from '../../entity/vector/index.ts'

/**
 * Reads and writes the keys that describe a room to create
 * @class
 */
export class RoomSettingsFormat {
  /**
   * Settings for a room, with the defaults both clients use
   * @param name room name
   * @param overrides whatever differs from the defaults
   */
  public static defaults(
    name: string,
    overrides: Partial<RoomSettings> = {},
  ): RoomSettings {
    return {
      name,
      password: '',
      groupId: Room.defaultGroup,
      isGame: false,
      maxUsers: 10,
      maxSpectators: 0,
      maxVariables: 5,
      allowOwnerOnlyInvitation: true,
      variables: [],
      permissions: null,
      events: null,
      extension: null,
      mmo: null,
      game: null,
      ...overrides,
    }
  }

  /**
   * Game settings with the defaults both clients use
   * @param overrides whatever differs from the defaults
   */
  public static game(overrides: Partial<GameSettings> = {}): GameSettings {
    return {
      isPublic: true,
      minPlayersToStartGame: 2,
      invitedPlayers: [],
      searchableRooms: [],
      invitationExpiryTime: 15,
      leaveLastJoinedRoom: true,
      notifyGameStarted: false,
      playerMatchExpression: null,
      spectatorMatchExpression: null,
      invitationParams: null,
      ...overrides,
    }
  }

  /**
   * Reads the settings a create request carries
   * @param params the message's parameters
   */
  public read(params: SfsObject): RoomSettings {
    return {
      name: params.getUtfString('n') ?? '',
      password: params.getUtfString('p') ?? '',
      groupId: params.getUtfString('g') ?? Room.defaultGroup,
      isGame: params.getBool('ig') ?? false,
      maxUsers: params.getNumber('mu') ?? 10,
      maxSpectators: params.getNumber('ms') ?? 0,
      maxVariables: params.getNumber('mv') ?? 5,
      allowOwnerOnlyInvitation: params.getBool('aji') ?? true,
      variables: RoomVariable.fromList(params.getSfsArray('rv')),
      permissions: this.permissions(params.getBoolArray('pm')),
      events: this.events(params.getBoolArray('ev')),
      extension: this.extension(params),
      mmo: this.mmo(params),
      game: this.gameOf(params),
    }
  }

  /**
   * Writes the settings in the order both clients do
   * @param settings what to send
   * @param params the message's parameters
   */
  public write(settings: RoomSettings, params: SfsObject): void {
    params
      .putUtfString('n', settings.name)
      .putUtfString('g', settings.groupId)
      .putUtfString('p', settings.password)
      .putBool('ig', settings.isGame)
      .putShort('mu', settings.maxUsers)
      .putShort('ms', settings.maxSpectators)
      .putShort('mv', settings.maxVariables)
      .putBool('aji', settings.allowOwnerOnlyInvitation)

    if (settings.variables.length > 0) {
      params.putSfsArray('rv', RoomVariable.toList(settings.variables))
    }

    if (settings.permissions !== null) {
      params.putBoolArray('pm', [
        settings.permissions.allowNameChange,
        settings.permissions.allowPasswordStateChange,
        settings.permissions.allowPublicMessages,
        settings.permissions.allowResizing,
      ])
    }

    if (settings.events !== null) {
      params.putBoolArray('ev', [
        settings.events.allowUserEnter,
        settings.events.allowUserExit,
        settings.events.allowUserCountChange,
        settings.events.allowUserVariablesUpdate,
      ])
    }

    if (settings.extension !== null) {
      params
        .putUtfString('xn', settings.extension.id)
        .putUtfString('xc', settings.extension.className)
      if (settings.extension.propertiesFile !== '') {
        params.putUtfString('xp', settings.extension.propertiesFile)
      }
    }

    if (settings.mmo !== null) this.writeMmo(settings.mmo, params)
  }

  /**
   * Writes the keys a managed game adds
   * @param game what to send
   * @param params the message's parameters
   */
  public writeGame(game: GameSettings, params: SfsObject): void {
    params
      .putBool('gip', game.isPublic)
      .putShort('gmp', game.minPlayersToStartGame)
      .putShort('gie', game.invitationExpiryTime)
      .putBool('glr', game.leaveLastJoinedRoom)
      .putBool('gns', game.notifyGameStarted)

    if (game.playerMatchExpression !== null) {
      params.putSfsArray('gpme', game.playerMatchExpression.toArray())
    }

    if (game.spectatorMatchExpression !== null) {
      params.putSfsArray('gsme', game.spectatorMatchExpression.toArray())
    }

    params
      .putIntArray('ginp', game.invitedPlayers)
      .putUtfStringArray('gsr', game.searchableRooms)
    if (game.invitationParams !== null) {
      params.putSfsObject('ip', game.invitationParams)
    }
  }

  /**
   * Writes the keys an MMO room adds
   * @param mmo what to send
   * @param params the message's parameters
   */
  private writeMmo(mmo: MMOSettings, params: SfsObject): void {
    const float = mmo.defaultAOI.float

    mmo.defaultAOI.put(params, 'maoi', float)
    if (mmo.lowerLimit !== null && mmo.higherLimit !== null) {
      mmo.lowerLimit.put(params, 'mllm', float)
      mmo.higherLimit.put(params, 'mlhm', float)
    }

    params
      .putShort('muls', mmo.userMaxLimboSeconds)
      .putShort('mpum', mmo.proximityListUpdateMillis)
      .putBool('msep', mmo.sendAOIEntryPoint)
  }

  /**
   * The four permission flags, or null
   * @param flags what travelled under the permissions key
   */
  private permissions(
    flags: readonly boolean[] | null,
  ): RoomPermissions | null {
    if (flags === null) return null

    return {
      allowNameChange: flags[0] ?? false,
      allowPasswordStateChange: flags[1] ?? false,
      allowPublicMessages: flags[2] ?? false,
      allowResizing: flags[3] ?? false,
    }
  }

  /**
   * The four event flags, or null
   * @param flags what travelled under the events key
   */
  private events(flags: readonly boolean[] | null): RoomEvents | null {
    if (flags === null) return null

    return {
      allowUserEnter: flags[0] ?? false,
      allowUserExit: flags[1] ?? false,
      allowUserCountChange: flags[2] ?? false,
      allowUserVariablesUpdate: flags[3] ?? false,
    }
  }

  /**
   * The extension a room asks for, or null
   * @param params the message's parameters
   */
  private extension(params: SfsObject): RoomExtension | null {
    const id = params.getUtfString('xn')
    const className = params.getUtfString('xc')
    if (id === null || className === null) return null

    return { id, className, propertiesFile: params.getUtfString('xp') ?? '' }
  }

  /**
   * The MMO keys, or null
   * @param params the message's parameters
   */
  private mmo(params: SfsObject): MMOSettings | null {
    const defaultAOI = Vec3D.fromEntry(params.entry('maoi'))
    if (defaultAOI === null) return null

    return {
      defaultAOI,
      lowerLimit: Vec3D.fromEntry(params.entry('mllm')),
      higherLimit: Vec3D.fromEntry(params.entry('mlhm')),
      userMaxLimboSeconds: params.getNumber('muls') ?? 50,
      proximityListUpdateMillis: params.getNumber('mpum') ?? 250,
      sendAOIEntryPoint: params.getBool('msep') ?? true,
    }
  }

  /**
   * The managed game keys, or null
   * @param params the message's parameters
   */
  private gameOf(params: SfsObject): GameSettings | null {
    if (!params.has('gip')) return null

    const players = params.getSfsArray('gpme')
    const spectators = params.getSfsArray('gsme')
    return {
      isPublic: params.getBool('gip') ?? true,
      minPlayersToStartGame: params.getNumber('gmp') ?? 2,
      invitedPlayers: params.getIntArray('ginp') ?? [],
      searchableRooms: params.getUtfStringArray('gsr') ?? [],
      invitationExpiryTime: params.getNumber('gie') ?? 15,
      leaveLastJoinedRoom: params.getBool('glr') ?? true,
      notifyGameStarted: params.getBool('gns') ?? false,
      playerMatchExpression:
        players === null ? null : MatchExpression.fromArray(players),
      spectatorMatchExpression:
        spectators === null ? null : MatchExpression.fromArray(spectators),
      invitationParams: params.getSfsObject('ip'),
    }
  }
}
