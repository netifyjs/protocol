import { LobbyType } from '../../code/lobby/index.ts'

/**
 * A lobby by name and kind
 * @class
 */
export class Lobby {
  /**
   * Its name
   */
  public readonly name: string

  /**
   * One of the lobby types
   */
  public readonly type: number

  /**
   * @param name its name
   * @param type one of the lobby types
   */
  private constructor(name: string, type: number) {
    this.name = name
    this.type = type
  }

  /**
   * A lobby other than the default one
   * @param name its name
   * @param type one of the lobby types
   */
  public static of(name: string, type: number = LobbyType.DEFAULT): Lobby {
    return new Lobby(name, type)
  }
}
