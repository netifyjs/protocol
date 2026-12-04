import { ParameterCode } from '../../../code/parameter/index.ts'
import { LobbyStat } from '../../../entity/stat/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * Reads and writes the four parallel arrays of lobby statistics
 * @class
 */
export class LobbyStatsFormat {
  /**
   * The counts a message carries, one entry per lobby
   * @param reader the message's parameters
   */
  public read(reader: ParameterReader): LobbyStat[] {
    const names = reader.texts(ParameterCode.LOBBY_NAME) ?? []
    const types = reader.bytes(ParameterCode.LOBBY_TYPE) ?? new Uint8Array(0)
    const peers = reader.ints(ParameterCode.PEER_COUNT) ?? []
    const games = reader.ints(ParameterCode.GAME_COUNT) ?? []

    return names.map<LobbyStat>((name: string, index: number): LobbyStat =>
      LobbyStat.of(
        name,
        types[index] ?? 0,
        peers[index] ?? 0,
        games[index] ?? 0,
      ),
    )
  }

  /**
   * Writes the counts as parallel arrays
   * @param stats one entry per lobby
   * @param writer the message's parameters
   */
  public write(stats: readonly LobbyStat[], writer: ParameterWriter): void {
    writer
      .texts(
        ParameterCode.LOBBY_NAME,
        stats.map<string>((stat: LobbyStat): string => stat.name),
      )
      .bytes(
        ParameterCode.LOBBY_TYPE,
        Uint8Array.from(stats, (stat: LobbyStat): number => stat.type),
      )
      .ints(
        ParameterCode.PEER_COUNT,
        stats.map<number>((stat: LobbyStat): number => stat.peerCount),
      )
      .ints(
        ParameterCode.GAME_COUNT,
        stats.map<number>((stat: LobbyStat): number => stat.gameCount),
      )
  }
}
