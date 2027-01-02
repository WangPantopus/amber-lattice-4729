'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError } from '@/components/money/money';
import BottomSheet from '@/components/ui/BottomSheet';
import { Busy, Card, Problem, quietButton, secondaryButton } from '../parts';
import { useCrewTeams } from './RouteTeam';
import { BarrierFields, EquipmentFields, TeamFields } from './TeamFields';

type Item = { kind: crewDays.CrewResource; id: string; name?: string; remove?: boolean };
const titles = { teams: 'team', equipment: 'vehicle or equipment', barriers: 'barrier' };

export default function TeamsPage({ businessId }: { businessId: string }) {
  const { page, error, loading, refresh, recheck } = useCrewTeams(businessId);
  const [selected, setSelected] = useState<Item | null>(null);
  const [problem, setProblem] = useState('');
  const [used, setUsed] = useState<crewDays.CrewTeamDay[]>([]);
  const [busy, setBusy] = useState(false);
  // Back on the page. A form or a sheet that is open stands as it is, and goes only with the right to see it.
  const open = useRef(false);
  const stands = useRef(page);
  useLayoutEffect(() => { open.current = selected !== null; stands.current = page; }, [selected, page]);
  // Another version came meanwhile and was left out: it is read as the form closes, before the next one can begin.
  const old = useRef(false);
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible') void recheck((fresh) => { old.current = open.current && JSON.stringify(fresh) !== JSON.stringify(stands.current); return open.current; }).then((refused) => { if (refused) { old.current = false; setSelected(null); setUsed([]); setProblem(''); } }); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [recheck]);
  const path = `/app/businesses/${businessId}/crew-days`;
  const choose = (next: Item | null) => {
    if (busy) return;
    setProblem('');
    setUsed([]);
    setSelected(next);
    if (!next && old.current) { old.current = false; refresh(); }
    if (!next?.remove) window.scrollTo({ top: 0 });
  };
  const submit = async (write: () => Promise<crewDays.CrewTeams>) => {
    if (busy || !selected) return;
    setBusy(true);
    setProblem('');
    setUsed([]);
    try {
      await write();
      setSelected(null);
      old.current = false;
      refresh();
      window.scrollTo({ top: 0 });
    } catch (failure) {
      const { code, status, message } = apiError(failure);
      setProblem(message);
      if (code === 'IN_USE') setUsed((failure as { data?: { days?: crewDays.CrewTeamDay[] } }).data?.days ?? []);
      if (code === 'CHANGED' || [401, 403, 404, 410].includes(status ?? 0)) { setSelected(null); old.current = false; refresh(); }
      // The same editor keeps its creation ID. A retry cannot create another item.
    } finally { setBusy(false); }
  };
  const links = (days: crewDays.CrewTeamDay[]) => days.map((day) => <Link key={day.id} className="block py-2 text-sm font-semibold text-app-business hover:underline" href={path + '/d/' + day.id}>{day.date_text} · {day.title}</Link>);
  const add = (kind: crewDays.CrewResource) => <button type="button" className={secondaryButton} onClick={() => choose({ kind, id: crypto.randomUUID() })}>Add {titles[kind]}</button>;
  const row = (kind: crewDays.CrewResource, item: crewDays.CrewNamedResource, detail: ReactNode) => (
    <li key={item.id} className="py-3 text-sm">
      <h3 className="break-words text-base font-semibold text-app-text">{item.name}</h3>
      <div className="space-y-1 text-app-text-secondary">{detail}</div>
      <div className="flex gap-3">
        <button type="button" className={quietButton} onClick={() => choose({ kind, id: item.id, name: item.name })}>Edit</button>
        <button type="button" className={quietButton} onClick={() => choose({ kind, id: item.id, name: item.name, remove: true })}>Remove</button>
      </div>
    </li>
  );
  const editing = selected && !selected.remove ? { businessId, id: selected.id, problem, busy, submit, close: () => choose(null) } : null;
  return <div className="mx-auto max-w-2xl space-y-4 px-4 pb-28 pt-4">
    {editing ? <button type="button" disabled={busy} className={quietButton} onClick={editing.close}><ArrowLeft className="h-4 w-4" aria-hidden />Back to teams</button>
      : <Link href={businessTabHref(businessId, 'crew-days')} className={quietButton}><ArrowLeft className="h-4 w-4" aria-hidden />Crew Days</Link>}
    <h1 className="text-2xl font-bold text-app-text">{editing && selected ? (selected.name ? 'Edit ' : 'Add ') + titles[selected.kind] : 'Teams and equipment'}</h1>
    {loading ? <p role="status">Loading…</p> : !page ? <div><Problem>{error || 'Teams are unavailable here.'}</Problem>{error && <button className={quietButton} onClick={refresh}>Try again</button>}</div> : editing ? (
      <div key={editing.id}>
        {selected?.kind === 'teams' && <TeamFields editing={editing} page={page} team={page.teams.find((t) => t.id === editing.id)} />}
        {selected?.kind === 'barriers' && <BarrierFields editing={editing} item={page.barriers.find((t) => t.id === editing.id)} />}
        {selected?.kind === 'equipment' && <EquipmentFields editing={editing} item={page.equipment.find((t) => t.id === editing.id)} />}
      </div>
    ) : <>
      {!selected && <Problem>{problem}</Problem>}
      {page.teams.length > 0 && <Link className={secondaryButton} href={path + '/calendar'}>See each team’s schedule</Link>}
      {page.without_team.length > 0 && <Card title="Days without a team"><p className="text-sm text-app-text-secondary">These days take everyone’s time until you pick a team.</p>{links(page.without_team)}</Card>}
      <Card title="Teams">
        <ul className="divide-y divide-app-border-subtle">{page.teams.map((team) => row('teams', team, <>
          <p>{team.people.map((person) => person.name).join(', ')}</p>
          <p>{team.work.map((work) => work.label + ' · ' + work.text).join(', ')}</p>
          <p>{team.coming} open ahead · {team.minutes_between} minutes between streets</p>
          {team.needs.map((text, i) => <p key={i} className="rounded-xl bg-app-warning-bg p-2 text-app-text">{text}</p>)}
        </>))}</ul>
        {add('teams')}
      </Card>
      <Card title="Vehicles and equipment">
        <ul className="divide-y divide-app-border-subtle">{page.equipment.map((item) => row('equipment', item, <>
          <p>{item.kind === 'vehicle' ? 'Vehicle' : 'Equipment'} · {item.teams.join(', ') || 'No team yet'}</p>
          {item.out.map((span, i) => <p key={i}>Unavailable from {span.from} {span.to ? 'through ' + span.to : 'until further notice'}</p>)}
        </>))}</ul>
        {add('equipment')}
      </Card>
      <Card title="Barriers">
        <p className="text-sm text-app-text-secondary">Homes across the line can’t join. Existing visits stay in place.</p>
        <ul className="divide-y divide-app-border-subtle">{page.barriers.map((item) => row('barriers', item, <p>{item.minutes} minutes to go around</p>))}</ul>
        {add('barriers')}
      </Card>
    </>}
    <BottomSheet open={Boolean(page && selected?.remove)} onClose={() => choose(null)} title={'Remove ' + (selected?.name ?? 'this item') + '?'}>
      {page && selected?.remove && <div className="space-y-3 pb-4">
        <Problem>{problem}</Problem>{links(used)}
        <button className={secondaryButton} disabled={busy} onClick={() => choose(null)}>Keep it</button>
        <button className={secondaryButton + ' !text-app-error'} disabled={busy} onClick={() => void submit(() => crewDays.removeTeamResource(businessId, selected.kind, selected.id))}><Busy on={busy}>Remove</Busy></button>
      </div>}
    </BottomSheet>
  </div>;
}
