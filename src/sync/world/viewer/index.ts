import type { Session } from '../../../session/client/index.ts'
import type { AnyEntity } from '../../any/index.ts'
import type { Sightline } from '../sightline/index.ts'

/**
 * What one player sees of a world
 * @class
 */
export class SyncViewer {
  /**
   * Works it out
   */
  private readonly sightline: Sightline

  /**
   * @param sightline works it out
   */
  public constructor(sightline: Sightline) {
    this.sightline = sightline
  }

  /**
   * Whose view it is
   */
  public get session(): Session {
    return this.sightline.session
  }

  /**
   * How many entities they can see
   */
  public get size(): number {
    return this.sightline.size
  }

  /**
   * Whether they can see an entity
   * @param entity the entity
   */
  public has(entity: AnyEntity): boolean {
    return this.sightline.has(entity)
  }
}
