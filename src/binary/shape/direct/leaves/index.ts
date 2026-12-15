import type { FieldType } from '../../../../field/base/index.ts'
import { BigIntField } from '../../../../field/bigint/index.ts'
import { BooleanField } from '../../../../field/boolean/index.ts'
import { BytesField } from '../../../../field/bytes/index.ts'
import { ChoiceField } from '../../../../field/choice/index.ts'
import { DateField } from '../../../../field/date/index.ts'
import { FlagsField } from '../../../../field/flags/index.ts'
import { LiteralField } from '../../../../field/literal/index.ts'
import { NumberField } from '../../../../field/number/index.ts'
import { QuantizedField } from '../../../../field/quantized/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import { UuidField } from '../../../../field/uuid/index.ts'
import { DirectBits } from '../bits/index.ts'
import type { DirectContext } from '../context/index.ts'

/**
 * Emits direct byte write statements for scalar and leaf fields
 * @class
 */
export class DirectWriteLeaves {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Direct byte check and write statements for a leaf field, or null
   * @param field field descriptor
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  public static emit(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DirectContext,
  ): string | null {
    const little = context.little
    const parameters = context.parameters
    const values = context.values
    const owner = `f_${tag}`
    let bound = false
    const bindField = (): void => {
      if (bound) return

      bound = true
      parameters.push(owner)
      values.push(field)
    }
    const ruleLines = (): string[] => {
      if (field.rules.length === 0) return []

      bindField()
      return [
        `const rr_${tag} = ${owner}.breach(${value})`,
        `if (rr_${tag} !== null) throw new Failure(rr_${tag})`,
      ]
    }
    const fuse = (check: string, write: string): string => {
      const lines: string[] = []
      if (check.length > 0) lines.push(check)

      lines.push(...ruleLines())
      if (write.length > 0) lines.push(write)

      return lines.join('\n')
    }

    if (field instanceof NumberField) {
      bindField()
      const check = `if (${DirectBits.numberCheck(field, value)}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`
      if (field.kind === 'float32') {
        if (DirectBits.hostLittle) {
          const wordVar = `fw_${tag}`
          return fuse(
            check,
            [
              `sf32[0] = ${value}`,
              `const ${wordVar} = su32[0]`,
              DirectBits.emitPutInteger('at', 4, wordVar, little),
              'at += 4',
            ].join('\n'),
          )
        }

        return fuse(
          check,
          [
            `sv.setFloat32(0, ${value}, ${String(little)})`,
            'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]',
            'at += 4',
          ].join('\n'),
        )
      }

      if (field.kind === 'float64') {
        if (DirectBits.hostLittle) {
          const loVar = `fl_${tag}`
          const hiVar = `fh_${tag}`
          const put = little
            ? `${DirectBits.emitPutInteger('at', 4, loVar, true)}\n${DirectBits.emitPutInteger('at + 4', 4, hiVar, true)}`
            : `${DirectBits.emitPutInteger('at', 4, hiVar, false)}\n${DirectBits.emitPutInteger('at + 4', 4, loVar, false)}`
          return fuse(
            check,
            [
              `sf64[0] = ${value}`,
              `const ${loVar} = su32[0]`,
              `const ${hiVar} = su32[1]`,
              put,
              'at += 8',
            ].join('\n'),
          )
        }

        return fuse(
          check,
          [
            `sv.setFloat64(0, ${value}, ${String(little)})`,
            'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]; target[at + 4] = sb[4]; target[at + 5] = sb[5]; target[at + 6] = sb[6]; target[at + 7] = sb[7]',
            'at += 8',
          ].join('\n'),
        )
      }

      if (field.kind === 'varuint') {
        return fuse(
          check,
          [
            `if (${value} < 0x80) { target[at++] = ${value} }`,
            `else if (${value} < 0x4000) { target[at++] = (${value} & 0x7f) | 0x80; target[at++] = ${value} >>> 7 }`,
            `else if (${value} < 0x100000000) {`,
            `let vr_${tag} = ${value} >>> 0`,
            `while (vr_${tag} > 0x7f) { target[at++] = (vr_${tag} & 0x7f) | 0x80; vr_${tag} >>>= 7 }`,
            `target[at++] = vr_${tag}`,
            '} else {',
            `let vr_${tag} = ${value}`,
            `while (vr_${tag} > 0x7f) { target[at++] = (vr_${tag} % 0x80) | 0x80; vr_${tag} = Math.floor(vr_${tag} / 0x80) }`,
            `target[at++] = vr_${tag}`,
            '}',
          ].join('\n'),
        )
      }

      if (field.kind === 'varint') {
        return fuse(
          check,
          [
            `if (${value} >= -64 && ${value} <= 63) { target[at++] = ((${value} << 1) ^ (${value} >> 31)) >>> 0 }`,
            `else if (${value} >= -8192 && ${value} <= 8191) {`,
            `const vr_${tag} = ((${value} << 1) ^ (${value} >> 31)) >>> 0`,
            `target[at++] = (vr_${tag} & 0x7f) | 0x80; target[at++] = vr_${tag} >>> 7`,
            `} else if (${value} >= -2147483648 && ${value} <= 2147483647) {`,
            `let vr_${tag} = ((${value} << 1) ^ (${value} >> 31)) >>> 0`,
            `while (vr_${tag} > 0x7f) { target[at++] = (vr_${tag} & 0x7f) | 0x80; vr_${tag} >>>= 7 }`,
            `target[at++] = vr_${tag}`,
            `} else if (${value} >= -4503599627370496 && ${value} <= 4503599627370495) {`,
            `let vr_${tag} = ${value} < 0 ? -${value} * 2 - 1 : ${value} * 2`,
            `while (vr_${tag} > 0x7f) { target[at++] = (vr_${tag} % 0x80) | 0x80; vr_${tag} = Math.floor(vr_${tag} / 0x80) }`,
            `target[at++] = vr_${tag}`,
            '} else {',
            `let vb_${tag} = ${value} < 0 ? -BigInt(${value}) * 2n - 1n : BigInt(${value}) * 2n`,
            `while (vb_${tag} > 0x7fn) { target[at++] = Number(vb_${tag} & 0x7fn) | 0x80; vb_${tag} >>= 7n }`,
            `target[at++] = Number(vb_${tag})`,
            '}',
          ].join('\n'),
        )
      }

      const width = DirectBits.integerWidth(field.kind)
      if (width === null) return null

      return fuse(
        check,
        `${DirectBits.emitPutInteger('at', width, value, little)}\nat += ${String(width)}`,
      )
    }

    if (field instanceof BigIntField) {
      bindField()
      const min = `${String(field.min)}n`
      const max = `${String(field.max)}n`
      const check = `if (typeof ${value} !== 'bigint' || ${value} < ${min} || ${value} > ${max}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`
      if (DirectBits.hostLittle) {
        const loVar = `bl_${tag}`
        const hiVar = `bh_${tag}`
        const put = little
          ? `${DirectBits.emitPutInteger('at', 4, loVar, true)}\n${DirectBits.emitPutInteger('at + 4', 4, hiVar, true)}`
          : `${DirectBits.emitPutInteger('at', 4, hiVar, false)}\n${DirectBits.emitPutInteger('at + 4', 4, loVar, false)}`
        return fuse(
          check,
          [
            `${field.kind === 'int64' ? 'si64[0]' : 'su64[0]'} = ${value}`,
            `const ${loVar} = su32[0]`,
            `const ${hiVar} = su32[1]`,
            put,
            'at += 8',
          ].join('\n'),
        )
      }

      return fuse(
        check,
        [
          `sv.${field.kind === 'int64' ? 'setBigInt64' : 'setBigUint64'}(0, ${value}, ${String(little)})`,
          'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]; target[at + 4] = sb[4]; target[at + 5] = sb[5]; target[at + 6] = sb[6]; target[at + 7] = sb[7]',
          'at += 8',
        ].join('\n'),
      )
    }

    if (field instanceof QuantizedField) {
      bindField()
      const rawVar = `qw_${tag}`
      const min = String(field.min)
      const step = String(field.precision)
      const steps = String(field.steps)
      return fuse(
        `if (typeof ${value} !== 'number' || !Number.isFinite(${value})) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
        [
          `const qi_${tag} = Math.round((${value} - (${min})) / ${step})`,
          `const ${rawVar} = qi_${tag} < 0 ? 0 : qi_${tag} > ${steps} ? ${steps} : qi_${tag}`,
          DirectBits.emitPutInteger('at', field.width, rawVar, little),
          `at += ${String(field.width)}`,
        ].join('\n'),
      )
    }

    if (field instanceof BooleanField) {
      bindField()
      return fuse(
        `if (typeof ${value} !== 'boolean') throw new Failure(${owner}.refusal(${value}) ?? 'Boolean is invalid')`,
        `target[at++] = ${value} ? 1 : 0`,
      )
    }

    if (ChoiceField.is(field)) {
      bindField()
      const idxVar = `ci_${tag}`
      return fuse(
        `const ${idxVar} = typeof ${value} === 'string' ? ${owner}.indexOf(${value}) : -1\nif (${idxVar} < 0) throw new Failure('Choice is unknown')`,
        `${DirectBits.emitPutInteger('at', field.width, idxVar, little)}\nat += ${String(field.width)}`,
      )
    }

    if (field instanceof LiteralField) {
      const literalVar = `lt_${tag}`
      parameters.push(literalVar)
      values.push(field.value)
      return fuse(
        `if (${value} !== ${literalVar}) throw new Failure('Value is unexpected')`,
        '',
      )
    }

    if (field instanceof BytesField) {
      bindField()
      if (field.fixed !== null) {
        const size = String(field.fixed)
        return fuse(
          `if (!(${value} instanceof Uint8Array) || ${value}.length !== ${size}) throw new Failure(${owner}.refusal(${value}) ?? 'Bytes are invalid')`,
          [
            field.fixed >= 24
              ? `target.set(${value}, at)`
              : `Buf.copyBytes(${value}, 0, target, at, ${size})`,
            `at += ${size}`,
          ].join('\n'),
        )
      }

      const checks = [`!(${value} instanceof Uint8Array)`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      const lenVar = `bl_${tag}`
      const lines = [`const ${lenVar} = ${value}.length`]
      if (field.prefix !== 0) {
        const largest = 2 ** (8 * field.prefix) - 1
        lines.push(
          `if (${lenVar} > ${String(largest)}) throw new Failure('Length is too large')`,
          DirectBits.emitPutInteger('at', field.prefix, lenVar, little),
          `at += ${String(field.prefix)}`,
        )
      }

      lines.push(
        `if (${lenVar} >= 24) target.set(${value}, at)`,
        `else Buf.copyBytes(${value}, 0, target, at, ${lenVar})`,
        `at += ${lenVar}`,
      )
      return fuse(
        `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Bytes are invalid')`,
        lines.join('\n'),
      )
    }

    if (field instanceof UuidField) {
      return fuse(
        `if (typeof ${value} !== 'string' || !Uuid.writeBytes(${value}, target, at)) throw new Failure('UUID is invalid')`,
        'at += 16',
      )
    }

    if (FlagsField.is(field)) {
      bindField()
      const maskVar = `fm_${tag}`
      return fuse(
        `const ${maskVar} = ${owner}.pack(${value})\nif (${maskVar} < 0) throw new Failure('Flags are invalid')`,
        `${DirectBits.emitPutInteger('at', field.width, maskVar, little)}\nat += ${String(field.width)}`,
      )
    }

    if (field instanceof DateField) {
      bindField()
      const msVar = `dm_${tag}`
      const hiVar = `dh_${tag}`
      const loVar = `dl_${tag}`
      const put = little
        ? `${DirectBits.emitPutInteger('at', 4, loVar, true)}\n${DirectBits.emitPutInteger('at + 4', 4, hiVar, true)}`
        : `${DirectBits.emitPutInteger('at', 4, hiVar, false)}\n${DirectBits.emitPutInteger('at + 4', 4, loVar, false)}`
      return fuse(
        [
          `if (!(${value} instanceof Date)) throw new Failure('Date is invalid')`,
          `const ${msVar} = ${value}.getTime()`,
          `if (!Number.isFinite(${msVar}) || ${msVar} < ${String(field.minMs)} || ${msVar} > ${String(field.maxMs)}) throw new Failure(${owner}.refusal(${value}) ?? 'Date is out of range')`,
        ].join('\n'),
        [
          `const ${hiVar} = Math.floor(${msVar} / 4294967296)`,
          `const ${loVar} = ${msVar} >>> 0`,
          put,
          'at += 8',
        ].join('\n'),
      )
    }

    if (field instanceof TextField) {
      bindField()
      const checks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      const checkLines = [
        `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Text is invalid')`,
      ]
      if (field.hasContentCheck) {
        checkLines.push(
          `const tc_${tag} = ${owner}.checkContent(${value})`,
          `if (tc_${tag} !== null) throw new Failure(tc_${tag})`,
        )
      }

      const prefix = field.prefix
      const largest = 2 ** (8 * prefix) - 1
      const lenVar = `sl_${tag}`
      const lines = [
        `const st_${tag} = ${value}.length`,
        `let ${lenVar} = 0`,
        `if (st_${tag} > 0) {`,
        `if (st_${tag} <= 48) {`,
        `let ac_${tag} = true`,
        `const s0_${tag} = at + ${String(prefix)}`,
        `for (let i_${tag} = 0; i_${tag} < st_${tag}; i_${tag}++) {`,
        `const c_${tag} = ${value}.charCodeAt(i_${tag})`,
        `if (c_${tag} > 0x7f) { ac_${tag} = false; break }`,
        `target[s0_${tag} + i_${tag}] = c_${tag}`,
        '}',
        `${lenVar} = ac_${tag} ? st_${tag} : runtimeBytes.utf8Write(target, ${value}, s0_${tag}, 3 * st_${tag})`,
        '} else {',
        `${lenVar} = runtimeBytes.utf8Write(target, ${value}, at + ${String(prefix)}, 3 * st_${tag})`,
        '}',
        '}',
        `if (${lenVar} > ${String(largest)}) throw new Failure('Length is too large')`,
        DirectBits.emitPutInteger('at', prefix, lenVar, little),
        `at += ${String(prefix)} + ${lenVar}`,
      ]
      return fuse(checkLines.join('\n'), lines.join('\n'))
    }

    return null
  }
}
