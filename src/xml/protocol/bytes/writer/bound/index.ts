/**
 * Upper bound on bytes a packet's XML frame takes, or -1
 */
export type XmlByteBound = (packet: object) => number
