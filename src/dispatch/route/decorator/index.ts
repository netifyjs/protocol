import type { Session } from '../../../session/client/session/index.ts'

/**
 * Decorator for a method that takes one kind of packet
 */
export type RouteDecorator<P> = <T extends object, S extends Session>(
  method: (this: T, session: S, packet: P) => unknown,
  context: ClassMethodDecoratorContext<T>,
) => void
