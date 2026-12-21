import type { FamilyMembers } from '../members/index.ts'

/**
 * Something to run for every family of field
 */
export type FamilyTable<Rest extends readonly unknown[], Result> = {
  readonly [Family in keyof FamilyMembers]: (
    field: FamilyMembers[Family],
    ...rest: Rest
  ) => Result
}
