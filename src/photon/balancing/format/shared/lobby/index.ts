import { LobbyType } from '../../../code/lobby/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { Lobby } from '../../../entity/lobby/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * Reads and writes the two parameters that name a lobby
 * @class
 */
export class LobbyFormat {
  /**
   * The lobby a message names, or null
   * @param reader the message's parameters
   */
  public read(reader: ParameterReader): Lobby | null {
    const name = reader.text(ParameterCode.LOBBY_NAME)
    const type = reader.byte(ParameterCode.LOBBY_TYPE)
    if (name === null && type === null) return null

    return Lobby.of(name ?? '', type ?? LobbyType.DEFAULT)
  }

  /**
   * Writes the name and kind of a lobby
   * @param lobby what to name, or null
   * @param writer the message's parameters
   */
  public write(lobby: Lobby | null, writer: ParameterWriter): void {
    if (lobby === null) return

    writer
      .text(ParameterCode.LOBBY_NAME, lobby.name)
      .byte(ParameterCode.LOBBY_TYPE, lobby.type)
  }
}
