// ============================================================
// THE PERSON'S OWN PHONE, PROVED WITH A CODE (Phase C1): a verified number lets someone without a verified home pay at
// pickup. backend/routes/userPhone.js.
//
//  - The number goes in a request's body, never in an address, a query or a log.
//  - Signed in only. One account holds a number at a time: proving it here takes it off the account that had it.
// ============================================================

import { post } from '../client';

/** A text, or a call that reads the code out (the only way for a landline). */
export type PhoneCodeChannel = 'sms' | 'call';

export interface PhoneCodeSent {
  sent: true;
  /** "+1 (***) ***-0123" */
  masked_phone: string;
  expires_in_seconds: number;
}

export interface PhoneVerified {
  verified: true;
  phone_verified_at: string;
  masked_phone: string;
}

/**
 * Any common way of typing a US number; sent again for another code. 400 VALIDATION | SMS_UNSUPPORTED (a landline:
 * `channel: 'call'`), 429 RATE_LIMITED (`details.retry_after_seconds`), 503 PHONE_VERIFY_UNAVAILABLE.
 */
export const startPhoneVerification = (phone: string, channel: PhoneCodeChannel = 'sms') =>
  post<PhoneCodeSent>('/api/users/me/phone/start', { phone, channel });

/**
 * With the same `phone`. 400 CODE_WRONG | CODE_EXPIRED | CODE_STOPPED (five wrong ones: no new code passes before
 * `details.retry_after_seconds`) | VALIDATION, 429 PHONE_IN_USE (it moved between accounts too often lately) | RATE_LIMITED.
 */
export const verifyPhone = (phone: string, code: string) =>
  post<PhoneVerified>('/api/users/me/phone/verify', { phone, code });
