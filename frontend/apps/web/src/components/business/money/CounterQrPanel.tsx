'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2 } from 'lucide-react';
import { businessMoney } from '@pantopus/api';
import QRCode from '@/components/ui/QRCode';
import { toast } from '@/components/ui/toast-store';
import { apiError } from '@/components/money/money';
import { copyWithWord } from './copyWithWord';
import PayoutsFirst from './PayoutsFirst';
import SidePanel from './SidePanel';

/** The standing counter QR ("Pay <business>"): a card to print, its link, and whether it asks for a tip. */
export default function CounterQrPanel({ businessId, businessName, open, canManage, onClose, onPayLink, payoutsReady, onSetUpPayouts }: {
  businessId: string;
  businessName: string;
  open: boolean;
  canManage: boolean;
  onClose: () => void;
  /** Opens the payment link form instead, for whoever may make one. */
  onPayLink?: () => void;
  /** The business can be paid (its money switches say so). */
  payoutsReady: boolean;
  /** Opens the business's payouts, for its owner. */
  onSetUpPayouts?: () => void;
}) {
  const queryClient = useQueryClient();
  const qr = useQuery({ queryKey: ['business-counter-qr', businessId], queryFn: () => businessMoney.getCounterQr(businessId), enabled: open, retry: false });
  const setTips = async (on: boolean) => {
    try {
      await businessMoney.setCounterQrTips(businessId, on);
      await queryClient.invalidateQueries({ queryKey: ['business-counter-qr', businessId] });
    } catch (e) { toast.error(apiError(e).message); }
  };
  const verified = qr.data?.verified === true;
  const print = () => {
    const svg = document.getElementById('counter-qr-card')?.innerHTML || '';
    const w = window.open('', '_blank', 'width=480,height=640');
    if (!w) return;
    // The business's name is never written as markup: the page is written without it, and the name is set as text.
    w.document.write(`<!doctype html><title>Pay</title><body style="font-family:system-ui;text-align:center;padding:40px">
      <h1 id="pay-name" style="font-size:28px;margin:0 0 8px">Pay</h1><p style="color:#555;margin:0 0 24px">Scan with your phone camera to pay or leave a verified review</p>${svg}
      <p style="color:#555;margin-top:24px">Apple Pay · Google Pay · Card · ${verified ? 'Verified on Pantopus' : 'via Pantopus'}</p></body>`);
    w.document.close();
    w.document.title = `Pay ${businessName}`;
    const heading = w.document.getElementById('pay-name');
    if (heading) heading.textContent = `Pay ${businessName}`;
    w.focus();
    w.print();
  };
  const publicPageUrl = qr.data?.url ? qr.data.url.replace(/\/pay\/b\//, '/b/') : null;
  const copyTrustBadge = () => {
    if (!publicPageUrl || !verified) return;
    const safeName = businessName.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const html = `<a href="${publicPageUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:8px;padding:8px 14px;border-radius:999px;border:1px solid #d1d5db;background:#ffffff;color:#111827;font-family:system-ui,sans-serif;font-size:13px;font-weight:600;text-decoration:none">&#10003; ${safeName} · Verified on Pantopus</a>`;
    void copyWithWord(html, 'Website badge HTML copied');
  };
  return (
    <SidePanel open={open} title="Counter QR" onClose={onClose}>
      {qr.isLoading && <p className="text-sm text-app-text-secondary">Loading…</p>}
      {qr.error && <p role="alert" className="text-sm text-red-600">{apiError(qr.error).message}</p>}
      {qr.data && (
        <div className="space-y-4 text-center">
          <p className="text-lg font-semibold text-app-text">Pay {businessName}</p>
          <div id="counter-qr-card" className="flex justify-center"><QRCode value={qr.data.url} size={220} label={`Pay ${businessName} QR code`} /></div>
          <p className="break-all text-xs text-app-text-secondary">{qr.data.url}</p>
          {!qr.data.ready && (payoutsReady
            ? qr.data.not_ready_text && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{qr.data.not_ready_text}</p>
            : <div className="rounded-lg border border-app-border p-4" data-testid="counter-payouts-first"><PayoutsFirst before="customers can pay with this code" onSetUpPayouts={onSetUpPayouts} /></div>)}
          <div className="flex gap-2">
            <button type="button" onClick={print} className="h-10 flex-1 rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700">Print card</button>
            <button type="button" onClick={() => void copyWithWord(qr.data!.url, 'Link copied')}
              className="h-10 flex-1 rounded-lg border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover">Copy link</button>
          </div>
          {onPayLink && (
            <button type="button" onClick={onPayLink} data-testid="counter-pay-link"
              className="flex w-full items-center gap-3 rounded-lg border border-app-border px-4 py-3 text-left text-sm hover:bg-app-hover">
              <Link2 className="h-5 w-5 shrink-0 text-violet-600" aria-hidden />
              <span className="min-w-0 flex-1"><span className="block font-medium text-app-text">Send a pay link instead</span><span className="text-xs text-app-text-secondary">A set amount, emailed or copied, for someone who isn&apos;t here</span></span>
            </button>
          )}
          {qr.data.tips_available && (
            <label className="flex items-center justify-between rounded-lg border border-app-border px-4 py-3 text-left text-sm">
              <span><span className="block font-medium text-app-text">Ask for a tip</span><span className="text-xs text-app-text-secondary">18%, 20%, 25% or custom; Pantopus takes none of it</span></span>
              <input type="checkbox" checked={qr.data.tips_on} disabled={!canManage} onChange={(e) => void setTips(e.target.checked)} className="h-5 w-5" />
            </label>
          )}
          <p className="text-xs text-app-text-secondary">Each customer pays the amount they type, shows you a green paid screen, and can leave a 1-tap verified customer review.</p>
          {publicPageUrl && (
            <div className="space-y-2 rounded-xl border border-app-border bg-app-surface-raised p-3.5 text-left">
              <p className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Share &amp; verify kit</p>
              <p className="text-xs text-app-text-secondary">{verified ? 'Put your Pantopus link in your Instagram bio or add the verified badge to your website.' : 'Put your Pantopus link in your Instagram bio. The website badge is here once Pantopus has verified your business.'}</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => void copyWithWord(publicPageUrl, 'Public page link copied')}
                  className="h-9 flex-1 rounded-lg border border-app-border bg-app-surface text-xs font-semibold text-app-text hover:bg-app-hover">Copy /b/ page link</button>
                {verified && <button type="button" onClick={copyTrustBadge}
                  className="h-9 flex-1 rounded-lg border border-app-border bg-app-surface text-xs font-semibold text-app-text hover:bg-app-hover">Copy website badge</button>}
              </div>
            </div>
          )}
        </div>
      )}
    </SidePanel>
  );
}
