'use client';

import { Suspense, useCallback, useEffect, useState, type CSSProperties } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, UserPlus, User, ShieldCheck, Shield, ShieldAlert, ArrowLeftRight, Users } from 'lucide-react';
import * as api from '@pantopus/api';
import type { HomeOwner } from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { chosenUsername } from '@pantopus/utils';
import { useMe } from '@/lib/me';

// `color` is dark enough for small text on light surfaces (WCAG AA, 4.5:1);
// `dark` is a lighter shade of the same hue, for text on dark mode's dark surfaces.
const TIER_META: Record<string, { icon: typeof ShieldCheck; color: string; dark: string; label: string }> = {
  legal:    { icon: ShieldCheck, color: '#15803d', dark: '#4ade80', label: 'Ownership confirmed' },
  strong:   { icon: ShieldCheck, color: '#0369a1', dark: '#38bdf8', label: 'Ownership confirmed' },
  standard: { icon: Shield,      color: '#b45309', dark: '#fbbf24', label: 'Ownership confirmed' },
  weak:     { icon: ShieldAlert,  color: '#6b7280', dark: '#9ca3af', label: 'Weak' },
};
const tierAccent = (tier: { color: string; dark: string }) => ({ '--accent': tier.color, '--accent-dark': tier.dark } as CSSProperties);

const STATUS_BADGE: Record<string, { color: string; bg: string; label: string }> = {
  verified: { color: 'text-green-700', bg: 'bg-green-100', label: 'Verified' },
  pending:  { color: 'text-amber-700', bg: 'bg-amber-100', label: 'Pending' },
  disputed: { color: 'text-red-700',   bg: 'bg-red-100',   label: 'Disputed' },
  revoked:  { color: 'text-gray-500',  bg: 'bg-gray-100',  label: 'Revoked' },
};

function OwnersContent() {
  const router = useRouter();
  const { id: homeId } = useParams<{ id: string }>();

  const [owners, setOwners] = useState<HomeOwner[]>([]);
  // Somebody who may see the owners isn't one: inviting an owner and handing ownership on are the owners' own.
  const myId = useMe().data?.id;
  const isOwner = !!myId && owners.some((owner) => owner.owner_status === 'verified' && (owner.user?.id ?? owner.subject_id) === myId);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // A 403 is the viewer's permission, not a failed read: no retry can change it.
  const [loadDenied, setLoadDenied] = useState(false);

  useEffect(() => { if (!getAuthToken()) router.push('/login'); }, [router]);

  const fetchOwners = useCallback(async () => {
    if (!homeId) return;
    try {
      const res = await api.homeOwnership.getHomeOwners(homeId);
      setLoadError(null);
      setLoadDenied(false);
      setOwners(res.owners || []);
    } catch (err: unknown) {
      if ((err as { statusCode?: number } | null)?.statusCode === 403) { setLoadDenied(true); setLoadError('You don’t have permission to view this home’s owners.'); return; }
      setLoadDenied(false);
      setLoadError('Current owners could not be loaded. Retry to check current information.'); toast.error('Failed to load owners'); }
  }, [homeId]);

  useEffect(() => { setLoading(true); fetchOwners().finally(() => setLoading(false)); }, [fetchOwners]);

  if (loading) return <div className="flex items-center justify-center min-h-[50vh]"><div className="animate-spin h-8 w-8 border-2 border-emerald-600 border-t-transparent rounded-full" /></div>;

  return (
    <div className="max-w-3xl mx-auto px-4 py-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <button onClick={() => router.back()} aria-label="Back" className="p-1.5 hover:bg-app-hover rounded-lg transition">
            <ArrowLeft className="w-5 h-5 text-app-text" />
          </button>
          <h1 className="text-xl font-bold text-app-text">Owners</h1>
        </div>
        {!loadDenied && isOwner && (
        <button
          onClick={() => router.push(`/app/homes/${homeId}/owners/invite`)}
          className="flex items-center gap-1.5 px-3 py-2 bg-emerald-600 text-white text-sm font-semibold rounded-lg hover:bg-emerald-700 transition"
        >
          <UserPlus className="w-4 h-4" /> Invite
        </button>
        )}
      </div>

      {/* Owner list */}
      {loadError ? (
        <div className="text-center py-16">
          <p className="text-sm text-app-text-secondary">{loadError}</p>
          {!loadDenied && (<button type="button" onClick={() => { setLoading(true); fetchOwners().finally(() => setLoading(false)); }} className="mt-3 px-4 py-2 border border-app-border rounded-lg text-sm font-medium text-app-text-strong hover:bg-app-hover transition">Retry</button>)}
        </div>
      ) : owners.length === 0 ? (
        <div className="text-center py-16">
          <Users className="w-10 h-10 mx-auto text-app-text-muted mb-3" />
          <p className="text-sm text-app-text-secondary">No owners registered</p>
        </div>
      ) : (
        <div className="space-y-2">
          {owners.map((owner) => {
            const name = owner.user?.name || chosenUsername(owner.user?.username) || 'Owner';
            const tier = TIER_META[owner.verification_tier] || TIER_META.weak;
            const TierIcon = tier.icon;
            const status = STATUS_BADGE[owner.owner_status] || STATUS_BADGE.pending;

            return (
              <div key={owner.id} className="flex items-center gap-3 bg-app-surface border border-app-border rounded-xl p-4">
                <div className="w-11 h-11 rounded-full bg-emerald-100 flex items-center justify-center flex-shrink-0">
                  <User className="w-5 h-5 text-emerald-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold text-app-text truncate">{name}</p>
                    {owner.is_primary_owner && (
                      <span className="text-[10px] font-bold text-amber-600 bg-amber-100 px-1.5 py-0.5 rounded uppercase">
                        Primary
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="inline-flex items-center gap-1 text-xs">
                      <TierIcon className="w-3 h-3 text-[color:var(--accent)] dark:text-[color:var(--accent-dark)]" style={tierAccent(tier)} />
                      <span style={tierAccent(tier)} className="font-medium text-[color:var(--accent)] dark:text-[color:var(--accent-dark)]">{tier.label}</span>
                    </span>
                    <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded uppercase ${status.bg} ${status.color}`}>
                      {status.label}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Bottom action */}
      {!loadDenied && isOwner && (
      <div className="mt-6 pt-4 border-t border-app-border">
        <button
          onClick={() => router.push(`/app/homes/${homeId}/owners/transfer`)}
          className="w-full flex items-center justify-center gap-2 py-3 border border-amber-300 bg-amber-50 text-amber-700 rounded-xl font-semibold text-sm hover:bg-amber-100 transition"
        >
          <ArrowLeftRight className="w-4 h-4" /> Transfer Ownership
        </button>
      </div>
      )}
    </div>
  );
}

export default function OwnersPage() { return <Suspense><OwnersContent /></Suspense>; }
