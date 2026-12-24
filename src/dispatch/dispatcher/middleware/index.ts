import { Compiled } from '../../../compiled/index.ts'
import type { Handler } from '../../../guard/chain/index.ts'
import type {
  MiddlewareContext,
  PacketMiddleware,
} from '../../middleware/index.ts'
import type { Session } from '../../../session/client/session/index.ts'

/**
 * Runs a pre-composed middleware chain around a matched route handler
 */
export type MiddlewareRunner = (
  bound: Handler,
  session: Session,
  message: object,
  route: string,
) => unknown

/**
 * Holds registered middleware layers and the runner built from them
 * @class
 */
export class MiddlewareChain {
  /**
   * Source that clears up after a packet
   */
  private static readonly settling: string = [
    'const swallow = () => undefined',
    'const release = () => {',
    'generation += 1',
    'handler = null',
    'context = null',
    'outcome = undefined',
    'pending = null',
    'busy = false',
    '}',
    'const fulfilled = () => { const value = outcome; release(); return value }',
    'const rejected = (error) => { release(); throw error }',
  ].join('\n')

  /**
   * Runner built from the layers, or null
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
    this.rebuild()
  }

  /**
   * Takes a middleware interceptor out and rebuilds the runner
   * @param middleware the one to stop running
   */
  public delete<U>(middleware: PacketMiddleware<U>): void {
    const place = this.layers.indexOf(middleware)
    if (place < 0) return

    this.layers.splice(place, 1)
    this.rebuild()
  }

  /**
   * Builds the runner from the layers there are now
   */
  private rebuild(): void {
    this.runner =
      this.layers.length === 0
        ? null
        : MiddlewareChain.compile([
            ...this.layers,
          ] as PacketMiddleware<unknown>[])
  }

  /**
   * Builds one runner with a step written out for every layer
   * @param layers middleware layers in execution order
   */
  private static compile(
    layers: readonly PacketMiddleware<unknown>[],
  ): MiddlewareRunner {
    const names = layers.map(
      (_layer: PacketMiddleware<unknown>, index: number): string =>
        `layer${String(index)}`,
    )

    const fresh: MiddlewareRunner = (
      bound: Handler,
      session: Session,
      message: object,
      route: string,
    ): unknown =>
      MiddlewareChain.runFresh(layers, bound, session, message, route)

    const built = Compiled.tryBuild<MiddlewareRunner>(
      ['fresh', ...names],
      [fresh, ...layers],
      [
        'let busy = false, generation = 0, handler = null',
        'let context = null, outcome = undefined, pending = null',
        MiddlewareChain.settling,
        MiddlewareChain.lastStep(names.at(-1) ?? ''),
        ...MiddlewareChain.steps(names),
        'return function dispatch(bound, session, packet, route) {',
        'if (busy) return fresh(bound, session, packet, route)',
        'busy = true',
        'const run = generation',
        'handler = bound',
        'context = { session, packet, route }',
        'let done = false',
        'const next = () => {',
        'if (generation !== run) return',
        "if (done) throw new Error('Next is already called')",
        'done = true',
        'return layer0Step(run)',
        '}',
        'let result',
        'try { result = layer0(context, next) }',
        'catch (error) {',
        'if (pending !== null) pending.catch(swallow)',
        'release()',
        'throw error',
        '}',
        'const finished = result instanceof Promise ? result : pending',
        'if (finished !== null) return finished.then(fulfilled, rejected)',
        'const value = outcome',
        'release()',
        'return value',
        '}',
      ].join('\n'),
    )

    return built ?? fresh
  }

  /**
   * Source of the step that runs the route handler
   * @param name last layer
   */
  private static lastStep(name: string): string {
    return [
      `const ${name}Step = (run) => {`,
      'if (generation !== run || handler === null) return',
      'const result = handler(context.session, context.packet)',
      'if (result instanceof Promise) {',
      'pending = result.then((value) => {',
      'if (generation === run) outcome = value',
      '})',
      'return pending',
      '}',
      'outcome = result',
      '}',
    ].join('\n')
  }

  /**
   * Source of the steps between layers, innermost first
   * @param names layers in execution order
   */
  private static steps(names: readonly string[]): string[] {
    const steps: string[] = []
    for (let index = names.length - 2; index >= 0; index--) {
      const name = `layer${String(index)}`
      const inner = `layer${String(index + 1)}`

      steps.push(
        [
          `const ${name}Step = (run) => {`,
          'if (generation !== run || handler === null) return',
          'let done = false',
          'const next = () => {',
          'if (generation !== run) return',
          "if (done) throw new Error('Next is already called')",
          'done = true',
          `return ${inner}Step(run)`,
          '}',
          `const result = ${inner}(context, next)`,
          'if (result instanceof Promise) {',
          'if (generation === run) pending = result',
          'return result',
          '}',
          'return generation === run ? (pending ?? undefined) : undefined',
          '}',
        ].join('\n'),
      )
    }

    return steps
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
    const state: { pending: Promise<void> | null } = {
      pending: null,
    }

    const invoke = (index: number): void | Promise<void> => {
      if (index >= list.length) {
        const result = bound(session, message)
        if (result instanceof Promise) {
          const tracked = result.then((value: unknown): void => {
            outcome = value
          })
          state.pending = tracked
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
        state.pending = result
        return result
      }

      return state.pending ?? undefined
    }

    let finished: void | Promise<void>
    try {
      finished = invoke(0)
    } catch (error) {
      if (state.pending !== null) state.pending.catch((): void => undefined)

      throw error
    }

    if (finished instanceof Promise) {
      return finished.then((): unknown => outcome)
    }

    return outcome
  }
}
