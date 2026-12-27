import { apiError } from '@/components/money/money';

export interface PhoneProblem {
  code: string;
  text: string;
  /** Where it is said: under the number, or with the code's boxes marked. */
  at: 'phone' | 'code' | 'both';
  /** A landline takes no text: offer the call. */
  call?: boolean;
  /** Seconds before another code could pass, or be sent at all. */
  wait?: number;
}

const AT: Record<string, PhoneProblem['at']> = { SMS_UNSUPPORTED: 'phone', CODE_WRONG: 'code' };

/** Why a number couldn't be proved, in the server's words, and what that asks of the form. */
export function phoneProblem(error: unknown): PhoneProblem {
  const { code = '', message } = apiError(error);
  const data = (error as { data?: { field?: string; details?: { retry_after_seconds?: number } } } | null)?.data;
  const field = data?.field === 'phone' || data?.field === 'code' ? data.field : undefined;
  return {
    code, text: message, at: AT[code] ?? field ?? 'both',
    call: code === 'SMS_UNSUPPORTED',
    wait: code === 'CODE_STOPPED' || code === 'RATE_LIMITED' ? data?.details?.retry_after_seconds : undefined,
  };
}
