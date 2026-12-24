import type { RouteDecorator } from '../decorator/index.ts'
import type { PacketType } from '../../../packet/type/index.ts'
import { Routes } from '../table/index.ts'

/**
 * Marks a method as a listener for an event class
 * @param type event class the method takes
 */
export const when = <E>(type: PacketType<E>): RouteDecorator<E> =>
  Routes.shared.decorator<E>(type, null, true)
