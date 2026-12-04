import { LobbyType } from '../../balancing/code/lobby/index.ts'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import { MasterFault } from '../fault/index.ts'
import { AppLobby, type LobbyHost } from '../lobby/index.ts'

/**
 * Every lobby of an application, made on first use
 * @class
 */
export class LobbyDirectory {
  /**
   * The lobby with no name
   */
  public readonly fallback: AppLobby

  /**
   * Lobbies by type and name
   */
  private readonly lobbies: Map<string, AppLobby>

  /**
   * The application the lobbies belong to
   */
  private readonly host: LobbyHost

  /**
   * @param host the application the lobbies belong to
   */
  public constructor(host: LobbyHost) {
    this.host = host
    this.fallback = new AppLobby('', LobbyType.DEFAULT, host)
    this.lobbies = new Map<string, AppLobby>([
      [LobbyDirectory.key('', LobbyType.DEFAULT), this.fallback],
    ])
  }

  /**
   * What a lobby is filed under
   * @param name name of the lobby
   * @param type one of the lobby types
   */
  private static key(name: string, type: number): string {
    return `${String(type)}:${name}`
  }

  /**
   * A lobby by name and type, or null
   * @param name name of the lobby, or null
   * @param type one of the lobby types
   */
  public find(name: string | null, type: number): AppLobby | null {
    if (name === null || name === '') return this.fallback

    return this.lobbies.get(LobbyDirectory.key(name, type)) ?? null
  }

  /**
   * A lobby by name and type, made on the spot if missing
   * @param name name of the lobby, or null
   * @param type one of the lobby types
   */
  public resolve(name: string | null, type: number): AppLobby {
    const known = this.find(name, type)
    if (known !== null) return known

    if (this.lobbies.size >= this.host.settings.lobbiesCountLimit) {
      throw MasterFault.internal(ErrorMessage.LOBBIES_LIMIT_REACHED)
    }

    const lobby = new AppLobby(name ?? '', type, this.host)
    this.lobbies.set(LobbyDirectory.key(lobby.name, type), lobby)

    return lobby
  }

  /**
   * Lobbies in the order they were made
   * @param limit most lobbies to return, 0 or less for all
   */
  public all(limit = 0): AppLobby[] {
    const lobbies = [...this.lobbies.values()]

    return limit > 0 ? lobbies.slice(0, limit) : lobbies
  }
}
