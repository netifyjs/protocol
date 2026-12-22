/**
 * Reads and writes ISO 8601 timestamps straight on bytes
 * @class
 */
export class IsoDate {
  /**
   * Bytes in a timestamp with a four digit year
   */
  public static readonly length: number = 24

  /**
   * Milliseconds in a day
   */
  private static readonly day: number = 86_400_000

  /**
   * Days in 400 years
   */
  private static readonly era: number = 146_097

  /**
   * Days between 1 March of year 0 and 1970
   */
  private static readonly epoch: number = 719_468

  /**
   * First millisecond of year 0
   */
  private static readonly first: number = -62_167_219_200_000

  /**
   * Last millisecond of year 9999
   */
  private static readonly last: number = 253_402_300_799_999

  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Writes a timestamp and returns where it ends
   * @param target where the bytes go
   * @param at index to write at
   * @param date a valid date
   */
  public static write(target: Uint8Array, at: number, date: Date): number {
    const ms = date.getTime()
    if (!(ms >= IsoDate.first && ms <= IsoDate.last)) {
      return IsoDate.writeLong(target, at, date.toISOString())
    }

    const days = Math.floor(ms / IsoDate.day)
    const rest = ms - days * IsoDate.day
    const shifted = days + IsoDate.epoch
    const era = Math.floor(shifted / IsoDate.era)
    const inEra = shifted - era * IsoDate.era
    const leaps =
      ((inEra / 1460) | 0) - ((inEra / 36_524) | 0) + ((inEra / 146_096) | 0)
    const yearInEra = ((inEra - leaps) / 365) | 0
    const inYear = inEra - IsoDate.daysBefore(yearInEra)
    const shiftedMonth = ((5 * inYear + 2) / 153) | 0
    const month = shiftedMonth < 10 ? shiftedMonth + 3 : shiftedMonth - 9
    const year = yearInEra + era * 400 + (month <= 2 ? 1 : 0)
    const century = (year / 100) | 0
    const seconds = (rest / 1000) | 0
    const minutes = (seconds / 60) | 0
    const hours = (minutes / 60) | 0
    const millis = rest - seconds * 1000
    const hundreds = (millis / 100) | 0

    IsoDate.pair(target, at, century)
    IsoDate.pair(target, at + 2, year - century * 100)
    target[at + 4] = 0x2d
    IsoDate.pair(target, at + 5, month)
    target[at + 7] = 0x2d
    IsoDate.pair(
      target,
      at + 8,
      inYear - (((153 * shiftedMonth + 2) / 5) | 0) + 1,
    )
    target[at + 10] = 0x54
    IsoDate.pair(target, at + 11, hours)
    target[at + 13] = 0x3a
    IsoDate.pair(target, at + 14, minutes - hours * 60)
    target[at + 16] = 0x3a
    IsoDate.pair(target, at + 17, seconds - minutes * 60)
    target[at + 19] = 0x2e
    target[at + 20] = 48 + hundreds
    IsoDate.pair(target, at + 21, millis - hundreds * 100)
    target[at + 23] = 0x5a
    return at + IsoDate.length
  }

  /**
   * Epoch milliseconds of a timestamp, or NaN if it isn't in the usual form
   * @param bytes what came in
   * @param at where it starts
   */
  public static read(bytes: Uint8Array, at: number): number {
    if (
      bytes[at + 4] !== 0x2d ||
      bytes[at + 7] !== 0x2d ||
      bytes[at + 10] !== 0x54 ||
      bytes[at + 13] !== 0x3a ||
      bytes[at + 16] !== 0x3a ||
      bytes[at + 19] !== 0x2e ||
      bytes[at + 23] !== 0x5a
    ) {
      return Number.NaN
    }

    const century = IsoDate.digits(bytes, at)
    const decade = IsoDate.digits(bytes, at + 2)
    const month = IsoDate.digits(bytes, at + 5)
    const day = IsoDate.digits(bytes, at + 8)
    const hour = IsoDate.digits(bytes, at + 11)
    const minute = IsoDate.digits(bytes, at + 14)
    const second = IsoDate.digits(bytes, at + 17)
    const tenths = IsoDate.digits(bytes, at + 20)
    const thousandths = (bytes[at + 22] ?? 0) - 48
    const year = century * 100 + decade
    if (
      century < 0 ||
      decade < 0 ||
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > IsoDate.daysIn(year, month) ||
      hour < 0 ||
      hour > 23 ||
      minute < 0 ||
      minute > 59 ||
      second < 0 ||
      second > 59 ||
      tenths < 0 ||
      thousandths < 0 ||
      thousandths > 9
    ) {
      return Number.NaN
    }

    const shiftedYear = month <= 2 ? year - 1 : year
    const era = Math.floor(shiftedYear / 400)
    const inYear =
      Math.trunc((153 * (month > 2 ? month - 3 : month + 9) + 2) / 5) + day - 1
    const days =
      era * IsoDate.era +
      IsoDate.daysBefore(shiftedYear - era * 400) +
      inYear -
      IsoDate.epoch
    return (
      days * IsoDate.day +
      ((hour * 60 + minute) * 60 + second) * 1000 +
      tenths * 10 +
      thousandths
    )
  }

  /**
   * Writes a timestamp with a six digit year
   * @param target where the bytes go
   * @param at index to write at
   * @param text the timestamp
   */
  private static writeLong(
    target: Uint8Array,
    at: number,
    text: string,
  ): number {
    for (let index = 0; index < text.length; index++) {
      target[at + index] = text.charCodeAt(index)
    }

    return at + text.length
  }

  /**
   * Days in the years before one, counting from March
   * @param year year in its 400 year era
   */
  private static daysBefore(year: number): number {
    return year * 365 + ((year / 4) | 0) - ((year / 100) | 0)
  }

  /**
   * Days in a month
   * @param year full year
   * @param month from 1 to 12
   */
  private static daysIn(year: number, month: number): number {
    if (month !== 2) return 30 + ((month + (month >> 3)) & 1)

    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28
  }

  /**
   * Writes a number below 100 as two digits
   * @param target where the bytes go
   * @param at index to write at
   * @param value the number
   */
  private static pair(target: Uint8Array, at: number, value: number): void {
    const tens = (value / 10) | 0
    target[at] = 48 + tens
    target[at + 1] = 48 + value - tens * 10
  }

  /**
   * Reads two digits, or -1
   * @param bytes what came in
   * @param at where they start
   */
  private static digits(bytes: Uint8Array, at: number): number {
    const tens = (bytes[at] ?? 0) - 48
    const ones = (bytes[at + 1] ?? 0) - 48
    if (tens < 0 || tens > 9 || ones < 0 || ones > 9) return -1

    return tens * 10 + ones
  }
}
