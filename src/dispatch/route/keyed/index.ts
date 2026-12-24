import type { RouteDecorator } from '../decorator/index.ts'
import type { Keyed } from '../key/index.ts'
import type { PacketType } from '../../../packet/type/index.ts'
import { Routes } from '../table/index.ts'

/**
 * Marks a method as the handler for one key of a packet class
 * @param type packet class the method takes
 * @param key command name or opcode
 */
export const keyed = <P extends Keyed>(
  type: PacketType<P>,
  key: string | number,
): RouteDecorator<P> => Routes.shared.decorator<P>(type, key)
