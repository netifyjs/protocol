import { FieldType } from '../../base/type/index.ts'
import { TransformField } from '../field/index.ts'
import type { TransformOptions } from '../options/index.ts'

FieldType.registerWrappers({
  /**
   * Wraps a field in TransformField
   * @param inner underlying wire field
   * @param options decode and encode callbacks
   */
  transform: <W, T>(
    inner: FieldType<W>,
    options: TransformOptions<W, T>,
  ): TransformField<W, T> => new TransformField<W, T>(inner, options),
})
