/**
 * Named boolean flag map held by a FlagsField
 */
export type FlagMap<T extends string> = Readonly<Record<T, boolean>>
