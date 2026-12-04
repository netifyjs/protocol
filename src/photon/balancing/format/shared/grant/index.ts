import { PhotonDictionary } from '../../../../binary/dictionary/index.ts'
import { Shape } from '../../../../binary/shape/index.ts'
import { type PhotonData, PhotonValue } from '../../../../binary/value/index.ts'
import { EncryptionData } from '../../../../crypto/data/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { Grant } from '../../../entity/grant/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * Reads and writes what a successful authenticate hands back
 * @class
 */
export class GrantFormat {
  /**
   * The grant a response carries
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): Grant {
    return Grant.of(
      reader.text(ParameterCode.ADDRESS),
      reader.value(ParameterCode.TOKEN),
      reader.text(ParameterCode.USER_ID),
      reader.text(ParameterCode.NICKNAME),
      this.secrets(reader.dictionary(ParameterCode.ENCRYPTION_DATA)),
      reader.text(ParameterCode.CLUSTER),
      reader.dictionary(ParameterCode.DATA),
      reader.int(ParameterCode.POSITION),
      reader.flag(ParameterCode.REPORT_QOS),
    )
  }

  /**
   * Writes whatever the grant holds
   * @param grant what to write
   * @param writer the response's parameters
   */
  public write(grant: Grant, writer: ParameterWriter): void {
    writer
      .text(ParameterCode.ADDRESS, grant.address)
      .value(ParameterCode.TOKEN, grant.token)
      .text(ParameterCode.USER_ID, grant.userId)
      .text(ParameterCode.NICKNAME, grant.nickname)
      .dictionary(
        ParameterCode.ENCRYPTION_DATA,
        this.dictionary(grant.encryptionData),
      )
      .text(ParameterCode.CLUSTER, grant.cluster)
      .dictionary(ParameterCode.DATA, grant.data)
      .int(ParameterCode.POSITION, grant.position)
      .flag(ParameterCode.REPORT_QOS, grant.reportQos)
  }

  /**
   * Mode and secrets out of their dictionary, or null
   * @param dictionary what the response carried, or null
   */
  private secrets(dictionary: PhotonDictionary | null): EncryptionData | null {
    if (dictionary === null) return null

    const entries = new Map<number, unknown>()
    for (const [key, value] of dictionary.entries()) {
      entries.set(this.bare(key) as number, this.bare(value))
    }

    return EncryptionData.parse(entries)
  }

  /**
   * Mode and secrets as the dictionary clients read, or null
   * @param data what to send, or null
   */
  private dictionary(data: EncryptionData | null): PhotonDictionary | null {
    if (data === null) return null

    const dictionary = PhotonDictionary.of(Shape.byte(), Shape.any())
    for (const [key, value] of data.entries()) {
      dictionary.set(
        key,
        typeof value === 'number'
          ? PhotonValue.byte(value)
          : PhotonValue.bytes(value),
      )
    }

    return dictionary
  }

  /**
   * A dictionary key or value without its type
   * @param data bare or typed value
   */
  private bare(data: PhotonData): PhotonData {
    return data instanceof PhotonValue ? data.data : data
  }
}
