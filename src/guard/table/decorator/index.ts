import type { Session } from '../../../dispatch/session/client/index.ts'
import type { GuardTarget } from '../target/index.ts'

/**
 * Decorator that puts a guard in front of a handler method or class
 */
export type GuardDecorator<P = unknown> = {
  /**
   * Puts a guard in front of a handler method
   * @param method decorated handler method
   * @param context method decorator metadata
   */
  <T extends object, S extends Session, Q extends P>(
    method: (this: T, session: S, packet: Q) => unknown,
    context: ClassMethodDecoratorContext<T>,
  ): void

  /**
   * Puts a guard in front of every packet route on a handler class
   * @param target decorated handler class
   * @param context class decorator metadata
   */
  <T extends GuardTarget>(target: T, context: ClassDecoratorContext<T>): void
}
