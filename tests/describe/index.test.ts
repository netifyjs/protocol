import { expect, test } from 'bun:test'

import {
  BinaryProtocol,
  Field,
  JsonProtocol,
  Packet,
  Schema,
  type NumberField,
  type TextField,
} from '../../src/index.ts'

/**
 * Recursive node carrying a value and an optional child
 * @class
 */
class TreeNode extends Packet.of({
  label: Field.string({ min: 1, max: 16, pattern: /[a-z]+/ }),
  angle: Field.quantized({
    /**
     * Minimum angle
     */
    min: 0,
    /**
     * Maximum angle
     */
    max: 360,
    /**
     * Ten bit precision
     */
    bits: 10,
  }),
  role: Field.choice<'player' | 'admin'>(['player', 'admin']),
  tag: Field.literal<'v1'>('v1'),
  retries: Field.default<number>(Field.uint8({ max: 10 }), 3),
  coords: Field.tuple<[NumberField, NumberField]>([
    Field.int16(),
    Field.int16(),
  ]),
  scores: Field.map<string, number>(Field.string({ max: 8 }), Field.uint32(), {
    /**
     * Maximum entries
     */
    max: 4,
  }),
  choice: Field.union<[TextField, NumberField]>([
    Field.string({ max: 8 }),
    Field.uint8(),
  ]),
  tags: Field.list<string>(Field.string({ max: 8 }), {
    /**
     * At least one tag
     */
    min: 1,
    /**
     * At most five tags
     */
    max: 5,
  }),
}) {}

/**
 * Self-referential linked list node
 * @class
 */
class LinkNode {
  /**
   * Schema populated below for self reference
   */
  public static schema: Schema = Schema.of({})

  /**
   * Stored integer
   */
  public readonly value: number

  /**
   * Next node or null
   */
  public readonly next: LinkNode | null

  /**
   * @param value stored integer
   * @param next next node or null
   */
  public constructor(value: number, next: LinkNode | null) {
    this.value = value
    this.next = next
  }

  /**
   * Builds a node from schema values
   * @param values validated field values
   */
  public static from(values: Readonly<Record<string, unknown>>): LinkNode {
    return new LinkNode(
      values['value'] as number,
      values['next'] as LinkNode | null,
    )
  }
}

LinkNode.schema = Schema.of({
  value: Field.uint16(),
  next: Field.optional<LinkNode>(Field.packet<LinkNode>(LinkNode)),
})

/**
 * Wrapper containing an optional recursive link node
 * @class
 */
class LinkHolder extends Packet.of({
  head: Field.optional<LinkNode>(Field.packet<LinkNode>(LinkNode)),
  child: Field.packet<TreeNode>(TreeNode),
}) {}

test('describes protocols and exports standard JSON Schema with recursive $defs', (): void => {
  const binary = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Frame cap
     */
    maxFrameLength: 4096,
  })
    .add<TreeNode>(7, TreeNode, 'client')
    .versioned({
      /**
       * Protocol version
       */
      version: 2,
    })
    .rpc()

  const binaryInfo = binary.describe()
  expect<string>(binaryInfo.format).toBe('binary')
  expect<number>(binaryInfo.maxFrameLength).toBe(4096)
  expect<boolean>(binaryInfo.handshake).toBe(true)
  expect<boolean>(binaryInfo.sharded).toBe(false)
  expect<boolean>(binaryInfo.rpc).toBe(true)

  const nodePacket = binaryInfo.packets.find(
    (packet): boolean => packet.opcode === 7,
  )
  expect<string | undefined>(nodePacket?.type).toBe('TreeNode')
  expect<string | undefined>(nodePacket?.fields['angle']?.kind).toBe(
    'quantized',
  )
  expect<number | undefined>(nodePacket?.fields['angle']?.bits).toBe(10)
  expect<readonly string[] | undefined>(
    nodePacket?.fields['role']?.choices,
  ).toEqual(['player', 'admin'])
  expect<unknown>(nodePacket?.fields['tag']?.literal).toBe('v1')
  expect<unknown>(nodePacket?.fields['retries']?.default).toBe(3)
  expect<boolean | undefined>(nodePacket?.fields['retries']?.optional).toBe(
    true,
  )

  const json = JsonProtocol.of().add<LinkHolder>('holder', LinkHolder)
  const jsonInfo = json.describe()
  expect<string>(jsonInfo.format).toBe('json')
  expect<string | undefined>(jsonInfo.packets[0]?.name).toBe('holder')
  expect<unknown>(jsonInfo.packets[0]?.fields['head']?.nested).toEqual({
    value: { kind: 'uint16', min: 0, max: 65535 },
    next: {
      kind: 'nested',
      nested: 'LinkNode',
      optional: true,
      inner: { kind: 'nested', nested: 'LinkNode' },
    },
  })

  const schema = TreeNode.schema.toJsonSchema()
  expect<string>(schema.type).toBe('object')
  expect<boolean>(schema.additionalProperties).toBe(false)
  expect<readonly string[]>(schema.required).toEqual([
    'label',
    'angle',
    'role',
    'tag',
    'coords',
    'scores',
    'choice',
    'tags',
  ])
  expect<number | undefined>(schema.properties['label']?.minLength).toBe(1)
  expect<number | undefined>(schema.properties['label']?.maxLength).toBe(16)
  expect<string | undefined>(schema.properties['label']?.pattern).toBe(
    '^(?:[a-z]+)$',
  )
  expect<number | undefined>(schema.properties['angle']?.minimum).toBe(0)
  expect<number | undefined>(schema.properties['angle']?.maximum).toBe(360)
  expect<readonly string[] | undefined>(
    schema.properties['role']?.enum,
  ).toEqual(['player', 'admin'])
  expect<unknown>(schema.properties['tag']?.const).toBe('v1')
  expect<unknown>(schema.properties['retries']?.default).toBe(3)
  expect<number | undefined>(
    schema.properties['coords']?.prefixItems?.length,
  ).toBe(2)
  expect<number | undefined>(schema.properties['tags']?.minItems).toBe(1)
  expect<number | undefined>(schema.properties['tags']?.maxItems).toBe(5)

  const recursiveSchema = LinkNode.schema.toJsonSchema()
  expect<string>(recursiveSchema.type).toBe('object')
  expect<string | undefined>(
    recursiveSchema.properties['next']?.anyOf?.[0]?.$ref,
  ).toBe('#/$defs/Root')
  expect<boolean>(recursiveSchema.$defs?.['Root'] !== undefined).toBe(true)

  /**
   * Discriminated variant A
   * @class
   */
  class PingAction extends Packet.of({ seq: Field.uint32() }) {}

  /**
   * Discriminated variant B
   * @class
   */
  class BanAction extends Packet.of({ reason: Field.string({ max: 64 }) }) {}

  /**
   * Packet using new field types for schema export checks
   * @class
   */
  class RichSchema extends Packet.of({
    id: Field.uuid(),
    flags: Field.flags(['admin', 'muted']),
    tags: Field.set<string>(Field.string({ max: 16 }), { min: 1, max: 4 }),
    at: Field.date(),
    email: Field.string({ format: 'email' }),
    site: Field.string({ format: 'url' }),
    action: Field.discriminated('kind', { ping: PingAction, ban: BanAction }),
  }) {}

  const richProto = JsonProtocol.of().add<RichSchema>('rich', RichSchema)
  const richInfo = richProto.describe().packets[0]?.fields
  expect<string | undefined>(richInfo?.['id']?.kind).toBe('uuid')
  expect<readonly string[] | undefined>(richInfo?.['flags']?.flags).toEqual([
    'admin',
    'muted',
  ])
  expect<string | undefined>(richInfo?.['tags']?.kind).toBe('set')
  expect<string | undefined>(richInfo?.['at']?.kind).toBe('date')
  expect<string | undefined>(richInfo?.['email']?.format).toBe('email')
  expect<string | undefined>(richInfo?.['action']?.tag).toBe('kind')

  const richSchema = RichSchema.schema.toJsonSchema()
  expect<string | undefined>(richSchema.properties['id']?.format).toBe('uuid')
  expect<boolean | undefined>(
    richSchema.properties['flags']?.additionalProperties as boolean | undefined,
  ).toBe(false)
  expect<boolean | undefined>(richSchema.properties['tags']?.uniqueItems).toBe(
    true,
  )
  expect<string | undefined>(richSchema.properties['at']?.format).toBe(
    'date-time',
  )
  expect<string | undefined>(richSchema.properties['email']?.format).toBe(
    'email',
  )
  expect<string | undefined>(richSchema.properties['site']?.format).toBe('uri')
  expect<number | undefined>(
    richSchema.properties['action']?.oneOf?.length,
  ).toBe(2)
})

test('registers schema introspection on demand without loading it in browser bundles', async (): Promise<void> => {
  const browserEntry = new URL(
    '../../src/browser/binary/index.ts',
    import.meta.url,
  ).pathname
  const describeEntry = new URL('../../src/describe/index.ts', import.meta.url)
    .pathname
  const script = [
    `const { Field, Packet } = await import(${JSON.stringify(browserEntry)})`,
    'class Ping extends Packet.of({ id: Field.uint32() }) {}',
    'let threw = false',
    'try { Ping.schema.describe() } catch (error) { threw = error instanceof Error && error.message === "Schema describer is unavailable" }',
    'if (!threw) throw new Error("Expected describer to be unavailable")',
    `await import(${JSON.stringify(describeEntry)})`,
    'const described = Ping.schema.describe()',
    'if (described.id?.kind !== "uint32") throw new Error("Expected describe to work")',
    'const json = Ping.schema.toJsonSchema()',
    'if (json.properties.id?.type !== "integer") throw new Error("Expected toJsonSchema to work")',
  ].join('\n')

  const process = Bun.spawn([globalThis.process.execPath, '-e', script], {
    /**
     * Capture stderr for failure diagnostics
     */
    stderr: 'pipe',
  })
  const exitCode = await process.exited
  const stderr = await new Response(process.stderr).text()
  expect<string>(stderr).toBe('')
  expect<number>(exitCode).toBe(0)
})
