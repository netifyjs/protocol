import type { SfsObject } from '../../../../data/object/index.ts'

/**
 * Invites users to a game on a cluster node
 * @class
 */
export class ClusterInviteUsersRequest {
  /**
   * Id of the game node
   */
  public readonly nodeId: string

  /**
   * Id of the room on that node, -1 if missing
   */
  public readonly room: number

  /**
   * Ids of the users and buddies invited
   */
  public readonly invited: readonly number[]

  /**
   * How long they have to answer
   */
  public readonly secondsForAnswer: number

  /**
   * Data sent with the invitation, or null
   */
  public readonly params: SfsObject | null

  /**
   * @param nodeId id of the game node
   * @param room id of the room on that node, -1 if missing
   * @param invited ids of the users and buddies invited
   * @param secondsForAnswer how long they have to answer
   * @param params data sent with the invitation, or null
   */
  private constructor(
    nodeId: string,
    room: number,
    invited: readonly number[],
    secondsForAnswer: number,
    params: SfsObject | null,
  ) {
    this.nodeId = nodeId
    this.room = room
    this.invited = invited
    this.secondsForAnswer = secondsForAnswer
    this.params = params
  }

  /**
   * A cluster invitation
   * @param nodeId id of the game node
   * @param room id of the room on that node, -1 if missing
   * @param invited ids of the users and buddies invited
   * @param secondsForAnswer how long they have to answer
   * @param params data sent with the invitation, or null
   */
  public static of(
    nodeId: string,
    room: number,
    invited: readonly number[],
    secondsForAnswer: number,
    params: SfsObject | null = null,
  ): ClusterInviteUsersRequest {
    return new ClusterInviteUsersRequest(
      nodeId,
      room,
      invited,
      secondsForAnswer,
      params,
    )
  }
}
