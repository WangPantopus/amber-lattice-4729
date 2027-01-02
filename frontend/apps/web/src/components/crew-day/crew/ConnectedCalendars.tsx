'use client';

import { useEffect, useRef, useState } from 'react';
import { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError } from '@/components/money/money';
import { isPerson, personOf } from '../lostTap';
import { Busy, Card, Field, Problem, inputClass, quietButton, secondaryButton } from '../parts';

// Where each of them asks for the permission, and the stand-in for tests on this very machine. Nobody is sent anywhere else.
const SIGN_IN = {
  google: { real: 'https://accounts.google.com/o/oauth2/v2/auth', test: '/google/o/oauth2/v2/auth' },
  outlook: { real: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', test: '/outlook/common/oauth2/v2.0/authorize' },
};
function authorization(raw: string, provider: crewDays.CrewCalendarProvider) {
  const target = new URL(raw);
  const { real, test } = SIGN_IN[provider];
  const standIn = target.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) && target.pathname === test;
  if (target.username || target.password || !(standIn || target.origin + target.pathname === real)) throw new Error('Calendar connection unavailable.');
  return target.href;
}

export default function ConnectedCalendars({ businessId, updated }: { businessId: string; updated?: () => void }) {
  const [page, setPage] = useState<crewDays.CrewCalendars | null>(null);
  const owner = useRef<string | null>(null);
  const [target, setTarget] = useState('');
  const [removing, setRemoving] = useState<crewDays.CrewCalendar | null>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [round, setRound] = useState(0);
  // Only somebody who already had this card is told that it can't be read. Nobody else knows there is one.
  const shown = useRef(false);
  const [unread, setUnread] = useState('');
  useEffect(() => {
    let live = true;
    const person = personOf(null);
    const forget = () => { if (live) { owner.current = null; shown.current = false; setPage(null); setUnread(''); setProblem(''); setRemoving(null); setTarget(''); } };
    const verify = () => { if (!isPerson(null, person)) forget(); };
    window.addEventListener('storage', verify);
    document.addEventListener('visibilitychange', verify);
    owner.current = person;
    crewDays.crewCalendars(businessId).then((result) => {
      if (live && isPerson(null, person) && result.on === true && result.business_id === businessId) { shown.current = true; setUnread(''); setPage(result); }
      else forget();
    }).catch((error) => {
      const { message, status } = apiError(error);
      if (!live) return;
      if (!shown.current || !isPerson(null, person) || [401, 403, 404, 410].includes(status ?? 0)) { forget(); return; }
      setPage(null);
      setRemoving(null);
      setUnread(message);
    });
    return () => {
      live = false;
      owner.current = null;
      window.removeEventListener('storage', verify);
      document.removeEventListener('visibilitychange', verify);
    };
  }, [businessId, round]);
  if (unread) return <Card title="Connected calendars">
    <div className="space-y-3">
      <Problem>{problem || unread}</Problem>
      <button type="button" className={secondaryButton} onClick={() => { setUnread(''); setRound((n) => n + 1); }}>Try again</button>
    </div>
  </Card>;
  if (!page || page.business_id !== businessId) return null;
  const run = async (key: string, action: () => Promise<crewDays.CrewCalendars | { url: string }>) => {
    if (busy) return;
    const person = owner.current;
    if (!isPerson(null, person)) { setPage(null); return; }
    setBusy(key);
    setProblem('');
    try {
      const response = await action();
      if (owner.current !== person || !isPerson(null, person)) { setPage(null); return; }
      if ('url' in response) { window.location.assign(response.url); return; }
      setPage(response.on && response.business_id === businessId ? response : null);
      setRemoving(null);
      updated?.();
    } catch (error) {
      const { message, status } = apiError(error);
      if (!isPerson(null, person) || status === 401 || status === 403) { setPage(null); return; }
      // Not found: that one calendar was disconnected elsewhere, or the access is gone. Reading again tells which.
      if (status === 404 || status === 410) setPage(null);
      setRemoving(null);
      setProblem(message);
      setRound((n) => n + 1);
    } finally { setBusy(''); }
  };
  const begin = (provider: crewDays.CrewCalendarProvider, calendar?: crewDays.CrewCalendar) => {
    if (!page.providers.some((one) => one.key === provider && one.open) || !page.privacy_text) return;
    const request: crewDays.CrewCalendarRequest = calendar ? { calendar_id: calendar.id }
      : { provider, for: target ? { kind: 'team', id: target } : { kind: 'person' } };
    void run(calendar?.id ?? provider, async () => {
      const { authorize_url: url } = await crewDays.connectCrewCalendar(businessId, request);
      return { url: authorization(url, provider) };
    });
  };
  const teams = page.may_connect.teams;
  const permitted = target ? teams.some((one) => one.id === target) : page.may_connect.myself;
  const visible = page.calendars.filter((item) => item.mine || page.can_edit);
  return <Card title="Connected calendars">
    <div className="space-y-4">
      <p className="text-sm text-app-text-secondary">{page.privacy_text}</p>
      {visible.map((one) => <section key={one.id} className="space-y-1 rounded-xl border border-app-border p-3 text-sm">
        <h3 className="font-semibold text-app-text">{one.label} · {one.for.name}</h3>
        <p className="font-semibold text-app-text">{one.title}</p><p className="text-app-text-secondary">{one.text}</p>
        {one.read_text && <p className="text-app-text-secondary">{one.read_text}</p>}
        <div className="flex flex-wrap gap-2">
          {one.can.refresh && <button className={quietButton} disabled={Boolean(busy)} onClick={() => void run(one.id, () => crewDays.refreshCrewCalendar(businessId, one.id))}>
            <Busy on={busy === one.id}>{one.state === 'stale' ? 'Try again' : 'Refresh'}</Busy>
          </button>}
          {one.mine && one.can.connect_again && page.providers.some((p) => p.open && p.key === one.provider) &&
            <button className={quietButton} disabled={Boolean(busy)} onClick={() => begin(one.provider, one)}>Connect again</button>}
          {one.can.disconnect && <button className={quietButton} disabled={Boolean(busy)} onClick={() => setRemoving(one)}>Disconnect</button>}
        </div>
      </section>)}
      {teams.length > 0 && <Field label="Whose time does this calendar cover?">{(p) => <select {...p} className={inputClass} value={target} onChange={(e) => setTarget(e.target.value)}>
        <option disabled={!page.may_connect.myself} value="">{page.may_connect.myself ? 'My time' : 'Choose a team'}</option>
        {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
      </select>}</Field>}
      {page.providers.map((provider) => provider.open && page.privacy_text
        ? <button type="button" key={provider.key} className={secondaryButton} disabled={Boolean(busy) || !permitted} onClick={() => begin(provider.key)}><Busy on={busy === provider.key}>{provider.text}</Busy></button>
        : <p key={provider.key} className="text-sm text-app-text-secondary">{provider.text}</p>)}
      <Problem>{problem}</Problem>
    </div>
    <BottomSheet open={Boolean(removing)} onClose={() => { if (!busy) setRemoving(null); }} title="Disconnect this calendar?">
      {removing && <div className="space-y-3 pb-4">
        <p className="text-sm text-app-text">{removing.label} · {removing.for.name}. Pantopus will delete the busy times it read from this calendar.</p>
        <button className={secondaryButton} disabled={Boolean(busy)} onClick={() => setRemoving(null)}>Keep it</button>
        <button className={secondaryButton + ' !text-app-error'} disabled={Boolean(busy)} onClick={() => void run('remove', () => crewDays.disconnectCrewCalendar(businessId, removing.id))}>Disconnect</button>
      </div>}
    </BottomSheet>
  </Card>;
}
