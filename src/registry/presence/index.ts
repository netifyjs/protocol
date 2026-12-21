/**
 * Every session a shard hosts with its login clock, or null
 */
export type Presence = readonly (readonly [string, number])[] | null
