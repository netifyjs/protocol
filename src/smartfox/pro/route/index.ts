import { keyed, type RouteDecorator } from '../../../dispatch/route/index.ts'
import { JsonRequest } from '../packet/extension/json/request/index.ts'
import { ObjectRequest } from '../packet/extension/object/request/index.ts'
import { RawRequest } from '../packet/extension/raw/request/index.ts'

/**
 * Marks a method as the handler for one raw command
 * @param command the command field of the message
 */
export const raw = (command: string): RouteDecorator<RawRequest> =>
  keyed<RawRequest>(RawRequest, command)

/**
 * Marks a method as the handler for one JSON command
 * @param command the c field of the message
 */
export const json = (command: string): RouteDecorator<JsonRequest> =>
  keyed<JsonRequest>(JsonRequest, command)

/**
 * Marks a method as the handler for one XML extension command
 * @param command the cmd value of the message
 */
export const object = (command: string): RouteDecorator<ObjectRequest> =>
  keyed<ObjectRequest>(ObjectRequest, command)
