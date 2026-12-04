import { EventData } from '../../../binary/event/index.ts'
import { OperationRequest } from '../../../binary/request/index.ts'
import { OperationResponse } from '../../../binary/response/index.ts'
import { JsonText } from '../../../websocket/json/index.ts'
import { PlainText } from '../../../websocket/plain/index.ts'
import type { MessageFormat } from '../../format/index.ts'
import { MessageType } from '../../type/index.ts'
import { WireMessage } from '../../wire/index.ts'
import { JsonValues } from '../values/index.ts'

/**
 * Reads and writes messages as the JavaScript SDK's JSON
 * @class
 */
export class JsonFormat implements MessageFormat {
  /**
   * The message inside JSON text or a bare string, or null
   * @param unit JSON text, a bare string, or anything else
   */
  public decode(unit: unknown): WireMessage | null {
    if (unit instanceof PlainText) return WireMessage.initResponse()
    if (!(unit instanceof JsonText)) return null

    const json = unit.value
    if (typeof json !== 'object' || json === null || Array.isArray(json)) {
      throw new TypeError('Message is not an object')
    }

    return JsonFormat.read(json as Readonly<Record<string, unknown>>)
  }

  /**
   * The JSON text for a message, or null
   * @param message what to send
   */
  public encode(message: WireMessage): JsonText | null {
    const body = message.body

    if (body instanceof OperationRequest) {
      const json = JsonValues.request(body)
      if (message.type === MessageType.OPERATION) return JsonText.of(json)

      return JsonText.of({ irq: json['req'], vals: json['vals'] })
    }

    if (body instanceof OperationResponse) {
      return JsonText.of(
        message.type === MessageType.OPERATION_RESPONSE
          ? JsonValues.response(body)
          : JsonFormat.internal(body),
      )
    }

    return body instanceof EventData
      ? JsonText.of(JsonValues.event(body))
      : null
  }

  /**
   * The message a JSON object stands for
   * @param json an object with one of the message keys
   */
  private static read(json: Readonly<Record<string, unknown>>): WireMessage {
    const parameters = JsonValues.parameters(json['vals'])

    if (json['req'] !== undefined) {
      return WireMessage.of(
        MessageType.OPERATION,
        OperationRequest.of(JsonValues.code(json['req']), parameters),
      )
    }

    if (json['irq'] !== undefined) {
      return WireMessage.internalRequest(
        OperationRequest.of(JsonValues.code(json['irq']), parameters),
      )
    }

    const code = json['err'] ?? 0
    const text = json['msg']
    if (typeof code !== 'number' || !Number.isInteger(code)) {
      throw new TypeError('Return code is invalid')
    }

    const debug = typeof text === 'string' ? text : null
    if (json['res'] !== undefined) {
      return WireMessage.of(
        MessageType.OPERATION_RESPONSE,
        OperationResponse.of(
          JsonValues.code(json['res']),
          code,
          debug,
          parameters,
        ),
      )
    }

    if (json['evt'] !== undefined) {
      return WireMessage.of(
        MessageType.EVENT,
        EventData.of(JsonValues.code(json['evt']), parameters),
      )
    }

    if (json['irs'] !== undefined) {
      return WireMessage.internalResponse(
        OperationResponse.of(
          JsonValues.code(json['irs']),
          code,
          debug,
          parameters,
        ),
      )
    }

    throw new TypeError('Message type is unknown')
  }

  /**
   * An internal response in the shape a client reads
   * @param response what to send
   */
  private static internal(response: OperationResponse): unknown {
    const { res, ...rest } = JsonValues.response(response)
    if (response.returnCode === 0) return { irs: res, vals: rest['vals'] }

    return { irs: res, ...rest }
  }
}
