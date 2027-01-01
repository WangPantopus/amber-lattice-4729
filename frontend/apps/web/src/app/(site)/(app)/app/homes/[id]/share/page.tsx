'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Plus, Wifi, BedDouble, Wrench, CalendarDays, Share2, XCircle, Users } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import type { GuestPass } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { passStatus } from '@/components/home/share/ShareCenter';
import { failureMessage, shareFailure } from '@/components/home/share/shareFailure';
import IssuedShareLink from '@/components/home/share/IssuedShareLink';
import PassContents, { passNeedsWifi, useSavedPassParts } from '@/components/home/share/PassContents';

const TEMPLATES: { id: string; label: string; icon: typeof Wifi; duration: string; color: string }[] = [
  { id: 'wifi_only', label: 'Wi-Fi Only',       icon: Wifi,         duration: '2 hours',  color: '#0284c7' },
  { id: 'guest',     label: 'Guest',             icon: BedDouble,    duration: '48 hours', color: '#059669' },
  { id: 'vendor',    label: 'Vendor / Service',  icon: Wrench,       duration: '8 hours',  color: '#d97706' },
  { id: 'airbnb',    label: 'Airbnb / Custom',   icon: CalendarDays, duration: 'Custom',   color: '#7c3aed' },
];

function formatExpiry(d: string) {
  const diff = new Date(d).getTime() - Date.now();
  if (diff < 0) return 'Expired';
  // A started minute counts whole: a pass just made for two hours says two hours.
  const mins = Math.ceil(diff / 60000);
  const hrs = Math.floor(mins / 60);
  const parts: [number, string][] = hrs >= 24 ? [[Math.floor(hrs / 24), 'd'], [hrs % 24, 'h']] : [[hrs, 'h'], [mins % 60, 'm']];
  return `${parts.filter(([n]) => n > 0).map(([n, unit]) => `${n}${unit}`).join(' ') || '1m'} remaining`;
}

// The same names the apps show for each kind (never the raw `wifi_only`).
function kindLabel(kind: string) {
  return TEMPLATES.find((t) => t.id === kind)?.label ?? kind.replace(/_/g, ' ');
}

function ShareContent() {
  const router = useRouter();
  const { id: homeId } = useParams<{ id: string }>();

  const [passes, setPasses] = useState<GuestPass[]>([]);
  const savedParts = useSavedPassParts(homeId);
  const [loading, setLoading] = useState(true);
  // A failed read is shown as unavailable with a retry, never as an empty list.
  const [loadError, setLoadError] = useState<string | null>(null);
  // A 403 is the viewer's permission, not a failed read: no retry can change it.
  const [loadDenied, setLoadDenied] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<string | null>(null);
  const [guestName, setGuestName] = useState('');
  const [creating, setCreating] = useState(false);
  const createRequestId = useRef<string | null>(null);
  // The new pass's link, kept on screen until it is closed: it can't be read again.
  const [issued, setIssued] = useState<{ url: string; label: string } | null>(null);
  // A superseded list read must never replace a newer one.
  const generation = useRef(0);

  useEffect(() => { if (!getAuthToken()) router.push('/login'); }, [router]);

  const fetchPasses = useCallback(async () => {
    if (!homeId) return;
    const request = ++generation.current;
    try {
      // Revoked passes belong in Past Passes, which already labels them.
      const res = await api.homeIam.getGuestPasses(homeId, { include_revoked: true });
      if (request !== generation.current) return;
      if (!Array.isArray(res?.passes) || res.passes.some((row) =>
        !row || typeof row !== 'object' || Array.isArray(row))) {
        throw new Error('Invalid passes response');
      }
      setLoadError(null);
      setLoadDenied(false);
      setPasses(res.passes);
    } catch (err: unknown) {
      if (request !== generation.current) return;
      // Lockdown turns guest passes off for their managers too (the server says so); that is not a permission gap.
      if (shareFailure(err).code === 'HOME_LOCKDOWN_ACTIVE') { setLoadDenied(true); setLoadError(failureMessage(err, 'Guest passes are off while Lockdown is on.')); return; }
      if ((err as { statusCode?: number } | null)?.statusCode === 403) { setLoadDenied(true); setLoadError('You don’t have permission to create or view guest passes for this household.'); return; }
      setLoadDenied(false);
      setLoadError('Current guest passes could not be loaded. Retry to check current information.');
      toast.error(failureMessage(err, 'Failed to load guest passes'));
    }
  }, [homeId]);

  useEffect(() => {
    setLoading(true);
    fetchPasses().finally(() => setLoading(false));
    return () => { generation.current++; };
  }, [fetchPasses]);

  // The list endpoint decides each pass's status. A scheduled link is still live
  // for whoever holds it, so it stays current and revocable; expired, revoked and
  // reissue-required links never work again.
  const activePasses = passes.filter((p) => ['active', 'scheduled'].includes(passStatus(p)));
  const expiredPasses = passes.filter((p) => !['active', 'scheduled'].includes(passStatus(p)));

  const handleCreatePass = useCallback(async () => {
    if (!selectedTemplate || !guestName.trim()) return;
    setCreating(true);
    // A retry after an error reuses this create's request id, so the server updates its pass instead of
    // minting a second live link; a successful create starts the next one fresh.
    createRequestId.current ??= crypto.randomUUID();
    try {
      const res = await api.homeIam.createGuestPass(homeId!, {
        label: guestName.trim(),
        kind: selectedTemplate as GuestPass['kind'],
        request_id: createRequestId.current,
      });
      createRequestId.current = null;
      // The API returns the raw token once; the guest opens it through the public
      // /guest route, so that is the link to show (a bare token opens nothing).
      const passUrl = res?.token
        ? `${typeof window !== 'undefined' ? window.location.origin : ''}/guest/${encodeURIComponent(res.token)}`
        : '';
      if (passUrl) setIssued({ url: passUrl, label: guestName.trim() });
      setGuestName(''); setSelectedTemplate(null); setShowCreate(false);
      toast.success('Guest pass created');
      if (passUrl) {
        // Best effort: a browser may refuse the clipboard here, and the link stays on screen either way.
        try { await navigator.clipboard.writeText(passUrl); toast.success('Share link copied to clipboard'); }
        catch { /* shown on screen */ }
      }
      await fetchPasses();
    } catch (err: unknown) { toast.error(failureMessage(err, 'Failed to create pass')); }
    finally { setCreating(false); }
  }, [homeId, selectedTemplate, guestName, fetchPasses]);

  const revokePass = useCallback(async (passId: string) => {
    const yes = await confirmStore.open({ title: 'Revoke Access', description: 'This guest will immediately lose access.', confirmLabel: 'Revoke', variant: 'destructive' });
    if (!yes) return;
    try { await api.homeIam.revokeGuestPass(homeId!, passId); toast.success('Access revoked'); await fetchPasses(); }
    catch (err: unknown) { toast.error(failureMessage(err, 'Failed to revoke pass')); }
  }, [homeId, fetchPasses]);

  if (loading) return <div className="flex items-center justify-center min-h-[50vh]"><div className="animate-spin h-8 w-8 border-2 border-emerald-600 border-t-transparent rounded-full" /></div>;

  return (
    <div className="max-w-3xl mx-auto px-4 py-6">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <button onClick={() => router.back()} aria-label="Back" className="p-1.5 hover:bg-app-hover rounded-lg transition"><ArrowLeft className="w-5 h-5 text-app-text" /></button>
          <h1 className="text-xl font-bold text-app-text">Share Access</h1>
        </div>
        {!loadDenied && (
        <button onClick={() => setShowCreate(!showCreate)} className="flex items-center gap-1.5 px-3 py-2 bg-emerald-600 text-white text-sm font-semibold rounded-lg hover:bg-emerald-700 transition">
          <Plus className="w-4 h-4" /> New Pass
        </button>
        )}
      </div>

      {/* Quick share templates */}
      {showCreate && (
        <div className="bg-app-surface border border-app-border rounded-xl p-4 mb-4 space-y-4">
          <p className="text-sm font-bold text-app-text">Quick Share</p>
          <div className="grid grid-cols-2 gap-2">
            {TEMPLATES.map((t) => {
              const TplIcon = t.icon;
              const isSelected = selectedTemplate === t.id;
              return (
                <button key={t.id} type="button" onClick={() => setSelectedTemplate(isSelected ? null : t.id)}
                  className={`flex flex-col items-center gap-1.5 p-3 rounded-xl border-2 transition ${isSelected ? 'border-current' : 'border-app-border'}`}
                  style={isSelected ? { borderColor: t.color, backgroundColor: t.color + '08' } : undefined}>
                  <div className="w-10 h-10 rounded-lg flex items-center justify-center" style={{ backgroundColor: t.color + '15' }}>
                    <TplIcon className="w-5 h-5" style={{ color: t.color }} />
                  </div>
                  <span className="text-xs font-semibold text-app-text">{t.label}</span>
                  <span className="text-[10px] text-app-text-muted">{t.duration}</span>
                </button>
              );
            })}
          </div>

          {selectedTemplate && (
            <div className="space-y-3 pt-2">
              <PassContents kind={selectedTemplate} saved={savedParts} />
              <input type="text" value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="Guest name"
                className="w-full px-3 py-2 border border-app-border rounded-lg text-sm text-app-text bg-app-surface placeholder:text-app-text-muted focus:outline-none focus:ring-2 focus:ring-emerald-400" />
              <button onClick={handleCreatePass} disabled={creating || !guestName.trim() || passNeedsWifi(selectedTemplate, savedParts)}
                className="w-full flex items-center justify-center gap-2 py-2.5 bg-emerald-600 text-white rounded-lg font-semibold text-sm hover:bg-emerald-700 disabled:opacity-50 transition">
                {creating ? 'Creating...' : <><Share2 className="w-4 h-4" /> Create & Share</>}
              </button>
            </div>
          )}
        </div>
      )}

      {issued && (
        <div className="mb-4">
          <IssuedShareLink
            url={issued.url}
            title={`Link for ${issued.label}`}
            note="Send it now. It’s shown only this once: to send it later, revoke this pass and create a new one."
            onDone={() => setIssued(null)}
          />
        </div>
      )}

      {loadError ? (
        <div className="text-center py-16">
          <p className="text-sm text-app-text-secondary">{loadError}</p>
          {!loadDenied && (<button type="button" onClick={() => { setLoading(true); fetchPasses().finally(() => setLoading(false)); }} className="mt-3 px-4 py-2 border border-app-border rounded-lg text-sm font-medium text-app-text-strong hover:bg-app-hover transition">Retry</button>)}
        </div>
      ) : (<>
      {/* Active passes */}
      {activePasses.length > 0 && (
        <div className="mb-6">
          <h2 className="text-sm font-bold text-app-text-strong mb-3">Active Passes ({activePasses.length})</h2>
          <div className="space-y-2">
            {activePasses.map((pass) => (
              <div key={pass.id} className="flex items-center gap-3 bg-app-surface border border-app-border rounded-xl p-4">
                <div className="w-1 h-8 rounded-full bg-green-500 flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-app-text">{pass.label || 'Guest Pass'}</p>
                  <div className="flex gap-2 mt-0.5">
                    <span className="text-xs text-app-text-secondary">{kindLabel(pass.kind)}</span>
                    <span className="text-xs text-amber-500 font-medium">
                      {passStatus(pass) === 'scheduled' && pass.start_at
                        ? `Starts ${new Date(pass.start_at).toLocaleString()}`
                        : pass.end_at ? formatExpiry(pass.end_at) : 'No expiry'}
                    </span>
                  </div>
                </div>
                <button onClick={() => revokePass(pass.id)} title="Revoke" aria-label={`Revoke ${pass.label || 'guest pass'}`} className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg transition">
                  <XCircle className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Past passes */}
      {expiredPasses.length > 0 && (
        <div className="mb-6">
          <h2 className="text-sm font-bold text-app-text-strong mb-3">Past Passes ({expiredPasses.length})</h2>
          <div className="space-y-2">
            {expiredPasses.slice(0, 10).map((pass) => (
              <div key={pass.id} className="flex items-center gap-3 bg-app-surface border border-app-border rounded-xl p-4 opacity-60">
                <div className="w-1 h-8 rounded-full bg-gray-400 flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-app-text">{pass.label || 'Guest Pass'}</p>
                  <div className="flex gap-2 mt-0.5">
                    <span className="text-xs text-app-text-secondary">{kindLabel(pass.kind)}</span>
                    <span className="text-xs text-app-text-muted">
                      {passStatus(pass) === 'revoked' ? 'Revoked' : passStatus(pass) === 'reissue_required' ? 'Needs new link' : 'Expired'}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {passes.length === 0 && !showCreate && (
        <div className="text-center py-16">
          <Users className="w-10 h-10 mx-auto text-app-text-muted mb-3" />
          <p className="text-sm text-app-text-secondary">No guest passes</p>
          <p className="text-xs text-app-text-muted mt-1">Select New Pass to create a quick-share guest pass</p>
        </div>
      )}
      </>)}
    </div>
  );
}

export default function SharePage() { return <Suspense><ShareContent /></Suspense>; }
