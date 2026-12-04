import type { PhotonDictionary } from '../../../binary/dictionary/index.ts'
import type { PhotonValue } from '../../../binary/value/index.ts'
import type { EncryptionData } from '../../../crypto/data/index.ts'

/**
 * What a server hands back after a successful authenticate
 * @class
 */
export class Grant {
  /**
   * Address of the next server, or null
   */
  public readonly address: string | null

  /**
   * The opaque token, or null
   */
  public readonly token: PhotonValue | null

  /**
   * User id the server settled on, or null
   */
  public readonly userId: string | null

  /**
   * Nickname from custom authentication, or null
   */
  public readonly nickname: string | null

  /**
   * Mode and secrets for the next connections, or null
   */
  public readonly encryptionData: EncryptionData | null

  /**
   * Cluster the client landed on, or null
   */
  public readonly cluster: string | null

  /**
   * Values custom authentication returned, or null
   */
  public readonly data: PhotonDictionary | null

  /**
   * Place in the queue, or null
   */
  public readonly position: number | null

  /**
   * Whether the client reports connection quality, or null
   */
  public readonly reportQos: boolean | null

  /**
   * @param address address of the next server, or null
   * @param token the opaque token, or null
   * @param userId user id the server settled on, or null
   * @param nickname nickname from custom authentication, or null
   * @param encryptionData mode and secrets for the next connections, or null
   * @param cluster cluster the client landed on, or null
   * @param data values custom authentication returned, or null
   * @param position place in the queue, or null
   * @param reportQos whether the client reports connection quality, or null
   */
  private constructor(
    address: string | null,
    token: PhotonValue | null,
    userId: string | null,
    nickname: string | null,
    encryptionData: EncryptionData | null,
    cluster: string | null,
    data: PhotonDictionary | null,
    position: number | null,
    reportQos: boolean | null,
  ) {
    this.address = address
    this.token = token
    this.userId = userId
    this.nickname = nickname
    this.encryptionData = encryptionData
    this.cluster = cluster
    this.data = data
    this.position = position
    this.reportQos = reportQos
  }

  /**
   * A grant with every part given
   * @param address address of the next server, or null
   * @param token the opaque token, or null
   * @param userId user id the server settled on, or null
   * @param nickname nickname from custom authentication, or null
   * @param encryptionData mode and secrets for the next connections, or null
   * @param cluster cluster the client landed on, or null
   * @param data values custom authentication returned, or null
   * @param position place in the queue, or null
   * @param reportQos whether the client reports connection quality, or null
   */
  public static of(
    address: string | null,
    token: PhotonValue | null,
    userId: string | null,
    nickname: string | null = null,
    encryptionData: EncryptionData | null = null,
    cluster: string | null = null,
    data: PhotonDictionary | null = null,
    position: number | null = null,
    reportQos: boolean | null = null,
  ): Grant {
    return new Grant(
      address,
      token,
      userId,
      nickname,
      encryptionData,
      cluster,
      data,
      position,
      reportQos,
    )
  }

  /**
   * What a Name Server answers
   * @param address Master address for the client's transport
   * @param token the opaque token
   * @param userId user id the server settled on
   * @param encryptionData mode and secrets for the next connections, or null
   * @param cluster cluster the client landed on, or null
   */
  public static name(
    address: string,
    token: PhotonValue,
    userId: string,
    encryptionData: EncryptionData | null = null,
    cluster: string | null = null,
  ): Grant {
    return Grant.of(address, token, userId, null, encryptionData, cluster)
  }

  /**
   * What a Master answers
   * @param token the renewed token
   * @param userId user id the server settled on, or null
   * @param position place in the queue, or null
   */
  public static master(
    token: PhotonValue,
    userId: string | null = null,
    position: number | null = 0,
  ): Grant {
    return Grant.of(null, token, userId, null, null, null, null, position)
  }

  /**
   * What a Game Server answers
   */
  public static game(): Grant {
    return Grant.of(null, null, null, null, null, null, null, 0)
  }

  /**
   * What a server answers while custom authentication wants another step
   * @param data values custom authentication returned
   */
  public static incomplete(data: PhotonDictionary): Grant {
    return Grant.of(null, null, null, null, null, null, data)
  }

  /**
   * The same grant with what custom authentication returned
   * @param data values custom authentication returned, or null
   * @param nickname nickname from custom authentication, or null
   */
  public authenticated(
    data: PhotonDictionary | null,
    nickname: string | null,
  ): Grant {
    return Grant.of(
      this.address,
      this.token,
      this.userId,
      nickname,
      this.encryptionData,
      this.cluster,
      data,
      this.position,
      this.reportQos,
    )
  }
}
