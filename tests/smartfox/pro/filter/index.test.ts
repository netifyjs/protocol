import { describe, expect, test } from 'bun:test'

import { WordFilter } from '../../../../src/smartfox/pro/index.ts'

describe('WordFilter', (): void => {
  test('finds listed words through punctuation and leaves other lines alone', (): void => {
    const masking = new WordFilter({ words: ['darn', 'heck'] })
    const removing = new WordFilter({ words: ['darn'], mode: 'remove' })
    const literal = new WordFilter({ words: ['darn'], strip: '' })

    expect<unknown[]>([
      masking.clean('Well, hello there!'),
      masking.clean('Oh D.a-r_n it, what the h*e*c*k!'),
      masking.clean('darn and d,arn'),
      masking.has('d.a.r.n'),
      masking.has('hello, world'),
      removing.clean('so d!arn loud'),
      literal.clean('d.a.r.n'),
    ]).toEqual([
      'Well, hello there!',
      'Oh ******* it, what the *******!',
      '**** and *****',
      true,
      false,
      null,
      'd.a.r.n',
    ])
  })
})
