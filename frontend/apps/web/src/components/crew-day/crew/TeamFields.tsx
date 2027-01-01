'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { crewDays } from '@pantopus/api';
import { Busy, Card, Choice, Field, Problem, TextInput, crewButton, inputClass, quietButton, secondaryButton } from '../parts';

export type Editing = {
  businessId: string; id: string; busy: boolean; problem: string;
  submit: (write: () => Promise<crewDays.CrewTeams>) => void;
  close: () => void;
};

const TeamMap = dynamic(() => import('./TeamMap'), { ssr: false });
const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const toggle = (list: string[], id: string) => list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
const replace = <T,>(list: T[], i: number, next: T) => list.map((item, index) => index === i ? next : item);
const omit = <T,>(list: T[], i: number) => list.filter((_, index) => index !== i);

export function Finish({ busy, problem, close }: Editing) {
  return <div className="space-y-3">
    <Problem>{problem}</Problem>
    <div className="flex gap-2">
      <button className={secondaryButton} type="button" disabled={busy} onClick={close}>Cancel</button>
      <button className={crewButton} type="submit" disabled={busy}><Busy on={busy}>Save</Busy></button>
    </div>
  </div>;
}

type Range = { from: string; to: string | null };
function Ranges({ dates, open, onChange }: { dates: Range[]; open?: boolean; onChange: (dates: Range[]) => void }) {
  return <div className="space-y-3">
    {dates.map((range, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <Field label="From">{(p) => <TextInput {...p} type="date" required value={range.from} onChange={(e) => onChange(replace(dates, i, { ...range, from: e.target.value }))} />}</Field>
      <Field label={open ? 'Through (optional)' : 'Through'}>{(p) => <TextInput {...p} type="date" required={!open} min={range.from} value={range.to ?? ''} onChange={(e) => onChange(replace(dates, i, { ...range, to: e.target.value || null }))} />}</Field>
      <button className={quietButton} type="button" onClick={() => onChange(omit(dates, i))}>Remove</button>
    </div>)}
    {dates.length < (open ? 20 : 40) && <button className={secondaryButton} type="button" onClick={() => onChange([...dates, { from: '', to: open ? null : '' }])}>Add dates</button>}
  </div>;
}

function WorkHours({ hours, change }: { hours: crewDays.CrewTeam['hours']; change: (hours: crewDays.CrewTeam['hours']) => void }) {
  return <div className="space-y-3">
    <Choice crew type="checkbox" checked={hours === null} title="No fixed working hours" onChange={() => change(hours ? null : {})} />
    {hours && WEEK.map((weekday, i) => {
      const day = String(i + 1);
      const shifts = hours[day] ?? [];
      const set = (next: typeof shifts) => change({ ...hours, [day]: next });
      return <fieldset key={day} className="border-t border-app-border-subtle pt-1">
        <legend className="text-sm font-semibold text-app-text">{weekday}</legend>
        {shifts.map((shift, j) => <div key={j} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field label="From">{(p) => <TextInput {...p} type="time" required value={shift.start} onChange={(e) => set(replace(shifts, j, { ...shift, start: e.target.value }))} />}</Field>
          <Field label="Until">{(p) => <TextInput {...p} type="time" required value={shift.end} onChange={(e) => set(replace(shifts, j, { ...shift, end: e.target.value }))} />}</Field>
          <button className={quietButton} type="button" onClick={() => set(omit(shifts, j))}>Remove</button>
        </div>)}
        {shifts.length < 4 && <button className={quietButton} type="button" onClick={() => set([...shifts, { start: '', end: '' }])}>Add hours</button>}
      </fieldset>;
    })}
  </div>;
}

const asForm = (one?: crewDays.CrewTeam): crewDays.CrewTeamInput => ({
  name: one?.name ?? '', people: one?.people.map((p) => p.id) ?? [], equipment_ids: one?.equipment_ids ?? [],
  work: one?.work.map(({ service, until }) => ({ service, until })) ?? [], hours: one?.hours ?? null, days_off: one?.days_off ?? [],
  area: one?.area ?? null, reach_m: one?.reach_m ?? 0, minutes_between: one?.minutes_between ?? -1,
});

export function TeamFields({ editing, page, team }: { editing: Editing; page: crewDays.CrewTeams; team?: crewDays.CrewTeam }) {
  const [form, setForm] = useState(() => asForm(team));
  const [limited, setLimited] = useState(Boolean(team?.area));
  const [radius, setRadius] = useState(team?.area?.radius_m ?? 0);
  const [missing, setMissing] = useState('');
  const set = (values: Partial<typeof form>) => { setForm({ ...form, ...values }); setMissing(''); };
  const { name, people, equipment_ids: equipment, work, days_off: dates } = form;
  const save = () => {
    if (limited && !form.area) { setMissing('Pick where this team works on the map.'); return; }
    if (!people.length) { setMissing('Pick who is on this team.'); return; }
    if (!work.length) { setMissing('Pick the work this team does.'); return; }
    if (team) {
      const before = asForm(team);
      const diff = Object.entries(form).filter(([key, value]) => JSON.stringify(before[key as keyof typeof before]) !== JSON.stringify(value));
      if (!diff.length) { editing.close(); return; }
      editing.submit(() => crewDays.editTeamResource(editing.businessId, 'teams', team.id, { ...Object.fromEntries(diff), updated_at: team.updated_at }));
    } else {
      editing.submit(() => crewDays.addTeamResource(editing.businessId, 'teams', { id: editing.id, ...form }));
    }
  };
  return <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
    <Card title="Team"><div className="space-y-4">
      <Field label="Team name">{(p) => <TextInput {...p} required maxLength={40} value={name} onChange={(e) => set({ name: e.target.value })} />}</Field>
      <fieldset className="space-y-2"><legend className="text-sm font-semibold text-app-text">People</legend>
        {[...page.people, ...(team?.people.filter((person) => person.left) ?? [])].map((person) => <Choice key={person.id} crew type="checkbox" title={person.name} checked={people.includes(person.id)}
          disabled={people.length >= 12 && !people.includes(person.id)} onChange={() => set({ people: toggle(people, person.id) })} />)}
      </fieldset>
      {page.equipment.length > 0 && <fieldset className="space-y-2"><legend className="text-sm font-semibold text-app-text">Vehicles and equipment</legend>
        {page.equipment.map((item) => <Choice key={item.id} crew type="checkbox" title={item.name} checked={equipment.includes(item.id)} disabled={equipment.length >= 12 && !equipment.includes(item.id)}
          onChange={() => set({ equipment_ids: toggle(equipment, item.id) })} />)}
      </fieldset>}
    </div></Card>
    <Card title="Work this team can do"><div className="space-y-3">
      {page.services.map(({ key, label }) => {
        const i = work.findIndex((w) => w.service === key);
        return <div key={key} className="space-y-2">
          <Choice crew type="checkbox" title={label} checked={i >= 0} onChange={() => set({ work: i < 0 ? [...work, { service: key, until: null }] : omit(work, i) })} />
          {i >= 0 && <Field label={label + ' through'} hint="Leave blank for no end date.">{(p) => <TextInput {...p} type="date" value={work[i].until ?? ''} onChange={(e) => set({ work: replace(work, i, { service: key, until: e.target.value || null }) })} />}</Field>}
        </div>;
      })}
    </div></Card>
    <Card title="Travel"><div className="space-y-3">
      <Field label="How far apart can the homes be?" hint={team?.far.text}>{(p) => <select {...p} required className={inputClass} value={form.reach_m || ''} onChange={(e) => set({ reach_m: Number(e.target.value) })}>
        <option value="">Pick a distance</option>
        {page.reaches.filter((r) => !r.needs_yes).map((r) => <option key={r.meters} value={r.meters}>{r.label}</option>)}
      </select>}</Field>
      <Field label="How many minutes from one street to the next, packing up included?">{(p) => <TextInput {...p} type="number" required min={0} max={240} value={form.minutes_between < 0 ? '' : form.minutes_between} onChange={(e) => set({ minutes_between: e.target.value === '' ? -1 : Number(e.target.value) })} />}</Field>
    </div></Card>
    <Card title="Service area"><div className="space-y-3">
      <Choice crew type="checkbox" checked={limited} title="Limit this team to an area" onChange={() => { setLimited(!limited); set({ area: null }); }} />
      {limited && <>
        <TeamMap line={form.area ? [[form.area.latitude, form.area.longitude]] : []} radius={radius} set={([[latitude, longitude]]) => set({ area: { latitude, longitude, radius_m: radius } })} />
        <Field label="Area radius in meters" hint="500 to 160,000 meters">{(p) => <TextInput {...p} type="number" required min={500} max={160000} value={radius || ''} onChange={(e) => {
          const meters = Number(e.target.value);
          setRadius(meters);
          if (form.area) set({ area: { ...form.area, radius_m: meters } });
        }} />}</Field>
      </>}
    </div></Card>
    <Card title="Working hours"><WorkHours hours={form.hours} change={(hours) => set({ hours })} /></Card>
    <Card title="Days off"><Ranges dates={dates} onChange={(ranges) => set({ days_off: ranges.map(({ from, to }) => ({ from, to: to ?? '' })) })} /></Card>
    <Problem>{missing}</Problem>
    <Finish {...editing} />
  </form>;
}

export function EquipmentFields({ editing, item }: { editing: Editing; item?: crewDays.CrewEquipment }) {
  const [name, setName] = useState(item?.name ?? '');
  const [kind, setKind] = useState<crewDays.CrewEquipment['kind']>(item?.kind ?? 'vehicle');
  const [out, setOut] = useState(item?.out ?? []);
  const save = () => {
    const data = { name, kind, out };
    editing.submit(() => item
      ? crewDays.editTeamResource(editing.businessId, 'equipment', item.id, data)
      : crewDays.addTeamResource(editing.businessId, 'equipment', { id: editing.id, ...data }));
  };
  return <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
    <Card title="What the team uses"><div className="space-y-3">
      <Field label="Name">{(p) => <TextInput {...p} required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <Choice crew name="kind" checked={kind === 'vehicle'} title="Vehicle" onChange={() => setKind('vehicle')} />
      <Choice crew name="kind" checked={kind === 'equipment'} title="Equipment" onChange={() => setKind('equipment')} />
    </div></Card>
    <Card title="Unavailable"><p className="mb-3 text-sm text-app-text-secondary">Leave the last day blank if you don’t know when it will be available.</p><Ranges open dates={out} onChange={setOut} /></Card>
    <Finish {...editing} />
  </form>;
}

export function BarrierFields({ editing, item }: { editing: Editing; item?: crewDays.CrewBarrier }) {
  const [name, setName] = useState(item?.name ?? '');
  const [line, setLine] = useState(item?.line ?? []);
  const [minutes, setMinutes] = useState(item?.minutes ?? 0);
  const [pressed, setPressed] = useState(false);
  return <form className="space-y-4" onSubmit={(e) => {
    e.preventDefault();
    setPressed(true);
    if (line.length < 2) return;
    const data = { name, line, minutes };
    editing.submit(() => item
      ? crewDays.editTeamResource(editing.businessId, 'barriers', item.id, data)
      : crewDays.addTeamResource(editing.businessId, 'barriers', { id: editing.id, ...data }));
  }}>
    <Card title="Barrier"><div className="space-y-4">
      <Field label="Name">{(p) => <TextInput {...p} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <TeamMap line={line} set={setLine} />
      <Problem>{pressed && line.length < 2 && 'Add at least two points on the map.'}</Problem>
      <Field label="Extra minutes to go around">{(p) => <TextInput {...p} required type="number" min={1} max={240} value={minutes || ''} onChange={(e) => setMinutes(Number(e.target.value))} />}</Field>
    </div></Card>
    <Finish {...editing} />
  </form>;
}
