import type { X2Format } from '../format/contract/index.ts'
import { RequestCatalogue } from './requests/index.ts'
import { ResponseCatalogue } from './responses/index.ts'

/**
 * Every message SmartFoxServer 2X defines, by direction
 * @class
 */
export class Catalogue {
  /**
   * Messages a client sends
   */
  public requests(): X2Format[] {
    return new RequestCatalogue().formats()
  }

  /**
   * Messages a server sends
   */
  public responses(): X2Format[] {
    return new ResponseCatalogue().formats()
  }
}
