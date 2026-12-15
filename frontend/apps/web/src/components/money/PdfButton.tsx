'use client';

import { useState, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import { customerTransactions } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { saveBlob } from '@/lib/saveBlob';
import { apiError } from './money';

/** Downloads one of the server's papers (a receipt, an invoice, a quote) with this person's sign-in. */
export default function PdfButton({ path, name = 'pantopus-receipt.pdf', className = '', children }: {
  /** A `receipt_url`, a receipt's `url` or a `pdf_url`. */
  path: string;
  name?: string;
  className?: string;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" disabled={busy} data-testid="receipt-pdf"
      className={`inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 hover:underline disabled:opacity-60 ${className}`}
      onClick={async () => {
        setBusy(true);
        try {
          saveBlob(await customerTransactions.openPdf(path), name);
        } catch (error) {
          toast.error(apiError(error).message);
        } finally {
          setBusy(false);
        }
      }}>
      <Download className="h-4 w-4 flex-shrink-0" aria-hidden /> {busy ? 'Getting it…' : children}
    </button>
  );
}
