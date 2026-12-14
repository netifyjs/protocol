/**
 * Action taken for a framed inbound packet that fails decoding
 */
export type InvalidAction = 'close' | 'drop' | 'emit'
