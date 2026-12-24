import type { Sightline } from '../sightline/index.ts'

/**
 * Something that keeps an eye on a world
 */
export type WorldObserver = {
  /**
   * A tick went out
   * @param duration how long it took in ms
   */
  ticked(duration: number): void

  /**
   * A player was sent a frame
   * @param sightline their view
   * @param body the packed changes
   */
  sent(sightline: Sightline, body: Uint8Array): void
}
