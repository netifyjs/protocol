import { ParameterCode } from '../../../code/parameter/index.ts'
import { CustomAuthentication } from '../../../entity/authentication/index.ts'
import { Credentials } from '../../../entity/credentials/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * Reads and writes the parameters of a full authenticate
 * @class
 */
export class CredentialsFormat {
  /**
   * Parameter codes that make an authenticate a full one
   */
  private static readonly codes: readonly number[] = [
    ParameterCode.APPLICATION_ID,
    ParameterCode.APP_VERSION,
    ParameterCode.REGION,
    ParameterCode.USER_ID,
    ParameterCode.CLIENT_AUTHENTICATION_TYPE,
    ParameterCode.CLIENT_AUTHENTICATION_PARAMS,
    ParameterCode.CLIENT_AUTHENTICATION_DATA,
  ]

  /**
   * The credentials a message carries, or null
   * @param reader the message's parameters
   */
  public read(reader: ParameterReader): Credentials | null {
    const present = CredentialsFormat.codes.some((code: number): boolean =>
      reader.has(code),
    )
    if (!present) return null

    return Credentials.of(
      reader.text(ParameterCode.APPLICATION_ID),
      reader.text(ParameterCode.APP_VERSION),
      reader.text(ParameterCode.REGION),
      reader.text(ParameterCode.USER_ID),
      this.authentication(reader),
    )
  }

  /**
   * Writes whatever the credentials hold
   * @param credentials what to write, or null
   * @param writer the message's parameters
   */
  public write(credentials: Credentials | null, writer: ParameterWriter): void {
    if (credentials === null) return

    writer
      .text(ParameterCode.APP_VERSION, credentials.appVersion)
      .text(ParameterCode.APPLICATION_ID, credentials.applicationId)
      .text(ParameterCode.REGION, credentials.region)
      .text(ParameterCode.USER_ID, credentials.userId)

    const authentication = credentials.authentication
    if (authentication === null) return

    writer
      .byte(ParameterCode.CLIENT_AUTHENTICATION_TYPE, authentication.type)
      .text(
        ParameterCode.CLIENT_AUTHENTICATION_PARAMS,
        authentication.parameters,
      )
      .value(ParameterCode.CLIENT_AUTHENTICATION_DATA, authentication.data)
  }

  /**
   * The values for an authentication provider, or null
   * @param reader the message's parameters
   */
  private authentication(reader: ParameterReader): CustomAuthentication | null {
    const type = reader.byte(ParameterCode.CLIENT_AUTHENTICATION_TYPE)
    if (type === null) return null

    return CustomAuthentication.of(
      type,
      reader.text(ParameterCode.CLIENT_AUTHENTICATION_PARAMS),
      reader.value(ParameterCode.CLIENT_AUTHENTICATION_DATA),
    )
  }
}
