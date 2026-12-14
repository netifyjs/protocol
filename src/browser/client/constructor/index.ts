import type { BrowserSocket } from '../socket/index.ts'

/**
 * Constructor creating a browser-compatible WebSocket
 */
export type BrowserSocketConstructor = new (
  url: string,
  protocols?: string | string[],
) => BrowserSocket
