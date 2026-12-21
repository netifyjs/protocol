import { Compiled } from '../../format/compiled/index.ts'
import { Blocked } from '../../dispatch/event/blocked/index.ts'
import type { Session } from '../../dispatch/session/client/index.ts'
import type { Guard } from '../table/guard/index.ts'

/**
 * A handler method tied to its instance
 */
export type Handler = (session: Session, packet: unknown) => unknown

/**
 * Runs a handler's guards, then the handler
 * @class
 */
export class GuardChain {
  /**
   * What looks at each packet first
   */
  private readonly guards: readonly Guard[]

  /**
   * What runs once every guard agrees
   */
  private readonly handler: Handler

  /**
   * @param handler what runs once every guard agrees
   * @param guards what looks at each packet first
   */
  private constructor(handler: Handler, guards: readonly Guard[]) {
    this.handler = handler
    this.guards = guards
  }

  /**
   * The handler with its guards in front, or the handler alone
   * @param handler what runs once every guard agrees
   * @param guards what looks at each packet first
   */
  public static wrap(handler: Handler, guards: readonly Guard[]): Handler {
    if (guards.length === 0) return handler

    return GuardChain.compile(
      new GuardChain(handler, guards),
      guards,
      ['handler'],
      [handler],
      'return handler(session, packet)',
    )
  }

  /**
   * A handler method bound to its owner with guards compiled in front
   * @param owner instance the method runs on
   * @param method unbound route method
   * @param guards what looks at each packet first
   */
  public static wrapBound(
    owner: object,
    method: (this: object, session: Session, packet: unknown) => unknown,
    guards: readonly Guard[],
  ): Handler {
    const bound: Handler = method.bind(owner)
    if (guards.length === 0) return bound

    return GuardChain.compile(
      new GuardChain(bound, guards),
      guards,
      ['owner', 'method'],
      [owner, method],
      'return method.call(owner, session, packet)',
    )
  }

  /**
   * Compiles a flat guard wrapper invoking the final handler expression
   * @param chain async continuation handler
   * @param guards what looks at each packet first
   * @param targetNames parameter names bound to the target handler
   * @param targetValues values bound to the target parameter names
   * @param invoke final return statement running the handler
   */
  private static compile(
    chain: GuardChain,
    guards: readonly Guard[],
    targetNames: readonly string[],
    targetValues: readonly unknown[],
    invoke: string,
  ): Handler {
    const names = guards.map(
      (_guard: Guard, index: number): string => `g${String(index)}`,
    )
    const steps = names.map(
      (name: string, index: number): string =>
        `const v${String(index)} = ${name}(session, packet)\n` +
        `if (v${String(index)} !== null) return chain.stop(${String(index)}, v${String(index)}, session, packet)`,
    )

    return Compiled.build<Handler>(
      ['chain', ...targetNames, ...names],
      [chain, ...targetValues, ...guards],
      [
        'return function guarded(session, packet) {',
        ...steps,
        invoke,
        '}',
      ].join('\n'),
    )
  }

  /**
   * What a guard's answer turns into, once it's more than a pass
   * @param index the guard that answered
   * @param verdict why it turned the packet away, or its late answer
   * @param session who sent it
   * @param packet what they sent
   */
  public stop(
    index: number,
    verdict: string | Promise<string | null>,
    session: Session,
    packet: unknown,
  ): unknown {
    if (typeof verdict === 'string')
      return Blocked.of(packet as object, verdict)

    return verdict.then((reason: string | null): unknown =>
      reason === null
        ? this.from(index + 1, session, packet)
        : Blocked.of(packet as object, reason),
    )
  }

  /**
   * Runs the guards from one on, then the handler
   * @param index the first guard to run
   * @param session who sent it
   * @param packet what they sent
   */
  private from(index: number, session: Session, packet: unknown): unknown {
    const guards = this.guards

    for (let at = index; at < guards.length; at++) {
      const verdict = guards[at]?.(session, packet) ?? null
      if (verdict !== null) return this.stop(at, verdict, session, packet)
    }

    return this.handler(session, packet)
  }
}
