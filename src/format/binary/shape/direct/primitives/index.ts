import { Runtime } from '@netifyjs/netify'

import { DoubleWords } from '../../../../double/index.ts'
import { Compiled } from '../../../../../compiled/index.ts'
import type { FieldType } from '../../../../../field/base/index.ts'
import { BigIntField } from '../../../../../field/bigint/index.ts'
import { BooleanField } from '../../../../../field/boolean/index.ts'
import { BytesField } from '../../../../../field/bytes/index.ts'
import { ChoiceField } from '../../../../../field/choice/index.ts'
import { DateField } from '../../../../../field/date/index.ts'
import { FlagsField } from '../../../../../field/flags/index.ts'
import { LiteralField } from '../../../../../field/literal/index.ts'
import { NumberField } from '../../../../../field/number/index.ts'
import { QuantizedField } from '../../../../../field/quantized/index.ts'
import { TextField } from '../../../../../field/text/index.ts'
import { UuidField } from '../../../../../field/uuid/index.ts'
import { DirectBits } from '../bits/index.ts'
import type { DirectContext } from '../context/index.ts'

/**
 * Emits direct byte read statements for scalar and leaf fields
 * @class
 */
export class DirectReadPrimitives {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Direct byte read statements for a leaf field, or null
   * @param field field descriptor
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param context compilation state
   * @param checked whether a coalesced bounds check already covers this field
   */
  public static emit(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DirectContext,
    checked: boolean,
  ): string {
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
    const appendRule = (code: string): string => {
      if (field.rules.length === 0) return code

      bindField()
      return `${code}\nconst rr_${tag} = ${owner}.breach(${value})\nif (rr_${tag} !== null) throw new Failure(rr_${tag})`
    }

    if (field instanceof NumberField) {
      let read: string | null
      if (field.kind === 'float32') {
        const lines: string[] = []
        if (!checked) {
          lines.push(
            "if (at + 4 > end) throw new Failure('Packet is too short')",
          )
        }

        if (DirectBits.hostLittle) {
          const word = little
            ? 'bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)'
            : '(bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]'
          lines.push(`su32[0] = ${word}`, `const ${value} = sf32[0]`, 'at += 4')
        } else {
          lines.push(
            'sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]',
            `const ${value} = sv.getFloat32(0, ${String(little)})`,
            'at += 4',
          )
        }

        read = lines.join('\n')
      } else if (field.kind === 'float64') {
        const lines: string[] = []
        if (!checked) {
          lines.push(
            "if (at + 8 > end) throw new Failure('Packet is too short')",
          )
        }

        if (DirectBits.hostLittle) {
          const first = little
            ? 'bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)'
            : '(bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]'
          const second = little
            ? 'bytes[at + 4] | (bytes[at + 5] << 8) | (bytes[at + 6] << 16) | (bytes[at + 7] << 24)'
            : '(bytes[at + 4] << 24) | (bytes[at + 5] << 16) | (bytes[at + 6] << 8) | bytes[at + 7]'
          lines.push(
            `let ${value}`,
            little
              ? DoubleWords.emit(second, first, value)
              : DoubleWords.emit(first, second, value),
            'at += 8',
          )
        } else {
          lines.push(
            'sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]',
            `const ${value} = sv.getFloat64(0, ${String(little)})`,
            'at += 8',
          )
        }

        read = lines.join('\n')
      } else if (field.kind === 'varuint') {
        read = [
          "if (at >= end) throw new Failure('Packet is too short')",
          `let ${value} = bytes[at++]`,
          `if (${value} >= 0x80) {`,
          `${value} &= 0x7f`,
          "if (at >= end) throw new Failure('Packet is too short')",
          `let b_${tag} = bytes[at++]`,
          `if (b_${tag} === 0) throw new Failure('Varint is overlong')`,
          `if (b_${tag} < 0x80) {`,
          `${value} |= b_${tag} << 7`,
          '} else {',
          `${value} |= (b_${tag} & 0x7f) << 7`,
          "if (at >= end) throw new Failure('Packet is too short')",
          `b_${tag} = bytes[at++]`,
          `if (b_${tag} === 0) throw new Failure('Varint is overlong')`,
          `if (b_${tag} < 0x80) {`,
          `${value} |= b_${tag} << 14`,
          '} else {',
          `${value} |= (b_${tag} & 0x7f) << 14`,
          "if (at >= end) throw new Failure('Packet is too short')",
          `b_${tag} = bytes[at++]`,
          `if (b_${tag} === 0) throw new Failure('Varint is overlong')`,
          `if (b_${tag} < 0x80) {`,
          `${value} |= b_${tag} << 21`,
          '} else {',
          `${value} |= (b_${tag} & 0x7f) << 21`,
          `let sc_${tag} = 0x10000000`,
          `for (let c_${tag} = 4; ; c_${tag}++) {`,
          `if (c_${tag} >= 8) throw new Failure('Varint is too long')`,
          "if (at >= end) throw new Failure('Packet is too short')",
          `b_${tag} = bytes[at++]`,
          `if (b_${tag} === 0) throw new Failure('Varint is overlong')`,
          `if (c_${tag} === 7 && b_${tag} > 0x0f && b_${tag} < 0x80) throw new Failure('Varint is too large')`,
          `${value} += (b_${tag} & 0x7f) * sc_${tag}`,
          `if (b_${tag} < 0x80) break`,
          `sc_${tag} *= 0x80`,
          '}',
          '}',
          '}',
          '}',
          '}',
        ].join('\n')
      } else if (field.kind === 'varint') {
        read = [
          "if (at >= end) throw new Failure('Packet is too short')",
          `let vr_${tag} = bytes[at++]`,
          `let ${value}`,
          `if (vr_${tag} < 0x80) {`,
          `${value} = (vr_${tag} >>> 1) ^ -(vr_${tag} & 1)`,
          '} else {',
          `vr_${tag} &= 0x7f`,
          "if (at >= end) throw new Failure('Packet is too short')",
          `let b_${tag} = bytes[at++]`,
          `if (b_${tag} === 0) throw new Failure('Varint is overlong')`,
          `if (b_${tag} < 0x80) {`,
          `vr_${tag} |= b_${tag} << 7`,
          `${value} = (vr_${tag} >>> 1) ^ -(vr_${tag} & 1)`,
          '} else {',
          `vr_${tag} |= (b_${tag} & 0x7f) << 7`,
          "if (at >= end) throw new Failure('Packet is too short')",
          `b_${tag} = bytes[at++]`,
          `if (b_${tag} === 0) throw new Failure('Varint is overlong')`,
          `if (b_${tag} < 0x80) {`,
          `vr_${tag} |= b_${tag} << 14`,
          `${value} = (vr_${tag} >>> 1) ^ -(vr_${tag} & 1)`,
          '} else {',
          `vr_${tag} |= (b_${tag} & 0x7f) << 14`,
          "if (at >= end) throw new Failure('Packet is too short')",
          `b_${tag} = bytes[at++]`,
          `if (b_${tag} === 0) throw new Failure('Varint is overlong')`,
          `if (b_${tag} < 0x80) {`,
          `vr_${tag} |= b_${tag} << 21`,
          `${value} = (vr_${tag} >>> 1) ^ -(vr_${tag} & 1)`,
          '} else {',
          `vr_${tag} |= (b_${tag} & 0x7f) << 21`,
          `let sc_${tag} = 0x10000000`,
          `let hi_${tag} = false`,
          `for (let c_${tag} = 4; ; c_${tag}++) {`,
          `if (c_${tag} >= 8) throw new Failure('Varint is too long')`,
          "if (at >= end) throw new Failure('Packet is too short')",
          `b_${tag} = bytes[at++]`,
          `if (b_${tag} === 0) throw new Failure('Varint is overlong')`,
          `if (c_${tag} === 7) {`,
          `if (b_${tag} >= 0x80) throw new Failure('Varint is too long')`,
          `if (b_${tag} > 0x1f) throw new Failure('Varint is too large')`,
          `if (b_${tag} > 0x0f) {`,
          `const zz_${tag} = BigInt(vr_${tag}) + (BigInt(b_${tag}) << 49n)`,
          `${value} = Number((zz_${tag} & 1n) === 0n ? zz_${tag} >> 1n : -((zz_${tag} + 1n) >> 1n))`,
          `if (${value} < Number.MIN_SAFE_INTEGER || ${value} > Number.MAX_SAFE_INTEGER) throw new Failure('Varint is too large')`,
          `hi_${tag} = true; break`,
          '}',
          '}',
          `vr_${tag} += (b_${tag} & 0x7f) * sc_${tag}`,
          `if (b_${tag} < 0x80) break`,
          `sc_${tag} *= 0x80`,
          '}',
          `if (!hi_${tag}) ${value} = vr_${tag} % 2 === 0 ? vr_${tag} / 2 : -(vr_${tag} + 1) / 2`,
          '}',
          '}',
          '}',
          '}',
        ].join('\n')
      } else {
        read = DirectBits.emitReadInteger(field.kind, value, little, checked)
      }

      if (read === null) throw new Error('Field has no leaf form')
      if (!field.ruled) return read

      bindField()
      const guard = field.whole
        ? `${value} < ${String(field.min)} || ${value} > ${String(field.max)}`
        : field.narrowed
          ? `!Number.isFinite(${value}) || ${value} < ${String(field.min)} || ${value} > ${String(field.max)}`
          : `!Number.isFinite(${value})`
      return appendRule(
        `${read}\nif (${guard}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is out of range')`,
      )
    }

    if (field instanceof BigIntField) {
      const lines: string[] = []
      if (!checked) {
        lines.push("if (at + 8 > end) throw new Failure('Packet is too short')")
      }

      if (DirectBits.hostLittle) {
        if (little) {
          lines.push(
            'su32[0] = bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)',
            'su32[1] = bytes[at + 4] | (bytes[at + 5] << 8) | (bytes[at + 6] << 16) | (bytes[at + 7] << 24)',
          )
        } else {
          lines.push(
            'su32[1] = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]',
            'su32[0] = (bytes[at + 4] << 24) | (bytes[at + 5] << 16) | (bytes[at + 6] << 8) | bytes[at + 7]',
          )
        }

        lines.push(
          `const ${value} = ${field.kind === 'int64' ? 'si64[0]' : 'su64[0]'}`,
          'at += 8',
        )
      } else {
        lines.push(
          'sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]',
          `const ${value} = sv.${field.kind === 'int64' ? 'getBigInt64' : 'getBigUint64'}(0, ${String(little)})`,
          'at += 8',
        )
      }

      const read = lines.join('\n')
      if (!field.ruled) return read

      bindField()
      return appendRule(
        `${read}\nif (${value} < ${String(field.min)}n || ${value} > ${String(field.max)}n) throw new Failure(${owner}.refusal(${value}) ?? 'Number is out of range')`,
      )
    }

    if (field instanceof QuantizedField) {
      const rawVar = `qr_${tag}`
      const min = String(field.min)
      const max = String(field.max)
      const step = String(field.precision)
      const lines = [
        DirectBits.emitReadPrefix(field.width, rawVar, little, checked),
      ]
      const maxWire = 2 ** (8 * field.width) - 1
      if (field.steps < maxWire) {
        lines.push(
          `if (${rawVar} > ${String(field.steps)}) throw new Failure('Number is out of range')`,
        )
      }

      lines.push(
        `const qv_${tag} = ${min} + ${rawVar} * ${step}`,
        `const ${value} = qv_${tag} < ${min} ? ${min} : qv_${tag} > ${max} ? ${max} : qv_${tag}`,
      )
      return appendRule(lines.join('\n'))
    }

    if (field instanceof BooleanField) {
      const lines: string[] = []
      if (!checked) {
        lines.push("if (at >= end) throw new Failure('Packet is too short')")
      }

      lines.push(
        `const bf_${tag} = bytes[at++]`,
        `if (bf_${tag} > 1) throw new Failure('Flag is invalid')`,
        `const ${value} = bf_${tag} === 1`,
      )
      return appendRule(lines.join('\n'))
    }

    if (ChoiceField.is(field)) {
      const namesVar = `cn_${tag}`
      parameters.push(namesVar)
      values.push(field.names)
      const idxVar = `ci_${tag}`
      const readIdx = DirectBits.emitReadPrefix(
        field.width,
        idxVar,
        little,
        checked,
      )
      return appendRule(
        [
          readIdx,
          `const ${value} = ${namesVar}[${idxVar}]`,
          `if (${value} === undefined) throw new Failure('Choice is unknown')`,
        ].join('\n'),
      )
    }

    if (field instanceof LiteralField) {
      const literalVar = `lt_${tag}`
      parameters.push(literalVar)
      values.push(field.value)
      return appendRule(`const ${value} = ${literalVar}`)
    }

    if (field instanceof BytesField) {
      if (field.fixed !== null) {
        const size = String(field.fixed)
        const lines: string[] = []
        if (!checked) {
          lines.push(
            `if (at + ${size} > end) throw new Failure('Packet is too short')`,
          )
        }

        lines.push(
          `const ${value} = Shape.copySlice(bytes, at, ${size})`,
          `at += ${size}`,
        )
        return appendRule(lines.join('\n'))
      }

      const lengthVar = `bl_${tag}`
      const readLength =
        field.prefix === 0
          ? `const ${lengthVar} = end - at`
          : `${DirectBits.emitReadPrefix(field.prefix, lengthVar, little)}\nif (at + ${lengthVar} > end) throw new Failure('Packet is too short')`
      const lines = [readLength]
      if (field.min > 0) {
        lines.push(
          `if (${lengthVar} < ${String(field.min)}) throw new Failure('Bytes are too short')`,
        )
      }

      if (field.max !== null) {
        lines.push(
          `if (${lengthVar} > ${String(field.max)}) throw new Failure('Bytes are too long')`,
        )
      }

      lines.push(
        `const ${value} = Shape.copySlice(bytes, at, ${lengthVar})`,
        `at += ${lengthVar}`,
      )
      return appendRule(lines.join('\n'))
    }

    if (field instanceof UuidField) {
      const lines: string[] = []
      if (!checked) {
        lines.push(
          "if (at + 16 > end) throw new Failure('Packet is too short')",
        )
      }

      lines.push(`const ${value} = Uuid.readBytes(bytes, at)`, 'at += 16')
      return appendRule(lines.join('\n'))
    }

    if (FlagsField.is(field)) {
      const maskVar = `fm_${tag}`
      const lines = [
        DirectBits.emitReadPrefix(field.width, maskVar, little, checked),
      ]
      if (field.names.length < field.width * 8) {
        lines.push(
          `if (((${maskVar} >>> 0) & ~${String(field.validMask)}) !== 0) throw new Failure('Flags are invalid')`,
        )
      }

      const props = field.names.map((name: string, index: number): string => {
        const bit = String((1 << index) >>> 0)
        return `${Compiled.key(name)}: (${maskVar} & ${bit}) !== 0`
      })
      lines.push(`const ${value} = { ${props.join(', ')} }`)
      return appendRule(lines.join('\n'))
    }

    if (field instanceof DateField) {
      const hiExpr = little
        ? '(bytes[at + 4] | (bytes[at + 5] << 8) | (bytes[at + 6] << 16) | (bytes[at + 7] << 24)) | 0'
        : '((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) | 0'
      const loExpr = little
        ? '(bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0'
        : '((bytes[at + 4] << 24) | (bytes[at + 5] << 16) | (bytes[at + 6] << 8) | bytes[at + 7]) >>> 0'
      const msVar = `dm_${tag}`
      const lines: string[] = []
      if (!checked) {
        lines.push("if (at + 8 > end) throw new Failure('Packet is too short')")
      }

      lines.push(
        `const ${msVar} = (${hiExpr}) * 4294967296 + (${loExpr})`,
        'at += 8',
        `if (${msVar} < ${String(field.minMs)} || ${msVar} > ${String(field.maxMs)}) throw new Failure('Date is out of range')`,
        `const ${value} = new Date(${msVar})`,
      )
      return appendRule(lines.join('\n'))
    }

    if (field instanceof TextField) {
      const lengthVar = `sl_${tag}`
      const lines = [
        DirectBits.emitReadPrefix(field.prefix, lengthVar, little),
        `if (at + ${lengthVar} > end) throw new Failure('Packet is too short')`,
      ]
      if (field.min > 0) {
        lines.push(
          `if (${lengthVar} < ${String(field.min)}) throw new Failure('Text is too short')`,
        )
      }

      if (field.max !== null) {
        lines.push(
          `if (${lengthVar} > ${String(3 * field.max)}) throw new Failure('Text is too long')`,
        )
      }

      lines.push(
        Runtime.isBun
          ? `const ${value} = ${lengthVar} === 0 ? '' : Shape.runtimeBytes.utf8Slice(bytes, at, at + ${lengthVar})`
          : `const ${value} = ${lengthVar} === 0 ? '' : Shape.readUtf8(bytes, at, ${lengthVar})`,
        `at += ${lengthVar}`,
      )
      const checks: string[] = []
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      if (checks.length > 0) {
        bindField()
        lines.push(
          `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Text is invalid')`,
        )
      }

      if (field.hasContentCheck) {
        bindField()
        lines.push(
          `const tc_${tag} = ${owner}.checkContent(${value})`,
          `if (tc_${tag} !== null) throw new Failure(tc_${tag})`,
        )
      }

      return appendRule(lines.join('\n'))
    }

    throw new Error('Field has no leaf form')
  }
}
