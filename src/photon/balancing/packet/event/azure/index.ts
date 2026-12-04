import type { PhotonValue } from '../../../../binary/value/index.ts'
import { PacketAdapter } from '../../adapter/index.ts'

/**
 * The old cloud notice about server nodes
 * @class
 */
export class AzureNodeInfoEvent extends PacketAdapter {
  /**
   * Details of the node, or null
   */
  public readonly nodeInfo: PhotonValue | null

  /**
   * Id of the local node, or null
   */
  public readonly localNodeId: PhotonValue | null

  /**
   * Id of the master node, or null
   */
  public readonly masterNodeId: PhotonValue | null

  /**
   * @param nodeInfo details of the node, or null
   * @param localNodeId id of the local node, or null
   * @param masterNodeId id of the master node, or null
   */
  private constructor(
    nodeInfo: PhotonValue | null,
    localNodeId: PhotonValue | null,
    masterNodeId: PhotonValue | null,
  ) {
    super()

    this.nodeInfo = nodeInfo
    this.localNodeId = localNodeId
    this.masterNodeId = masterNodeId
  }

  /**
   * A node notice
   * @param nodeInfo details of the node, or null
   * @param localNodeId id of the local node, or null
   * @param masterNodeId id of the master node, or null
   */
  public static of(
    nodeInfo: PhotonValue | null = null,
    localNodeId: PhotonValue | null = null,
    masterNodeId: PhotonValue | null = null,
  ): AzureNodeInfoEvent {
    return new AzureNodeInfoEvent(nodeInfo, localNodeId, masterNodeId)
  }
}
