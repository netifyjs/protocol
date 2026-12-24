import type { ResumeLimits } from '../../session/resume/limits/index.ts'
import type { EntityKinds } from '../../sync/kinds/index.ts'
import type { HandshakeTerms } from '../handshake/index.ts'
import type { ClientLink, LinkEvents } from '../link/index.ts'
import type { ClientRpcTerms } from '../terms/index.ts'

/**
 * Opens links and speaks the protocol for a client
 */
export type ClientTransport = {
  /**
   * URL schemes it can reach
   */
  readonly schemes: readonly string[]

  /**
   * The ones that encrypt
   */
  readonly secure: ReadonlySet<string>

  /**
   * Versions to offer on connect, or null
   */
  readonly handshake: HandshakeTerms | null

  /**
   * RPC limits from the protocol, or null
   */
  readonly rpc: ClientRpcTerms | null

  /**
   * How much to keep for a dropped connection, or null
   */
  readonly resume: ResumeLimits | null

  /**
   * Entity classes both ends know, or null
   */
  readonly entities: EntityKinds | null

  /**
   * Whether the protocol lets moves lead to another host
   */
  readonly crossesHosts: boolean

  /**
   * Starts a connection
   * @param url server address
   * @param events where the link reports
   */
  open(url: string, events: LinkEvents): ClientLink

  /**
   * Encodes the packet inside a request
   * @param packet outbound request
   */
  encodeBody(packet: object): Uint8Array

  /**
   * Decodes the packet inside a reply
   * @param bytes reply body
   */
  decodeBody(bytes: Uint8Array): object

  /**
   * Makes sure requests can be sent
   */
  enableRpc(): void

  /**
   * Makes sure moves between shards can be followed
   */
  enableHandoff(): void
}
