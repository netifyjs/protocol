/**
 * How to move between two samples
 */
export type TrackOptions = {
  /**
   * Size of a full turn for each field, or 0
   */
  readonly circles: readonly number[]

  /**
   * Distance that counts as a teleport
   */
  readonly jump: number
}

/**
 * Where something was over time
 * @class
 */
export class MotionTrack {
  /**
   * Samples it starts with room for
   */
  private static readonly initial: number = 16

  /**
   * How to move between two samples
   */
  private readonly options: TrackOptions

  /**
   * Fields in each sample
   */
  private readonly width: number

  /**
   * Time of each sample
   */
  private times: Float64Array

  /**
   * Values of each sample in a row
   */
  private values: Float64Array

  /**
   * Place of the oldest sample
   */
  private head: number

  /**
   * Samples held
   */
  private count: number

  /**
   * @param options how to move between two samples
   */
  public constructor(options: TrackOptions) {
    this.options = options
    this.width = options.circles.length
    this.times = new Float64Array(MotionTrack.initial)
    this.values = new Float64Array(MotionTrack.initial * this.width)
    this.head = 0
    this.count = 0
  }

  /**
   * Whether every full turn has a size that works
   * @param circles size of a full turn by field
   */
  public static areCircles(
    circles: Partial<Readonly<Record<string, number>>>,
  ): boolean {
    return Object.values<number | undefined>(circles).every(
      (circle: number | undefined): boolean =>
        circle === undefined || (Number.isFinite(circle) && circle > 0),
    )
  }

  /**
   * Adds a sample if anything moved
   * @param time when it was taken
   * @param before when the tick before was
   * @param sample one value per field
   * @param keep oldest time that's still needed
   */
  public add(
    time: number,
    before: number,
    sample: readonly number[],
    keep: number,
  ): void {
    if (this.count > 0) {
      const last = this.count - 1
      const latest = this.time(last)
      if (time < latest || this.matches(last, sample)) return

      if (time === latest) {
        this.write(last, time, sample)
        return
      }

      if (before > latest) this.hold(before, keep)
    }

    this.push(time, keep)
    this.write(this.count - 1, time, sample)
  }

  /**
   * Works out where it was
   * @param time moment to look at
   * @param out gets one value per field
   */
  public read(time: number, out: number[]): void {
    let after = this.count
    while (after > 0 && this.time(after - 1) > time) after -= 1

    if (after === 0 || after === this.count) {
      this.copy(Math.min(after, this.count - 1), out)
      return
    }

    const from = after - 1
    const start = this.time(from)
    const part = (time - start) / (this.time(after) - start)
    if (this.jumps(from, after)) this.copy(from, out)
    else this.blend(from, after, part, out)
  }

  /**
   * Repeats the newest sample at a later time
   * @param time when it still held
   * @param keep oldest time that's still needed
   */
  private hold(time: number, keep: number): void {
    this.push(time, keep)

    const from = this.row(this.count - 2)
    this.times[this.place(this.count - 1)] = time
    this.values.copyWithin(this.row(this.count - 1), from, from + this.width)
  }

  /**
   * Makes room for one more sample
   * @param time when it's from
   * @param keep oldest time that's still needed
   */
  private push(time: number, keep: number): void {
    while (this.count > 2 && this.time(1) <= Math.min(keep, time)) {
      this.head = this.place(1)
      this.count -= 1
    }

    if (this.count === this.times.length) this.grow()
    this.count += 1
  }

  /**
   * Doubles the room
   */
  private grow(): void {
    const { times, values, width, count, head } = this
    const size = times.length
    const split = size - head
    this.times = new Float64Array(size * 2)
    this.values = new Float64Array(size * 2 * width)
    this.times.set(times.subarray(head), 0)
    this.times.set(times.subarray(0, count - split), split)
    this.values.set(values.subarray(head * width), 0)
    this.values.set(values.subarray(0, (count - split) * width), split * width)
    this.head = 0
  }

  /**
   * Fills in a sample
   * @param index which one, oldest first
   * @param time when it was taken
   * @param sample one value per field
   */
  private write(index: number, time: number, sample: readonly number[]): void {
    const row = this.row(index)
    this.times[this.place(index)] = time
    for (let field = 0; field < this.width; field++) {
      this.values[row + field] = sample[field] ?? 0
    }
  }

  /**
   * Whether a sample holds the same values
   * @param index which one, oldest first
   * @param sample one value per field
   */
  private matches(index: number, sample: readonly number[]): boolean {
    const row = this.row(index)
    for (let field = 0; field < this.width; field++) {
      if (this.values[row + field] !== sample[field]) return false
    }

    return true
  }

  /**
   * Whether it teleported between two samples
   * @param from the earlier one
   * @param to the later one
   */
  private jumps(from: number, to: number): boolean {
    const { circles, jump } = this.options
    if (jump === Infinity) return false

    const first = this.row(from)
    const second = this.row(to)
    let distance = 0
    for (let field = 0; field < this.width; field++) {
      if (circles[field] !== 0) continue

      const step =
        (this.values[second + field] ?? 0) - (this.values[first + field] ?? 0)
      distance += step * step
    }

    return distance > jump * jump
  }

  /**
   * Mixes two samples
   * @param from the earlier one
   * @param to the later one
   * @param part how far along, 0 to 1
   * @param out gets one value per field
   */
  private blend(from: number, to: number, part: number, out: number[]): void {
    const first = this.row(from)
    const second = this.row(to)
    for (let field = 0; field < this.width; field++) {
      const start = this.values[first + field] ?? 0
      const circle = this.options.circles[field] ?? 0
      let step = (this.values[second + field] ?? 0) - start
      if (circle > 0) step -= Math.round(step / circle) * circle

      out[field] = start + step * part
    }
  }

  /**
   * Reads a sample
   * @param index which one, oldest first
   * @param out gets one value per field
   */
  private copy(index: number, out: number[]): void {
    const row = this.row(index)
    for (let field = 0; field < this.width; field++) {
      out[field] = this.values[row + field] ?? 0
    }
  }

  /**
   * When a sample was taken
   * @param index which one, oldest first
   */
  private time(index: number): number {
    return this.times[this.place(index)] ?? 0
  }

  /**
   * First value of a sample
   * @param index which one, oldest first
   */
  private row(index: number): number {
    return this.place(index) * this.width
  }

  /**
   * Where a sample is kept
   * @param index which one, oldest first
   */
  private place(index: number): number {
    return (this.head + index) & (this.times.length - 1)
  }
}
