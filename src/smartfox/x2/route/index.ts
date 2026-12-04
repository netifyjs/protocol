import { keyed, type RouteDecorator } from '../../../dispatch/route/index.ts'
import { ExtensionRequest } from '../packet/extension/request/index.ts'
import { ExtensionResponse } from '../packet/extension/response/index.ts'

/**
 * Marks a method as the handler for one extension command
 * @param command command name clients send
 */
export const extension = (command: string): RouteDecorator<ExtensionRequest> =>
  keyed<ExtensionRequest>(ExtensionRequest, command)

/**
 * Marks a client-side method as the handler for one extension reply
 * @param command command name the server sends
 */
export const reply = (command: string): RouteDecorator<ExtensionResponse> =>
  keyed<ExtensionResponse>(ExtensionResponse, command)
