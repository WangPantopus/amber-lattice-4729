'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Download } from 'lucide-react';
import { guestCheckout } from '@pantopus/api';
import { authPageHref } from '@/lib/auth-utils';
import { CLAIM_RECEIPT_PATH, keepClaim } from '@/lib/claimReceipt';
import { saveBlob } from '@/lib/saveBlob';
import { apiError } from './money';

/**
 * After a guest has paid: the receipt as a PDF, and saving it to an account. The claim token waits in this browser while
 * they sign in or sign up, and /claim-receipt finishes it.
 */
export default function GuestReceiptActions({ receiptToken, claimToken, email, saveText, pdf = true }: {
  receiptToken: string;
  /** Absent once the purchase is saved to an account. */
  claimToken?: string;
  email?: string;
  /** What saving is for, when it is more than keeping the receipt (a package's sessions). */
  saveText?: string;
  /** False for a storefront order: its page is the receipt, and it has no PDF. */
  pdf?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const download = async () => {
    setBusy(true);
    setProblem('');
    try {
      const receipt = await guestCheckout.openReceipt(receiptToken);
      saveBlob(await guestCheckout.receiptPdf(receipt.kind, receipt.id, receiptToken), 'pantopus-receipt.pdf');
    } catch (error) {
      setProblem(apiError(error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-4 space-y-4">
      {pdf && <div className="rounded-2xl border border-app-border bg-app-surface p-5">
        {email && <p className="mb-3 text-sm text-app-text-secondary">Your receipt is also on its way to <span className="break-words font-medium text-app-text">{email}</span>.</p>}
        <button type="button" disabled={busy} onClick={() => void download()} data-testid="receipt-pdf"
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-app-border font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">
          <Download className="h-4 w-4" aria-hidden /> {busy ? 'Getting your receipt…' : 'Download receipt (PDF)'}
        </button>
        {problem && <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
      </div>}
      {claimToken && (
        <div className="space-y-3 rounded-2xl border border-app-border bg-app-surface p-5" data-testid="save-to-pantopus">
          <div>
            <h2 className="text-base font-semibold text-app-text">Save to Pantopus</h2>
            <p className="mt-1 text-sm text-app-text-secondary">{saveText || 'Keep this receipt with your others, and review the business as a paying customer.'}</p>
          </div>
          <Link href={authPageHref('/register', CLAIM_RECEIPT_PATH)} onClick={() => keepClaim(claimToken, true)}
            className="flex h-12 w-full items-center justify-center rounded-xl bg-emerald-600 font-semibold text-white hover:bg-emerald-700">Create an account</Link>
          <Link href={authPageHref('/login', CLAIM_RECEIPT_PATH)} onClick={() => keepClaim(claimToken, true)}
            className="flex h-12 w-full items-center justify-center rounded-xl border border-app-border font-semibold text-app-text hover:bg-app-hover">Sign in</Link>
        </div>
      )}
    </div>
  );
}
