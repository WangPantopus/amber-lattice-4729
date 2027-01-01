import { redirect } from 'next/navigation';

/** The name people type or are told: the free check, which needs no account. (Signed in, it is /app/tax-appeal.) */
export default function TaxAppealAddress() {
  redirect('/tax-check');
}
