import { useEffect, useState, useCallback } from 'react';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { Users, ShieldCheck } from 'lucide-react';
import type { SeatListItem } from '@pantopus/types';
import { SeatCard, InviteSeatModal, EditSeatModal } from '../seats';

interface TeamTabProps {
  team: Record<string, any>[];
  businessId: string;
  access: { hasAccess: boolean; isOwner: boolean; role_base: string | null };
  onUpdate: () => void;
}

export default function TeamTab({ businessId, access, onUpdate }: TeamTabProps) {
  const [seats, setSeats] = useState<SeatListItem[]>([]);
  const [loading, setLoading] = useState(true);
  // A failed read is not "No seats yet": a role without team access gets a 403.
  const [loadFailure, setLoadFailure] = useState<'forbidden' | 'failed' | null>(null);
  const [showInvite, setShowInvite] = useState(false);
  const [editingSeat, setEditingSeat] = useState<SeatListItem | null>(null);

  const canManage = access.isOwner || access.role_base === 'admin';

  const fetchSeats = useCallback(async () => {
    try {
      const res = await api.businessSeats.getBusinessSeats(businessId);
      setSeats(res.seats || []);
      setLoadFailure(null);
    } catch (e: unknown) {
      setLoadFailure((e as { statusCode?: number } | null)?.statusCode === 403 ? 'forbidden' : 'failed');
    } finally {
      setLoading(false);
    }
  }, [businessId]);

  useEffect(() => { fetchSeats(); }, [fetchSeats]);

  const handleRemove = async (seat: SeatListItem) => {
    const yes = await confirmStore.open({
      title: `Remove ${seat.display_name || 'this person'} from the team?`,
      description: 'They can’t open this business any more. You can invite them again later.',
      confirmLabel: 'Remove',
      variant: 'destructive',
    });
    if (!yes) return;
    try {
      await api.businessSeats.removeSeat(businessId, seat.id);
      toast.success('Removed from the team');
      fetchSeats();
      onUpdate();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'That couldn’t be removed. Please try again.';
      toast.error(msg);
    }
  };

  const handleInviteSuccess = () => {
    fetchSeats();
    onUpdate();
  };

  const handleEditSuccess = () => {
    fetchSeats();
    onUpdate();
  };

  // Separate active vs pending seats
  const activeSeats = seats.filter((s) => s.invite_status === 'accepted');
  const pendingSeats = seats.filter((s) => s.invite_status === 'pending');
  const otherSeats = seats.filter((s) => s.invite_status !== 'accepted' && s.invite_status !== 'pending');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-app">Team</h2>
          <p className="text-sm text-app-secondary mt-0.5">
            Invite someone to help run the business. You choose what each person can see and do.
          </p>
        </div>
        {canManage && (
          <button
            onClick={() => setShowInvite(true)}
            className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 transition"
          >
            Invite a teammate
          </button>
        )}
      </div>

      {/* Privacy banner */}
      <div className="flex items-start gap-3 rounded-xl border border-violet-200 bg-violet-50 px-5 py-4">
        <ShieldCheck className="w-5 h-5 text-violet-600 flex-shrink-0 mt-0.5" />
        <div>
          <p className="text-sm font-medium text-violet-800">Personal profiles stay private</p>
          <p className="text-xs text-violet-600 mt-0.5">
            Customers see a teammate’s name on the team, never their own profile, connections or activity.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl border border-app bg-surface p-8 text-center">
          <div className="text-app-secondary text-sm">Loading the team…</div>
        </div>
      ) : loadFailure ? (
        <div className="rounded-xl border border-app bg-surface p-10 text-center">
          <p className="text-sm font-medium text-app mb-1">
            {loadFailure === 'forbidden' ? "Your role can't see the team" : "Couldn't load the team"}
          </p>
          {loadFailure === 'forbidden' ? (
            <p className="text-xs text-app-secondary">The business owner can change your role.</p>
          ) : (
            <button
              onClick={() => {
                setLoading(true);
                void fetchSeats();
              }}
              className="text-sm text-violet-600 hover:underline"
            >
              Try again
            </button>
          )}
        </div>
      ) : seats.length === 0 ? (
        <div className="rounded-xl border border-app bg-surface p-10 text-center">
          <div className="w-12 h-12 rounded-xl bg-surface-muted flex items-center justify-center mx-auto mb-3">
            <Users className="w-6 h-6 text-app-secondary" />
          </div>
          <p className="text-sm font-medium text-app mb-1">Nobody else yet</p>
          <p className="text-xs text-app-secondary mb-4">
            {canManage ? 'Invite someone to take orders, answer customers or keep the page up to date.' : 'Nobody else is on this team yet.'}
          </p>
          {canManage && (
            <button
              onClick={() => setShowInvite(true)}
              className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 transition"
            >
              Invite a teammate
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Active seats */}
          {activeSeats.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-app-secondary mb-2">
                Active ({activeSeats.length})
              </h3>
              <div className="rounded-xl border border-app bg-surface divide-y divide-app">
                {activeSeats.map((seat) => (
                  <SeatCard
                    key={seat.id}
                    seat={seat}
                    canManage={canManage}
                    onEdit={setEditingSeat}
                    onRemove={handleRemove}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Pending invites */}
          {pendingSeats.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-app-secondary mb-2">
                Invited, not joined yet ({pendingSeats.length})
              </h3>
              <div className="rounded-xl border border-amber-200 bg-amber-50/50 divide-y divide-amber-200">
                {pendingSeats.map((seat) => (
                  <SeatCard
                    key={seat.id}
                    seat={seat}
                    canManage={canManage}
                    onEdit={setEditingSeat}
                    onRemove={handleRemove}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Declined / expired */}
          {otherSeats.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-app-secondary mb-2">
                Didn’t join ({otherSeats.length})
              </h3>
              <div className="rounded-xl border border-app bg-surface-muted divide-y divide-app">
                {otherSeats.map((seat) => (
                  <SeatCard
                    key={seat.id}
                    seat={seat}
                    canManage={canManage}
                    onEdit={setEditingSeat}
                    onRemove={handleRemove}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      <InviteSeatModal
        open={showInvite}
        onClose={() => setShowInvite(false)}
        businessId={businessId}
        onSuccess={handleInviteSuccess}
      />
      <EditSeatModal
        open={!!editingSeat}
        onClose={() => setEditingSeat(null)}
        businessId={businessId}
        seat={editingSeat}
        onSuccess={handleEditSuccess}
      />
    </div>
  );
}
