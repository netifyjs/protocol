import { FormatRegistry } from '../../../format/index.ts'
import type { BalancingFormat } from '../format/contract/index.ts'
import { CustomEventFormat } from '../format/event/custom/index.ts'
import type { PacketAdapter } from '../packet/adapter/index.ts'
import { ServerRole, type ServerRoleId } from '../role/index.ts'
import { EventCatalogue } from './events/index.ts'
import { RequestCatalogue } from './requests/index.ts'
import { ResponseCatalogue } from './responses/index.ts'

/**
 * Every message one kind of LoadBalancing server deals in, by direction
 * @class
 */
export class Catalogue {
  /**
   * Which kind of server it describes
   */
  public readonly role: ServerRoleId

  /**
   * Request formats by operation code
   */
  private readonly requestTable: FormatRegistry<number, BalancingFormat>

  /**
   * Response formats by operation code
   */
  private readonly responseTable: FormatRegistry<number, BalancingFormat>

  /**
   * Event formats by event code
   */
  private readonly eventTable: FormatRegistry<number, BalancingFormat>

  /**
   * Formats of every role by packet class
   */
  private readonly writers: FormatRegistry<number, BalancingFormat>

  /**
   * Reads events no format is registered for
   */
  private readonly custom: CustomEventFormat

  /**
   * @param role which kind of server it describes
   */
  public constructor(role: ServerRoleId) {
    this.role = role
    this.custom = new CustomEventFormat()
    this.requestTable = this.table(this.requests())
    this.responseTable = this.table(this.responses())
    this.eventTable = this.table(this.events())
    this.writers = this.everything()
  }

  /**
   * Messages a client sends
   */
  public requests(): BalancingFormat[] {
    return new RequestCatalogue(this.role).formats()
  }

  /**
   * Answers the server sends
   */
  public responses(): BalancingFormat[] {
    return new ResponseCatalogue(this.role).formats()
  }

  /**
   * Events the server sends
   */
  public events(): BalancingFormat[] {
    return new EventCatalogue(this.role).formats()
  }

  /**
   * The format of a request, or null
   * @param code operation code
   */
  public request(code: number): BalancingFormat | null {
    return this.requestTable.keyed(code)
  }

  /**
   * The format of a response, or null
   * @param code operation code
   */
  public response(code: number): BalancingFormat | null {
    return this.responseTable.keyed(code)
  }

  /**
   * The format of an event, the custom one for unlisted codes
   * @param code event code
   */
  public event(code: number): BalancingFormat {
    return this.eventTable.keyed(code) ?? this.custom
  }

  /**
   * The format that writes a packet, or null
   * @param packet what's being sent
   */
  public format(packet: PacketAdapter): BalancingFormat | null {
    return this.writers.typed(packet)
  }

  /**
   * Files formats under their codes
   * @param formats what to file
   */
  private table(
    formats: readonly BalancingFormat[],
  ): FormatRegistry<number, BalancingFormat> {
    const registry = new FormatRegistry<number, BalancingFormat>()
    for (const format of formats) {
      if (format instanceof CustomEventFormat) continue
      registry.add(format.code, format.type, format)
    }

    return registry
  }

  /**
   * Files the formats of every role under their packet classes, this role's last
   */
  private everything(): FormatRegistry<number, BalancingFormat> {
    const registry = new FormatRegistry<number, BalancingFormat>()
    const roles = Object.values<ServerRoleId>(ServerRole).filter(
      (role: ServerRoleId): boolean => role !== this.role,
    )

    for (const role of [...roles, this.role]) {
      const formats = [
        ...new RequestCatalogue(role).formats(),
        ...new ResponseCatalogue(role).formats(),
        ...new EventCatalogue(role).formats(),
      ]
      for (const format of formats) {
        registry.add(format.code, format.type, format)
      }
    }

    return registry
  }
}
