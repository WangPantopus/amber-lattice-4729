'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { hub } from '@pantopus/api';
import { BellRing } from 'lucide-react';
import { pageIsBusy } from '@/components/guidance/GuidanceHost';
import { appOpenNumber } from '@/components/guidance/store';
import ModalShell from '@/components/ui/ModalShell';
import { choiceInAddress } from '@/lib/findingThings';
import { setNotificationPreferences, useNotificationPreferences } from '@/lib/me';

const LOOK_AGAIN_MS = 1000;
const VISIT_MS = 30 * 60_000;
/** They have been here before: not just a reload of the first visit. Kept on this device: when that was. */
function hasBeenHere(accountId: string): boolean {
  const opens = appOpenNumber();
  if (!opens) return false;
  const key = `pantopus.firstVisit:${accountId}`;
  try {
    const first = Number(localStorage.getItem(key));
    if (first && Date.now() - first < VISIT_MS) return false;
    if (!first && opens < 2) localStorage.setItem(key, String(Date.now()));
  } catch {
    // Storage refused: the count of this page is all there is.
  }
  return opens >= 2;
}
/** One of Today's questions, or its answer, is open: also beside the page, or in Ask Pantopus, where it covers nothing. */
const askingNow = () => pageIsBusy() || choiceInAddress() !== null || !!document.querySelector('[data-testid="decision.beside"], [data-testid="whereAreYou"], [data-testid="whichPlace"]');

/** `gentle` (the simpler Today): never on the first visit, and never over something that is open. */
export default function BriefingNotice({ accountId, gentle = false }: { accountId: string; gentle?: boolean }) {
  const router = useRouter();
  const { data: preferences } = useNotificationPreferences();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempted = useRef(false);
  const active = useRef(true);
  const acknowledged = useRef(false);

  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    if (!preferences || preferences.daily_briefing_prompted_at || attempted.current) return;
    const show = () => { attempted.current = true; setOpen(true); };
    if (!gentle) { show(); return; }
    // The first visit is the question's alone; from the second on it waits until the page is plain.
    const look = setInterval(() => { if (hasBeenHere(accountId) && !askingNow()) { clearInterval(look); show(); } }, LOOK_AGAIN_MS);
    return () => clearInterval(look);
  }, [preferences, gentle, accountId]);

  async function recordNotice() {
    if (acknowledged.current) return true;
    setBusy(true);
    setError(null);
    try {
      const saved = await hub.updateHubPreferences({
        daily_briefing_prompted: true,
        device_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        expected_user_id: accountId,
      });
      if (!active.current) return false;
      setNotificationPreferences(saved.preferences);
      acknowledged.current = true;
      return true;
    } catch {
      if (active.current) setError('Couldn’t save your briefing settings. Try again.');
      return false;
    } finally {
      if (active.current) setBusy(false);
    }
  }

  async function finish(manage = false) {
    if (busy || !active.current) return;
    // A session refresh can remount the shell while the notice is opening.
    // Acknowledge an actual user dismissal, so that cannot hide an unseen notice.
    await recordNotice();
    if (!active.current) return;
    setOpen(false);
    if (manage) router.push('/app/settings/notifications');
  }

  if (!preferences) return null;
  return (
    <ModalShell open={open} title="Your daily briefings" icon={BellRing}
      onClose={() => void finish()} onCancel={() => void finish()} cancelLabel="Got it"
      onSubmit={() => void finish(true)} submitLabel="Manage notifications" submitting={busy}>
      <div className="space-y-3 text-sm text-app-text">
        <p>Morning: {preferences.daily_briefing_enabled ? `On at ${preferences.daily_briefing_time_local}` : 'Off'}<br />
          Evening: {preferences.evening_briefing_enabled ? `On at ${preferences.evening_briefing_time_local}` : 'Off'}</p>
        <p>Times follow your briefing location’s time zone. We only notify you when there’s something useful.</p>
        {/* Briefings are pushed to phones only: the server registers iOS and Android tokens, never a browser. */}
        <p>Change the times or turn either briefing off in Settings → Notifications. Briefings arrive as notifications from the Pantopus app on your phone.</p>
        {error && <p role="alert" className="text-app-error">{error}</p>}
      </div>
    </ModalShell>
  );
}
