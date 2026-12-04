import { ErrorCode } from '../../balancing/code/error/index.ts'
import { ErrorMessage } from '../../balancing/code/message/index.ts'
import type { WebRpcService } from '../../rpc/service/index.ts'
import type { Clock } from '../clock/index.ts'
import { Fault } from '../fault/index.ts'
import type { GamePeer } from '../peer/index.ts'
import type { GameConfiguration } from '../settings/index.ts'

/**
 * Decides whether a client's WebRPC call goes out
 * @class
 */
export class CallGuard {
  /**
   * Names the service and the limit
   */
  private readonly configuration: GameConfiguration

  /**
   * Tells the time
   */
  private readonly clock: Clock

  /**
   * @param configuration names the service and the limit
   * @param clock tells the time
   */
  public constructor(configuration: GameConfiguration, clock: Clock) {
    this.configuration = configuration
    this.clock = clock
  }

  /**
   * The service a client's call goes to, or why it's refused
   * @param peer who's calling
   */
  public admit(peer: GamePeer): WebRpcService | Fault {
    const service = this.configuration.rpc
    if (service === null) {
      return Fault.invalid(ErrorMessage.WEB_RPC_IS_NOT_ENABLED)
    }

    const limit = this.configuration.webRpcHttpCallsLimit
    if (peer.calls.exceeds(this.clock.now(), limit)) {
      return Fault.of(
        ErrorCode.HTTP_LIMIT_REACHED,
        ErrorMessage.HTTP_FORWARDED_OPERATIONS_LIMIT_REACHED,
        limit,
      )
    }

    return service
  }
}
