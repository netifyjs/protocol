/**
 * Who gets a raised event
 */
export const ReceiverGroup = {
  /**
   * Everyone but the sender
   */
  OTHERS: 0,

  /**
   * Everyone, sender included
   */
  ALL: 1,

  /**
   * The master client alone
   */
  MASTER_CLIENT: 2,
} as const

/**
 * One of the receiver groups
 */
export type ReceiverGroupId = (typeof ReceiverGroup)[keyof typeof ReceiverGroup]
