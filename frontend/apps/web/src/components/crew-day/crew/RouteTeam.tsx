'use client';

import { useCallback, useEffect, useState } from 'react';
import { businessIam, crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { Choice, Field, Problem, inputClass, quietButton } from '../parts';

type Assignment = crewDays.CrewDayAssignment;
type Page = crewDays.CrewTeams;
type Person = crewDays.CrewNamedResource;

/** A read belongs to one business and one request. Older servers have no such page. */
export function useCrewTeams(businessId: string | null) {
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; page?: Page; error?: string } | null>(null);
  const key = businessId + ':' + round;
  const refresh = useCallback(() => setRound((r) => r + 1), []);
  useEffect(() => {
    if (!businessId) return undefined;
    let live = true;
    crewDays.readTeams(businessId).then((data) => {
      if (live) setAnswer({ key, page: data.on === true ? data : undefined });
    }).catch((error) => {
      const { status, message } = apiError(error);
      if (live) setAnswer({ key, error: status === 404 ? undefined : message });
    });
    return () => { live = false; };
  }, [businessId, key]);
  const current = answer?.key === key ? answer : null;
  return { page: current?.page, loading: Boolean(businessId && !current), error: current?.error, refresh };
}

export const concernsTeam = (error: unknown) => /^(TEAM_|EQUIPMENT_|WORKER_TAKEN|TOO_CLOSE)/.test(apiError(error).code ?? '');

export function useRouteTeam(businessId: string | null, initial: Assignment, offer: boolean) {
  const { page, loading, error, refresh } = useCrewTeams(businessId);
  const [roster, setRoster] = useState<{ businessId: string; people: Person[] } | null>(null);
  const [picked, setPicked] = useState<Assignment | null>(null);
  const [needsTeam, setNeedsTeam] = useState(false);
  useEffect(() => {
    if (!businessId || loading || page || error || offer) return undefined;
    let live = true;
    businessIam.getTeamMembers(businessId).then(({ members }) => {
      if (live) setRoster({ businessId, people: members.flatMap(({ user }) => user ? [{ id: user.id, name: user.name || user.username || 'Team member' }] : []) });
    }).catch(() => { /* The day can still be saved without picking people. */ });
    return () => { live = false; };
  }, [businessId, loading, page, error, offer]);
  const teams = page?.teams ?? [];
  const choice = picked ?? initial;
  const team = teams.find((t) => t.id === choice.team_id) ?? (!choice.team_id && teams.length === 1 ? teams[0] : undefined);
  const people = team ? team.people.filter((person) => !person.left) : page?.people ?? (roster?.businessId === businessId ? roster.people : []);
  const equipment = page?.equipment.filter((thing) => team?.equipment_ids.includes(thing.id)) ?? [];
  const ids = choice.assigned_user_ids ?? (team ? people.map((p) => p.id) : []);
  const things = choice.equipment_ids ?? team?.equipment_ids ?? [];
  const missing = (list: Person[], selected: string[]) => selected.some((id) => !list.some((item) => item.id === id));
  const why = !businessId ? null : loading ? 'Checking who can go…' : error ||
    ((teams.length || needsTeam || choice.team_id) && !team ? 'Pick which team goes.'
      : !offer && team && !ids.length ? 'Pick at least one person for the route.'
      : !offer && (missing(people, ids) || missing(equipment, things)) ? 'The team changed. Check who and what goes again.'
      : ids.length > 12 ? 'Pick up to twelve people.' : null);
  const assignment: Assignment = !businessId || why ? {} : {
    ...(team ? { team_id: team.id } : {}),
    ...(!offer && (team || ids.length || initial.assigned_user_ids) ? { assigned_user_ids: ids } : {}),
    ...(!offer && team ? { equipment_ids: things } : {}),
  };
  const refused = (failure: unknown) => {
    if (!concernsTeam(failure)) return;
    if (apiError(failure).code === 'TEAM_NEEDED') { setNeedsTeam(true); setPicked({}); }
    refresh();
  };
  return { assignment, why, team, teams, people, equipment, ids, things, page, loading, error, needsTeam, setPicked, refused, refresh, offer };
}

type Route = ReturnType<typeof useRouteTeam>;
export function RouteTeam({ route, change, pressed }: { route: Route; change: () => void; pressed: boolean }) {
  const { team, teams, people, equipment, ids, things, offer, setPicked, why } = route;
  const select = (next: Assignment) => { setPicked(next); change(); };
  const toggle = (list: string[], id: string) => list.includes(id) ? list.filter((one) => one !== id) : [...list, id];
  if (route.loading) return <p role="status" className="text-sm text-app-text-secondary">Checking who can go…</p>;
  if (route.error || (!teams.length && (route.needsTeam || why))) return <div><Problem>{why}</Problem><button type="button" className={quietButton} onClick={route.refresh}>Refresh</button></div>;
  if (!teams.length && (offer || !people.length)) return null;
  return (
    <div className="space-y-3" data-missing={pressed && why ? 'true' : undefined}>
      {teams.length > 0 && <Field label="Which team goes?" hint={offer ? 'The offer names the team. You can adjust the people and equipment on the day.' : undefined}>
        {(p) => <select {...p} className={inputClass} value={team?.id ?? ''} onChange={(e) => select({ team_id: e.target.value })}>
          <option value="" disabled>Pick a team</option>
          {teams.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
        </select>}
      </Field>}
      {team?.needs.map((text, i) => <p key={i} className="rounded-xl bg-app-warning-bg p-3 text-sm text-app-text">{text}</p>)}
      {!offer && (team || !teams.length) && <>
        <fieldset className="space-y-1"><legend className="text-sm font-semibold text-app-text">Who works this route{team ? '' : ' (optional)'}</legend>
          {people.map((p) => <Choice key={p.id} crew type="checkbox" title={p.name} checked={ids.includes(p.id)} onChange={() => select({ team_id: team?.id, assigned_user_ids: toggle(ids, p.id), equipment_ids: things })} />)}
        </fieldset>
        {equipment.length > 0 && <fieldset className="space-y-1"><legend className="text-sm font-semibold text-app-text">Vehicles and equipment</legend>
          {equipment.map((item) => <Choice key={item.id} crew type="checkbox" title={item.name} checked={things.includes(item.id)} onChange={() => select({ team_id: team?.id, assigned_user_ids: ids, equipment_ids: toggle(things, item.id) })} />)}
        </fieldset>}
        {why && <button type="button" className={quietButton} onClick={() => select({ team_id: team?.id })}>Reset choices</button>}
      </>}
      <Problem>{pressed && why}</Problem>
    </div>
  );
}
