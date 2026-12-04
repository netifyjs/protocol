import type { LoginAttempt } from '../attempt/index.ts'
import type { LoginVerdict } from '../verdict/index.ts'

/**
 * Decides who gets in
 */
export type Authenticator = (
  attempt: LoginAttempt,
) => LoginVerdict | Promise<LoginVerdict>
