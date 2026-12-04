import type { ByteBuf } from '@netifyjs/netify'

import type { DisconnectMessage } from '../disconnect/index.ts'
import type { EventData } from '../event/index.ts'
import type { ParameterTable } from '../parameters/index.ts'
import type { OperationRequest } from '../request/index.ts'
import type { OperationResponse } from '../response/index.ts'
import type { PhotonValue } from '../value/index.ts'

/**
 * Ids a client uses to pick its serialisation protocol
 */
export const SerializationProtocol = {
  /**
   * GpBinary 1.6
   */
  GP_BINARY_V16: 0,

  /**
   * GpBinary 1.8
   */
  GP_BINARY_V18: 1,
} as const

/**
 * One of the serialisation protocol ids
 */
export type SerializationProtocolId =
  (typeof SerializationProtocol)[keyof typeof SerializationProtocol]

/**
 * One version of Photon's binary serialisation
 */
export type BinaryProtocol = {
  /**
   * Name the client libraries know it by
   */
  readonly name: string

  /**
   * Major and minor version bytes
   */
  readonly version: readonly [major: number, minor: number]

  /**
   * Reads one value that starts with its type code
   * @param buffer bytes to read from
   */
  readValue(buffer: ByteBuf): PhotonValue

  /**
   * Writes one value with its type code
   * @param value what to write
   * @param buffer where it goes
   */
  writeValue(value: PhotonValue, buffer: ByteBuf): void

  /**
   * Reads a parameter table
   * @param buffer bytes to read from
   */
  readParameters(buffer: ByteBuf): ParameterTable

  /**
   * Writes a parameter table
   * @param parameters what to write
   * @param buffer where it goes
   */
  writeParameters(parameters: ParameterTable, buffer: ByteBuf): void

  /**
   * Reads the body of an operation request
   * @param buffer bytes to read from
   */
  readRequest(buffer: ByteBuf): OperationRequest

  /**
   * Writes the body of an operation request
   * @param request what to write
   * @param buffer where it goes
   */
  writeRequest(request: OperationRequest, buffer: ByteBuf): void

  /**
   * Reads the body of an operation response
   * @param buffer bytes to read from
   */
  readResponse(buffer: ByteBuf): OperationResponse

  /**
   * Writes the body of an operation response
   * @param response what to write
   * @param buffer where it goes
   */
  writeResponse(response: OperationResponse, buffer: ByteBuf): void

  /**
   * Reads the body of an event
   * @param buffer bytes to read from
   */
  readEvent(buffer: ByteBuf): EventData

  /**
   * Writes the body of an event
   * @param event what to write
   * @param buffer where it goes
   */
  writeEvent(event: EventData, buffer: ByteBuf): void

  /**
   * Reads the body of a disconnect message
   * @param buffer bytes to read from
   */
  readDisconnect(buffer: ByteBuf): DisconnectMessage

  /**
   * Writes the body of a disconnect message
   * @param message what to write
   * @param buffer where it goes
   */
  writeDisconnect(message: DisconnectMessage, buffer: ByteBuf): void
}
