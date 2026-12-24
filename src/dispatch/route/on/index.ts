import type { RouteDecorator } from '../decorator/index.ts'
import type { PacketType } from '../../../packet/type/index.ts'
import { Routes } from '../table/index.ts'

/**
 * Marks a method as the handler for a packet class
 * @param type packet class the method takes
 */
export const on = <P>(type: PacketType<P>): RouteDecorator<P> =>
  Routes.shared.decorator<P>(type, null)
