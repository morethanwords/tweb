import type {AuthSentCodeType} from '@layer';

import type {SentCode} from '@/pages/sentCode';

export const SENT_CODE_PHONE = '+99966 123456';

/** An `auth.sentCode` of `type` for the fixture number, with what a test sets on top */
export function makeSentCode(type: AuthSentCodeType, rest?: Partial<SentCode>): SentCode {
  return {
    _: 'auth.sentCode',
    type,
    phone_code_hash: 'hash',
    phone_number: SENT_CODE_PHONE,
    ...rest
  };
}
