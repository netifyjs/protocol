import { ErrorCode } from '../../../balancing/code/error/index.ts'
import { ErrorMessage } from '../../../balancing/code/message/index.ts'
import { OperationCode } from '../../../balancing/code/operation/index.ts'
import { ParameterCode } from '../../../balancing/code/parameter/index.ts'
import { LobbyStat } from '../../../balancing/entity/stat/index.ts'
import { LobbyStatsEvent } from '../../../balancing/packet/event/stats/lobby/index.ts'
import type { GetLobbyStatsRequest } from '../../../balancing/packet/lobby/stats/request/index.ts'
import { GetLobbyStatsResponse } from '../../../balancing/packet/lobby/stats/response/index.ts'
import type { ReplyAdapter } from '../../../balancing/packet/reply/index.ts'
import { UnknownResponse } from '../../../balancing/packet/unknown/index.ts'
import { Travel } from '../../../balancing/travel/index.ts'
import { ParameterTable } from '../../../binary/parameters/index.ts'
import { Shape } from '../../../binary/shape/index.ts'
import { PhotonValue } from '../../../binary/value/index.ts'
import type { Timers } from '../../../timers/index.ts'
import type { LobbyDirectory } from '../../lobbies/index.ts'
import type { AppLobby } from '../../lobby/index.ts'
import type { MasterPeer } from '../../peer/index.ts'

/**
 * Tells clients how full each lobby is
 * @class
 */
export class LobbyStatistics {
  /**
   * Everyone who gets the statistics
   */
  private readonly subscribers: Set<MasterPeer>

  /**
   * Every lobby of the application
   */
  private readonly lobbies: LobbyDirectory

  /**
   * Most lobbies in one event, 0 or less for all
   */
  private readonly limit: number

  /**
   * @param lobbies every lobby of the application
   * @param limit most lobbies in one event, 0 or less for all
   * @param interval time between events in ms, 0 or less for none
   * @param timers holds the publish timer
   */
  public constructor(
    lobbies: LobbyDirectory,
    limit: number,
    interval: number,
    timers: Timers,
  ) {
    this.subscribers = new Set<MasterPeer>()
    this.lobbies = lobbies
    this.limit = limit

    if (interval > 0) {
      timers.every(interval, (): void => {
        this.broadcast()
      })
    }
  }

  /**
   * How full one lobby is
   * @param lobby which lobby
   */
  private static stat(lobby: AppLobby): LobbyStat {
    return LobbyStat.of(
      lobby.name,
      lobby.type,
      lobby.peerCount,
      lobby.gameCount,
    )
  }

  /**
   * Starts sending a client the statistics, with one event right away
   * @param peer who asked
   */
  public subscribe(peer: MasterPeer): void {
    this.subscribers.add(peer)
    peer.send(LobbyStatsEvent.of(this.stats()))
  }

  /**
   * Stops sending a client the statistics
   * @param peer who asked, or left
   */
  public unsubscribe(peer: MasterPeer): void {
    this.subscribers.delete(peer)
  }

  /**
   * Answers a request for statistics
   * @param request which lobbies the client asked about
   */
  public answer(request: GetLobbyStatsRequest): ReplyAdapter {
    const names = request.names
    if (names === null) return GetLobbyStatsResponse.success(this.stats())

    const types = request.types
    if (types === null) {
      return GetLobbyStatsResponse.failure(
        ErrorCode.OPERATION_INVALID,
        ErrorMessage.LOBBY_TYPES_NOT_SET,
      )
    }

    if (types.length !== names.length) {
      return GetLobbyStatsResponse.failure(
        ErrorCode.OPERATION_INVALID,
        ErrorMessage.LOBBY_TYPES_LENGTH_MISMATCH,
      )
    }

    return this.named(names, types)
  }

  /**
   * Counts for the lobbies a client named, in the order asked
   * @param names names of the lobbies
   * @param types type of each lobby
   */
  private named(names: readonly string[], types: Uint8Array): ReplyAdapter {
    const lobbies = names.map<AppLobby | null>(
      (name: string, index: number): AppLobby | null =>
        this.lobbies.find(name, types[index] ?? 0),
    )
    const parameters = ParameterTable.of()
      .set(
        ParameterCode.PEER_COUNT,
        PhotonValue.array(
          Shape.int(),
          lobbies.map<number>(
            (lobby: AppLobby | null): number => lobby?.peerCount ?? 0,
          ),
        ),
      )
      .set(
        ParameterCode.GAME_COUNT,
        PhotonValue.array(
          Shape.int(),
          lobbies.map<number>(
            (lobby: AppLobby | null): number => lobby?.gameCount ?? 0,
          ),
        ),
      )

    const exceeded = this.limit > 0 && names.length > this.limit
    return UnknownResponse.of(
      OperationCode.GET_LOBBY_STATS,
      exceeded ? ErrorCode.ARGUMENT_OUT_OF_RANGE : ErrorCode.OK,
      exceeded ? `LobbyStats limit of ${String(this.limit)} exceeded` : null,
      parameters,
    )
  }

  /**
   * How full each lobby is, up to the limit
   */
  private stats(): LobbyStat[] {
    return this.lobbies
      .all(this.limit)
      .map<LobbyStat>((lobby: AppLobby): LobbyStat =>
        LobbyStatistics.stat(lobby),
      )
  }

  /**
   * Sends everyone the statistics, unreliably
   */
  private broadcast(): void {
    if (this.subscribers.size === 0) return

    const event = LobbyStatsEvent.of(this.stats()).via(Travel.unreliable())
    for (const peer of this.subscribers) {
      peer.send(event)
    }
  }
}
