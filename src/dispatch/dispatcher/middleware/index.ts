import type { Handler } from '../../../guard/chain/index.ts'
import type {
  MiddlewareContext,
  PacketMiddleware,
} from '../../middleware/index.ts'
import type { Session } from '../../session/client/index.ts'
import type { MiddlewareRunner } from '../runner/index.ts'

/**
 * Holds registered middleware layers and their pre-composed runner
 * @class
 */
export class MiddlewareChain {
  /**
   * Pre-composed middleware runner rebuilt on add, or null
   */
  public runner: MiddlewareRunner | null

  /**
   * Registered middleware interceptors in execution order
   */
  private readonly layers: PacketMiddleware<never>[]

  /**
   * Starts with no middleware layers
   */
  public constructor() {
    this.layers = []
    this.runner = null
  }

  /**
   * Appends a middleware interceptor and rebuilds the runner
   * @param middleware runs around each matched route handler
   */
  public add<U>(middleware: PacketMiddleware<U>): void {
    this.layers.push(middleware)
    this.runner = MiddlewareChain.compose(this.layers)
  }

  /**
   * Pre-composes middleware layers into one runner with 1, 2 and 3 layer fast paths
   * @param layers registered middleware layers in execution order
   */
  private static compose(
    layers: readonly PacketMiddleware<never>[],
  ): MiddlewareRunner | null {
    const count = layers.length
    if (count === 0) return null
    if (count === 1) {
      return MiddlewareChain.composeOne(layers[0] as PacketMiddleware<unknown>)
    }

    if (count === 2) {
      return MiddlewareChain.composeTwo(
        layers[0] as PacketMiddleware<unknown>,
        layers[1] as PacketMiddleware<unknown>,
      )
    }

    if (count === 3) {
      return MiddlewareChain.composeThree(
        layers[0] as PacketMiddleware<unknown>,
        layers[1] as PacketMiddleware<unknown>,
        layers[2] as PacketMiddleware<unknown>,
      )
    }

    return MiddlewareChain.composeMany([
      ...layers,
    ] as PacketMiddleware<unknown>[])
  }

  /**
   * Specialised runner for a single middleware layer
   * @param first sole middleware layer
   */
  private static composeOne(
    first: PacketMiddleware<unknown>,
  ): MiddlewareRunner {
    const layers: readonly PacketMiddleware<unknown>[] = [first]
    let busy = false
    let generation = 0
    let activeBound: Handler | null = null
    let outcome: unknown = undefined
    let pending: Promise<void> | null = null
    let called = false
    const context = {
      session: null as unknown as Session,
      packet: null as unknown as object,
      route: '',
    }

    const release = (): void => {
      generation += 1
      activeBound = null
      outcome = undefined
      pending = null
      context.session = null as unknown as Session
      context.packet = null as unknown as object
      context.route = ''
      busy = false
    }

    const onFulfilled = (): unknown => {
      const value = outcome
      release()
      return value
    }

    const onRejected = (error: unknown): never => {
      release()
      throw error
    }

    const next = (): void | Promise<void> => {
      if (called) throw new Error('Next is already called')

      called = true
      const handler = activeBound
      if (handler === null) return

      const result = handler(context.session, context.packet)
      if (result instanceof Promise) {
        const run = generation
        pending = result.then((value: unknown): void => {
          if (generation === run) outcome = value
        })
        return pending
      }

      outcome = result
      return
    }

    return (
      bound: Handler,
      session: Session,
      message: object,
      route: string,
    ): unknown => {
      if (busy) {
        return MiddlewareChain.runFresh(layers, bound, session, message, route)
      }

      busy = true
      activeBound = bound
      outcome = undefined
      pending = null
      called = false
      context.session = session
      context.packet = message
      context.route = route

      let result: void | Promise<void>
      try {
        result = first(context, next)
      } catch (error) {
        release()
        throw error
      }

      const finished = result instanceof Promise ? result : pending
      if (finished instanceof Promise) {
        return finished.then(onFulfilled, onRejected)
      }

      const value = outcome
      release()
      return value
    }
  }

  /**
   * Specialised runner for two middleware layers
   * @param first outer middleware layer
   * @param second inner middleware layer
   */
  private static composeTwo(
    first: PacketMiddleware<unknown>,
    second: PacketMiddleware<unknown>,
  ): MiddlewareRunner {
    const layers: readonly PacketMiddleware<unknown>[] = [first, second]
    let busy = false
    let generation = 0
    let activeBound: Handler | null = null
    let outcome: unknown = undefined
    let pending: Promise<void> | null = null
    let called1 = false
    let called2 = false
    const context = {
      session: null as unknown as Session,
      packet: null as unknown as object,
      route: '',
    }

    const release = (): void => {
      generation += 1
      activeBound = null
      outcome = undefined
      pending = null
      context.session = null as unknown as Session
      context.packet = null as unknown as object
      context.route = ''
      busy = false
    }

    const onFulfilled = (): unknown => {
      const value = outcome
      release()
      return value
    }

    const onRejected = (error: unknown): never => {
      release()
      throw error
    }

    const next2 = (): void | Promise<void> => {
      if (called2) throw new Error('Next is already called')

      called2 = true
      const handler = activeBound
      if (handler === null) return

      const result = handler(context.session, context.packet)
      if (result instanceof Promise) {
        const run = generation
        pending = result.then((value: unknown): void => {
          if (generation === run) outcome = value
        })
        return pending
      }

      outcome = result
      return
    }

    const next1 = (): void | Promise<void> => {
      if (called1) throw new Error('Next is already called')

      called1 = true
      const result = second(context, next2)
      if (result instanceof Promise) {
        pending = result
        return result
      }

      return pending ?? undefined
    }

    return (
      bound: Handler,
      session: Session,
      message: object,
      route: string,
    ): unknown => {
      if (busy) {
        return MiddlewareChain.runFresh(layers, bound, session, message, route)
      }

      busy = true
      activeBound = bound
      outcome = undefined
      pending = null
      called1 = false
      called2 = false
      context.session = session
      context.packet = message
      context.route = route

      let result: void | Promise<void>
      try {
        result = first(context, next1)
      } catch (error) {
        release()
        throw error
      }

      const finished = result instanceof Promise ? result : pending
      if (finished instanceof Promise) {
        return finished.then(onFulfilled, onRejected)
      }

      const value = outcome
      release()
      return value
    }
  }

  /**
   * Specialised runner for three middleware layers
   * @param first outermost middleware layer
   * @param second middle middleware layer
   * @param third innermost middleware layer
   */
  private static composeThree(
    first: PacketMiddleware<unknown>,
    second: PacketMiddleware<unknown>,
    third: PacketMiddleware<unknown>,
  ): MiddlewareRunner {
    const layers: readonly PacketMiddleware<unknown>[] = [first, second, third]
    let busy = false
    let generation = 0
    let activeBound: Handler | null = null
    let outcome: unknown = undefined
    let pending: Promise<void> | null = null
    let called1 = false
    let called2 = false
    let called3 = false
    const context = {
      session: null as unknown as Session,
      packet: null as unknown as object,
      route: '',
    }

    const release = (): void => {
      generation += 1
      activeBound = null
      outcome = undefined
      pending = null
      context.session = null as unknown as Session
      context.packet = null as unknown as object
      context.route = ''
      busy = false
    }

    const onFulfilled = (): unknown => {
      const value = outcome
      release()
      return value
    }

    const onRejected = (error: unknown): never => {
      release()
      throw error
    }

    const next3 = (): void | Promise<void> => {
      if (called3) throw new Error('Next is already called')

      called3 = true
      const handler = activeBound
      if (handler === null) return

      const result = handler(context.session, context.packet)
      if (result instanceof Promise) {
        const run = generation
        pending = result.then((value: unknown): void => {
          if (generation === run) outcome = value
        })
        return pending
      }

      outcome = result
      return
    }

    const next2 = (): void | Promise<void> => {
      if (called2) throw new Error('Next is already called')

      called2 = true
      const result = third(context, next3)
      if (result instanceof Promise) {
        pending = result
        return result
      }

      return pending ?? undefined
    }

    const next1 = (): void | Promise<void> => {
      if (called1) throw new Error('Next is already called')

      called1 = true
      const result = second(context, next2)
      if (result instanceof Promise) {
        pending = result
        return result
      }

      return pending ?? undefined
    }

    return (
      bound: Handler,
      session: Session,
      message: object,
      route: string,
    ): unknown => {
      if (busy) {
        return MiddlewareChain.runFresh(layers, bound, session, message, route)
      }

      busy = true
      activeBound = bound
      outcome = undefined
      pending = null
      called1 = false
      called2 = false
      called3 = false
      context.session = session
      context.packet = message
      context.route = route

      let result: void | Promise<void>
      try {
        result = first(context, next1)
      } catch (error) {
        release()
        throw error
      }

      const finished = result instanceof Promise ? result : pending
      if (finished instanceof Promise) {
        return finished.then(onFulfilled, onRejected)
      }

      const value = outcome
      release()
      return value
    }
  }

  /**
   * Generic runner for four or more middleware layers
   * @param list snapshot of middleware layers in execution order
   */
  private static composeMany(
    list: readonly PacketMiddleware<unknown>[],
  ): MiddlewareRunner {
    const count = list.length
    const called = new Array<boolean>(count).fill(false)
    const nexts = new Array<() => void | Promise<void>>(count)
    let busy = false
    let generation = 0
    let activeBound: Handler | null = null
    let outcome: unknown = undefined
    let pending: Promise<void> | null = null
    const context = {
      session: null as unknown as Session,
      packet: null as unknown as object,
      route: '',
    }

    const release = (): void => {
      generation += 1
      activeBound = null
      outcome = undefined
      pending = null
      context.session = null as unknown as Session
      context.packet = null as unknown as object
      context.route = ''
      busy = false
    }

    const onFulfilled = (): unknown => {
      const value = outcome
      release()
      return value
    }

    const onRejected = (error: unknown): never => {
      release()
      throw error
    }

    const invoke = (index: number): void | Promise<void> => {
      if (index >= count) {
        const handler = activeBound
        if (handler === null) return

        const result = handler(context.session, context.packet)
        if (result instanceof Promise) {
          const run = generation
          const tracked = result.then((value: unknown): void => {
            if (generation === run) outcome = value
          })
          pending = tracked
          return tracked
        }

        outcome = result
        return
      }

      const middleware = list[index]
      const next = nexts[index]
      if (middleware === undefined || next === undefined) {
        return invoke(index + 1)
      }

      const result = middleware(context, next)
      if (result instanceof Promise) {
        pending = result
        return result
      }

      return pending ?? undefined
    }

    for (let index = 0; index < count; index++) {
      nexts[index] = (): void | Promise<void> => {
        if (called[index] === true) throw new Error('Next is already called')

        called[index] = true
        return invoke(index + 1)
      }
    }

    return (
      bound: Handler,
      session: Session,
      message: object,
      route: string,
    ): unknown => {
      if (busy) {
        return MiddlewareChain.runFresh(list, bound, session, message, route)
      }

      busy = true
      activeBound = bound
      outcome = undefined
      pending = null
      for (let index = 0; index < count; index++) called[index] = false

      context.session = session
      context.packet = message
      context.route = route

      let finished: void | Promise<void>
      try {
        finished = invoke(0)
      } catch (error) {
        release()
        throw error
      }

      if (finished instanceof Promise) {
        return finished.then(onFulfilled, onRejected)
      }

      const value = outcome
      release()
      return value
    }
  }

  /**
   * Executes middleware layers with fresh per-call state on concurrent or re-entrant runs
   * @param list middleware layers in execution order
   * @param bound matched route handler
   * @param session connection or peer that sent the packet
   * @param message decoded packet being dispatched
   * @param route name of the matched handler route
   */
  private static runFresh(
    list: readonly PacketMiddleware<unknown>[],
    bound: Handler,
    session: Session,
    message: object,
    route: string,
  ): unknown {
    const context: MiddlewareContext<unknown> = {
      session,
      packet: message,
      route,
    }
    let outcome: unknown = undefined
    let pending: Promise<void> | null = null

    const invoke = (index: number): void | Promise<void> => {
      if (index >= list.length) {
        const result = bound(session, message)
        if (result instanceof Promise) {
          const tracked = result.then((value: unknown): void => {
            outcome = value
          })
          pending = tracked
          return tracked
        }

        outcome = result
        return
      }

      const middleware = list[index]
      if (middleware === undefined) return invoke(index + 1)

      let called = false
      const next = (): void | Promise<void> => {
        if (called) throw new Error('Next is already called')

        called = true
        return invoke(index + 1)
      }

      const result = middleware(context, next)
      if (result instanceof Promise) {
        pending = result
        return result
      }

      return pending ?? undefined
    }

    const finished = invoke(0)
    if (finished instanceof Promise) {
      return finished.then((): unknown => outcome)
    }

    return outcome
  }
}
