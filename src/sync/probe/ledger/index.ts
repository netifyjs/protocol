import { BrowserBinaryReader } from '../../../browser/binary/codec/reader/index.ts'
import type { EntityKind } from '../../kind/index.ts'
import { HeadReader } from '../../head/index.ts'
import { SyncOperation } from '../../operation/index.ts'
import type { WorldEngine } from '../../world/engine/index.ts'
import { KindCost } from '../cost/index.ts'
import type { ProbedCost, ProbedCosts, ProbedWeight } from '../report/index.ts'

/**
 * Bytes one entity took so far
 */
type EntityWeight = {
  /**
   * The entity's number
   */
  readonly id: number

  /**
   * Number of its class
   */
  readonly kind: number

  /**
   * What it took
   */
  bytes: number
}

/**
 * Reads frames back to see where their bytes went
 * @class
 */
export class FrameLedger {
  /**
   * Entities worth listing
   */
  private static readonly most: number = 10

  /**
   * World the frames are from
   */
  private readonly world: WorldEngine

  /**
   * Reads the frames
   */
  private readonly reader: BrowserBinaryReader

  /**
   * Reads who each part of a frame is about
   */
  private readonly head: HeadReader

  /**
   * Bytes by class
   */
  private readonly kinds: Map<number, KindCost>

  /**
   * Bytes by entity
   */
  private readonly entities: Map<number, EntityWeight>

  /**
   * Bytes spent on things going out of view
   */
  private leaves: number

  /**
   * Bytes counted since the last time
   */
  private total: number

  /**
   * @param world world the frames are from
   */
  public constructor(world: WorldEngine) {
    this.world = world
    this.reader = new BrowserBinaryReader('big')
    this.head = new HeadReader()
    this.kinds = new Map<number, KindCost>()
    this.entities = new Map<number, EntityWeight>()
    this.leaves = 0
    this.total = 0
  }

  /**
   * Bytes counted since the last time
   */
  public get counted(): number {
    return this.total
  }

  /**
   * Counts a frame
   * @param body the packed changes
   */
  public add(body: Uint8Array): void {
    const { reader } = this
    this.total += body.length
    this.head.start()
    reader.begin(body, 0, body.length)
    try {
      while (reader.remaining > 0 && this.read());
    } finally {
      reader.reset()
    }
  }

  /**
   * Hands over the counts and starts again
   * @param scale what to multiply counts by
   */
  public take(scale: number): ProbedCosts {
    const kinds = [...this.kinds.values()].map((cost: KindCost) =>
      cost.report(scale),
    )
    kinds.sort(
      (left: ProbedCost, right: ProbedCost): number => right.bytes - left.bytes,
    )

    const heaviest = this.heaviest().map(
      (weight: EntityWeight): ProbedWeight => ({
        ...weight,
        bytes: weight.bytes * scale,
      }),
    )
    const leaves = this.leaves * scale

    this.clear()
    return { kinds, leaves, heaviest }
  }

  /**
   * Drops the counts
   */
  public clear(): void {
    this.kinds.clear()
    this.entities.clear()
    this.leaves = 0
    this.total = 0
  }

  /**
   * Entities that took the most, heaviest first
   */
  private heaviest(): EntityWeight[] {
    const top: EntityWeight[] = []
    for (const weight of this.entities.values()) {
      const last = top.at(-1)
      if (top.length === FrameLedger.most) {
        if (last === undefined || weight.bytes <= last.bytes) continue

        top.pop()
      }

      const place = top.findIndex(
        (other: EntityWeight): boolean => other.bytes < weight.bytes,
      )
      top.splice(place < 0 ? top.length : place, 0, weight)
    }

    return top
  }

  /**
   * Counts one entity's part, and says whether to read on
   */
  private read(): boolean {
    const { reader, head } = this
    const start = reader.remaining
    head.read(reader)

    const { id, operation } = head
    if (
      operation === SyncOperation.hide ||
      operation === SyncOperation.remove
    ) {
      this.leaves += start - reader.remaining
      return true
    }

    const enters = operation === SyncOperation.enter
    const kind = enters
      ? this.world.kinds.find(reader.varUint())
      : (this.world.entries.get(id)?.kind ?? null)
    if (kind === null) return false

    const cost = this.costOf(kind)
    this.readFields(kind, enters ? kind.whole : kind.check(head.mask), cost)

    const bytes = start - reader.remaining
    if (enters) cost.enter(bytes)
    else cost.update(bytes)

    const known = this.entities.get(id)
    if (known === undefined) {
      this.entities.set(id, { id, kind: kind.number, bytes })
    } else known.bytes += bytes

    return true
  }

  /**
   * Counts the fields that are there
   * @param kind class of the entity
   * @param mask bit for each field
   * @param cost where they're counted
   */
  private readFields(kind: EntityKind, mask: number, cost: KindCost): void {
    const { reader } = this
    for (let rest = mask; rest !== 0; rest &= rest - 1) {
      const index = 31 - Math.clz32(rest & -rest)
      const before = reader.remaining
      kind.readOne(index, reader)
      cost.field(index, before - reader.remaining)
    }
  }

  /**
   * Counts for a class
   * @param kind the class
   */
  private costOf(kind: EntityKind): KindCost {
    const known = this.kinds.get(kind.number)
    if (known !== undefined) return known

    const cost = new KindCost(kind.number, kind.names.length)
    this.kinds.set(kind.number, cost)
    return cost
  }
}
