/**
 * Upper bound on bytes a packet's JSON frame takes, or -1
 */
export type ByteBound = (packet: object) => number
