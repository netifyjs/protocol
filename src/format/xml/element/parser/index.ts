import type { RuntimeXmlValue } from '@netifyjs/netify'

/**
 * Turns a parsed root element straight into a packet
 */
export type XmlParser = (root: RuntimeXmlValue) => object
