import type { SchemaType } from '../../../schema/index.ts'
import type { TreeNode } from '../node/index.ts'
import type { TreeStyle } from '../style/index.ts'

/**
 * Looks up or builds the compiled shape for a nested packet
 */
export type TreeResolver = (
  type: SchemaType<unknown>,
  style: TreeStyle,
) => TreeNode
