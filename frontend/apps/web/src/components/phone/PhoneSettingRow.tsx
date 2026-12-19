'use client';

import { useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import Drawer from '@/components/storefront/Drawer';
import { toast } from '@/components/ui/toast-store';
import { prettyPhone } from '@/lib/phoneNumber';
import PhoneSteps from './PhoneSteps';
import { usePhoneProof } from './usePhoneProof';

/** "Phone" in Account Settings: the number on the account, whether it is verified, and verifying it where the server can. */
export default function PhoneSettingRow() {
  const proof = usePhoneProof();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!proof.available && !proof.verified) return null;
  return (
    <div className="flex items-center justify-between gap-4 py-3 border-b border-app" data-testid="settings-phone">
      <div className="min-w-0">
        <p className="font-medium text-app">Phone</p>
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-app-secondary">
          <span>{prettyPhone(proof.phone) || 'No number yet'}</span>
          {proof.verified
            ? <span className="inline-flex items-center gap-1 font-medium text-green-700"><BadgeCheck className="h-4 w-4" aria-hidden /> Verified</span>
            : proof.phone && <span>· Not verified</span>}
        </p>
        {!proof.verified && <p className="mt-0.5 text-xs text-app-secondary">Verify it to pay at pickup when you order from a business.</p>}
      </div>
      {proof.available && <button type="button" onClick={() => setOpen(true)} className="shrink-0 text-primary-600 hover:text-primary-700 font-medium">{proof.verified ? 'Change' : 'Verify'}</button>}
      {open && (
        <Drawer title={proof.verified ? 'Change your phone' : 'Verify your phone'} onClose={() => setOpen(false)} locked={busy}>
          <PhoneSteps phone={proof.verified ? '' : proof.phone} onBusy={setBusy}
            why={proof.verified ? 'Enter the new number. The one you have stays until the new one is verified.' : 'A verified phone lets you pay at pickup when you order from a business, with no verified home.'}
            onVerified={() => { setOpen(false); toast.success('Your phone is verified.'); }} />
        </Drawer>
      )}
    </div>
  );
}
