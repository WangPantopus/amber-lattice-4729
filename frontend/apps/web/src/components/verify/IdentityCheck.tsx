'use client';

// Who somebody is, for what Pantopus does by itself: what Stripe looks at and what we keep, before its page opens; and after it how it ended, and back to where they were. The home's own
// check of an ID (`homes/[id]/verify-id`) is another one: it also looks at the address.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Lock } from 'lucide-react';
import { getAuthToken, identityCheck } from '@pantopus/api';
import { InfoCard, Note } from '@/components/deals/parts';
import { NOT_LOADED, reasonOf, statusOf } from '@/components/deals/words';
import { ID_WORDS } from '@/components/place/fastVerify/fastVerifyWords';
import { identityPage } from '@/components/place/fastVerify/version2';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, QUIET_BUTTON, RowsWaiting } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { useMe } from '@/lib/me';
import { NeedRows } from './VerifyCard';
import { IDENTITY_PATH, backFor, forgetWayBack, fromAddress, wayBack } from './wayBack';

const EVERY_MS = 3000;
const ROUNDS = 10;
const BODY = 'Stripe takes a photo of your ID and a selfie on its own page, and checks that they match. We compare the name on it with the name on your account.';

export default function IdentityCheck() {
  const router = useRouter();
  const params = useSearchParams();
  const me = useMe();
  const user = me.data?.id ?? null;
  const known = !!user || me.isError;
  const back = wayBack(user) ?? fromAddress(params.get('back'));
  const [need, setNeed] = useState<identityCheck.VerifyNeed | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  /** It was looked at for a while, and Stripe isn't done. */
  const [slow, setSlow] = useState(false);
  const left = useRef(false);

  useEffect(() => { if (!getAuthToken()) router.replace(`/login?redirectTo=${encodeURIComponent(IDENTITY_PATH)}`); }, [router]);
  const goOn = useCallback((words?: string) => {
    if (left.current) return;
    left.current = true;
    forgetWayBack();
    if (words) toast.success(words);
    router.replace(back);
  }, [back, router]);

  useEffect(() => {
    if (!known || !getAuthToken()) return undefined;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (n: number) => {
      try {
        const { need: now } = await identityCheck.getIdentityCheck();
        if (!current) return;
        setNeed(now); setFailed(false); setSlow(false);
        if (now.state === 'done') { goOn('Your identity is verified.'); return; }
        if (now.state !== 'checking') return;
        if (n + 1 < ROUNDS) timer = setTimeout(() => { void read(n + 1); }, EVERY_MS); else setSlow(true);
      } catch (error) {
        if (!current) return;
        // A server from before this has nothing to check.
        if (statusOf(error) === 404) goOn(); else { setFailed(true); setSlow(true); }
      }
    };
    void read(0);
    return () => { current = false; if (timer) clearTimeout(timer); };
  }, [known, round, goOn]);
  // Back from Stripe with the browser's own Back button: the page is as it was left.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => { if (event.persisted) { setBusy(false); setRound((n) => n + 1); } };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);

  const start = async () => {
    if (busy) return;
    setBusy(true); setProblem(null);
    try {
      const { verification_url: url } = await identityCheck.startIdentityCheck(backFor(back));
      const page = identityPage(url);
      if (page) { window.location.assign(page); return; }
      setRound((n) => n + 1);
    } catch (error) { setProblem(reasonOf(error)); setRound((n) => n + 1); }
    setBusy(false);
  };
  const button = need?.button ?? null;
  const press = () => { if (button?.action === 'verify_identity') void start(); else if (button?.action === 'edit_name') router.push('/app/profile/edit?then=identity-check'); };
  const canPress = !!button && ['verify_identity', 'edit_name'].includes(button.action);
  return (
    <PageFrame title="Your identity" back={back} onBack={() => goOn()} testId="identity.screen">
      {need && need.state !== 'done' ? (
        <div className="space-y-4" data-testid="identity" data-state={need.state}>
          <NeedRows needs={[need]} />
          {need.state === 'checking' ? (
            <p role="status" className="flex items-center gap-3 px-1 text-[15px] text-app-text-secondary">{slow ? null : <span aria-hidden className="h-5 w-5 shrink-0 rounded-full border-2 border-primary-600 border-t-transparent motion-safe:animate-spin" />}{slow ? 'It isn’t done yet. You can go on, and we’ll tell you.' : 'Looking…'}</p>
          ) : button?.action === 'verify_identity' ? <><p className="px-1 text-[15px] leading-6 text-app-text">{BODY}</p><Note><Lock aria-hidden className="mr-1.5 inline h-4 w-4 align-[-3px]" strokeWidth={2} />{ID_WORDS.kept}</Note></> : null}
          {problem ? <InfoCard tone="warn" title={problem} status testId="identity.problem" /> : null}
          <div className="space-y-2.5">
            {slow ? <button type="button" onClick={() => { setSlow(false); setRound((n) => n + 1); }} className={`w-full ${FILLED_BUTTON}`} data-testid="identity.again">Check again</button> : null}
            {canPress ? <button type="button" onClick={press} disabled={busy} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="identity.start">{busy ? 'Opening…' : button.label}</button> : null}
            <button type="button" onClick={() => goOn()} disabled={busy} className={`w-full ${QUIET_BUTTON}`} data-testid="identity.back">Back to where you were</button>
          </div>
        </div>
      ) : failed ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={false} onRetry={() => { setFailed(false); setRound((n) => n + 1); }} testId="identity.error" /> : <RowsWaiting rows={2} label="Loading" />}
    </PageFrame>
  );
}
