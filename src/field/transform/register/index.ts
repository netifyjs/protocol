import { FieldType } from '../../base/type/index.ts'
import { TransformField, type TransformOptions } from '../field/index.ts'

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
