import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { ROLE_LABELS } from '@/components/business/seats/SeatCard';
import { businessAccessQuery } from '@/components/business/useBusinessData';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { toast } from '@/components/ui/toast-store';

const WORD = 'TRANSFER';

/**
 * Hands the business to someone on its team (owners only; POST …/transfer-ownership). The person who does it becomes an
 * admin and can't undo it, so it asks for a typed word, as closing the business does. The team is listed by seat.
 */
export default function TransferOwnership({ businessId, onDone }: { businessId: string; onDone: () => Promise<void> }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [seatId, setSeatId] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const seats = useQuery({
    queryKey: ['business-seats', businessId],
    queryFn: async () => (await api.businessSeats.getBusinessSeats(businessId)).seats || [],
    enabled: open,
    staleTime: 0,
    retry: false,
  });
  const people = (seats.data || []).filter((seat) => seat.invite_status === 'accepted' && !seat.is_you && seat.role_base !== 'owner');
  const chosen = people.find((seat) => seat.id === seatId);
  const close = () => { setOpen(false); setSeatId(''); setTyped(''); setError(''); };

  const transfer = async () => {
    if (!chosen || typed !== WORD || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.businessIam.transferOwnership(businessId, { to_seat_id: chosen.id });
      toast.success(`${chosen.display_name || 'Your teammate'} owns the business now. You are an admin.`);
      // What this person may do has changed everywhere it is shown.
      void queryClient.invalidateQueries({ queryKey: businessAccessQuery(businessId).queryKey });
      await onDone();
    } catch (e: unknown) {
      setError(e instanceof Error && e.message ? e.message : 'Couldn’t transfer the business. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-surface rounded-xl border border-app p-5" data-testid="transfer-ownership">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-app">Transfer ownership</div>
          <div className="text-sm text-app-secondary mt-1">Make someone on your team the owner. You stay on as an admin.</div>
        </div>
        {!open && (
          <button onClick={() => setOpen(true)} className="shrink-0 px-3 py-1.5 rounded-lg border border-app-strong text-sm font-semibold text-app-strong hover:bg-surface-raised">
            Transfer
          </button>
        )}
      </div>
      {open && (
        <div className="mt-3 rounded-lg border border-app bg-surface-raised p-3 space-y-3">
          {seats.isPending ? <p className="text-sm text-app-secondary" role="status">Loading your team…</p>
            : seats.isError ? (
              <p role="alert" className="text-sm text-app-secondary">
                We couldn&apos;t load your team. <button type="button" onClick={() => void seats.refetch()} className="font-medium text-violet-600 hover:underline">Try again</button>
              </p>
            ) : people.length === 0 ? (
              <p className="text-sm text-app-secondary">
                The new owner must be on your team first. <Link href={businessTabHref(businessId, 'team')} className="font-medium text-violet-600 hover:underline">Invite them</Link>
              </p>
            ) : (
              <>
                <div>
                  <label htmlFor="transfer-to" className="block text-sm font-medium text-app-strong mb-1">New owner</label>
                  <select id="transfer-to" value={seatId} disabled={busy} onChange={(e) => { setError(''); setSeatId(e.target.value); }}
                    className="w-full rounded-lg border border-app-strong bg-surface px-3 py-2 text-sm">
                    <option value="">Choose someone</option>
                    {people.map((seat) => <option key={seat.id} value={seat.id}>{seat.display_name || 'Unnamed seat'} ({ROLE_LABELS[seat.role_base] ?? seat.role_base})</option>)}
                  </select>
                </div>
                <p className="text-sm text-app">
                  The new owner controls the business, its team and its money, and can remove you. You can&apos;t undo this yourself.
                </p>
                <div>
                  <label htmlFor="transfer-confirm" className="block text-xs text-app-secondary mb-1">Type {WORD} to confirm</label>
                  <input id="transfer-confirm" value={typed} disabled={busy} onChange={(e) => setTyped(e.target.value.toUpperCase())} placeholder={WORD} autoComplete="off"
                    className="w-full rounded-lg border border-app-strong bg-surface px-3 py-2 text-sm font-mono" />
                </div>
              </>
            )}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="flex gap-2">
            {people.length > 0 && (
              <button onClick={() => void transfer()} disabled={!chosen || typed !== WORD || busy}
                className="px-3 py-1.5 bg-red-600 text-white text-sm font-semibold rounded-lg hover:bg-red-700 disabled:opacity-50">
                {busy ? 'Transferring…' : 'Transfer ownership'}
              </button>
            )}
            <button onClick={close} disabled={busy} className="px-3 py-1.5 border border-app text-app-secondary text-sm rounded-lg hover:bg-surface disabled:opacity-50">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
