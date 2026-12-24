import type { HandlerContext } from '@netifyjs/netify'

import type { ResumeCarrier } from '../../resume/carrier/index.ts'

/**
 * Reusable settlement callbacks for one in-flight async handler
 */
export type HoldSlot = {
  /**
   * Dispatcher instance owning the bound callbacks
   */
  readonly owner: object

  /**
   * Whether a promise is currently attached to this slot
   */
  busy: boolean

  /**
   * Whether settlement drains a reliable UDP peer
   */
  peer: boolean

  /**
   * Pipeline context for the active promise, or null
   */
  context: HandlerContext | null

  /**
   * Resumable session whose reads are held, or null
   */
  carrier: ResumeCarrier | null

  /**
   * Bound fulfilment callback
   */
  readonly fulfilled: (value: unknown) => void

  /**
   * Bound rejection callback
   */
  readonly rejected: (error: unknown) => void
}
