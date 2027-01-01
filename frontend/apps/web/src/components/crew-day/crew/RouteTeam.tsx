'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { businessIam, crewDays, onTokenChange } from '@pantopus/api';
import { isServerBehind } from '@/lib/optionalRead';
import { apiError } from '@/components/money/money';
import { askingAs, isPerson, personOf } from '../lostTap';
import { useTurns } from '../newest';
import { Choice, Field, Problem, inputClass, quietButton } from '../parts';

type Assignment = crewDays.CrewDayAssignment;
type Page = crewDays.CrewTeams;
type Person = crewDays.CrewNamedResource;

/** The page as the server sent it, none while teams are off. An answer that lacks a part is no page. */
const whole = (data: Awaited<ReturnType<typeof crewDays.readTeams>>): Page | undefined => {
  if (data.on !== false && (data.on !== true || !Array.isArray(data.teams) || !Array.isArray(data.people) || !Array.isArray(data.equipment)
    || !Array.isArray(data.reaches) || data.teams.some((team) => !Array.isArray(team.people) || !Array.isArray(team.equipment_ids)))) {
    throw new Error('We could not check the available teams. Refresh to try again.');
  }
  return data.on === true ? data : undefined;
};

/** A read belongs to one business and one request. Older servers have no such page. */
export function useCrewTeams(businessId: string | null) {
  const [actor] = useState(() => personOf(null));
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; page?: Page; error?: string } | null>(null);
  const key = businessId + ':' + round;
  const refresh = useCallback(() => setRound((r) => r + 1), []);
  useEffect(() => {
    if (!businessId) return undefined;
    let live = true;
    const changed = () => {
      if (isPerson(null, actor)) return;
      live = false;
      setAnswer({ key, error: 'Your sign-in changed. Reload the page to check who can go.' });
    };
    const unsubscribe = onTokenChange(changed);
    window.addEventListener('storage', changed);
    window.addEventListener('focus', changed);
    askingAs(() => live && isPerson(null, actor))(() => crewDays.readTeams(businessId)).then((data) => {
      const page = whole(data);
      if (live) setAnswer({ key, page });
    }).catch((error) => {
      if (live) setAnswer({ key, error: isServerBehind(error) ? undefined : apiError(error).message });
    });
    return () => {
      live = false;
      unsubscribe();
      window.removeEventListener('storage', changed);
      window.removeEventListener('focus', changed);
    };
  }, [actor, businessId, key]);
  /**
   * Somebody came back to a page that stands open: ask again without taking it away. A refusal takes it; a busy server or a lost line leaves it.
   * `keep`, asked once the answer is there: something is being filled in, so a newer version doesn't replace the one it began with. Says whether it was refused.
   * Of two that run together the one asked last counts; a refusal counts from either.
   */
  const turns = useTurns();
  const recheck = useCallback(async (keep: (fresh: Page | undefined) => boolean) => {
    if (!businessId) return false;
    const newest = turns.begin();
    // Only in place of a page that still stands: nothing late brings one back.
    const put = (next: { page?: Page; error?: string }) => setAnswer((was) => (was?.key === key && was.page ? { key, ...next } : was));
    try {
      const page = whole(await askingAs(() => isPerson(null, actor))(() => crewDays.readTeams(businessId)));
      if (newest() && !keep(page)) put({ page });
      return false;
    } catch (error) {
      const { message, status } = apiError(error);
      if (isServerBehind(error) || ![401, 403, 404, 410].includes(status ?? 0)) return false;
      put({ error: message });
      return true;
    }
  }, [actor, businessId, key, turns]);
  const current = answer?.key === key ? answer : null;
  return { key, actor, page: current?.page, loading: Boolean(businessId && !current), error: current?.error, refresh, recheck };
}

export const concernsTeam = (error: unknown) => /^(TEAM_|EQUIPMENT_|WORKER_TAKEN|TOO_CLOSE)/.test(apiError(error).code ?? '');

const NO_ROSTER = "We couldn't read your team. Check your connection, close this and open it again.";

/** `byName`: where the server has no teams, the people of the business are picked by name. Only the day's own page does that; a form then asks and sends nothing. */
export function useRouteTeam(businessId: string | null, initial: Assignment, offer: boolean, byName = false) {
  const { key, actor, page, loading: asking, error: refusal, refresh } = useCrewTeams(businessId);
  /** `people` null: the list couldn't be read. */
  const [read, setRoster] = useState<{ key: string; people: Person[] | null } | null>(null);
  const [picked, select] = useState<{ key: string; value: Assignment } | null>(null);
  const setPicked = (value: Assignment | null) => select(value && { key, value });
  const [needsTeam, setNeedsTeam] = useState(false);
  const noTeams = Boolean(businessId && !asking && !page && !refusal && !needsTeam);
  const named = noTeams && byName && !initial.team_id;
  useEffect(() => {
    if (!businessId || !named) return undefined;
    let live = true;
    askingAs(() => live && isPerson(null, actor))(() => businessIam.getTeamMembers(businessId)).then(({ members }) => {
      if (live) setRoster({ key, people: members.flatMap(({ user }) => user ? [{ id: user.id, name: user.name || user.username || 'Team member' }] : []) });
    }).catch(() => { if (live) setRoster({ key, people: null }); });
    return () => { live = false; };
  }, [businessId, actor, key, named]);
  const roster = named && read?.key === key ? read : null;
  const loading = asking || (named && !roster);
  const error = refusal || (roster && !roster.people ? NO_ROSTER : undefined);
  const teams = page?.teams ?? [];
  // A refusal revokes the default too. Even if a single replacement remains, a person picks it.
  const choice: Assignment = picked?.key === key ? picked.value : needsTeam ? {} : initial;
  const team = teams.find((t) => t.id === choice.team_id) ?? (!needsTeam && !choice.team_id && teams.length === 1 ? teams[0] : undefined);
  const people = team ? team.people.filter((person) => !person.left) : page?.people ?? roster?.people ?? [];
  const equipment = page?.equipment.filter((thing) => team?.equipment_ids.includes(thing.id)) ?? [];
  const chosen = choice.assigned_user_ids ?? (team ? people.map((p) => p.id) : []);
  // Picked by name: whoever left the business since is left out, as when such a day is saved.
  const ids = named ? chosen.filter((id) => people.some((person) => person.id === id)) : chosen;
  const things = choice.equipment_ids ?? team?.equipment_ids ?? [];
  const missing = (list: Person[], selected: string[]) => selected.some((id) => !list.some((item) => item.id === id));
  /** A team has to be picked, and none is there to pick. */
  const unconfirmed = !teams.length && Boolean(needsTeam || (choice.team_id && (page || byName)));
  const why = !businessId || (noTeams && !byName) ? null : loading ? 'Checking who can go…' : error ||
    ((teams.length || unconfirmed) && !team ? 'Pick which team goes.'
      : !offer && team && !ids.length ? 'Pick at least one person for the route.'
      : !offer && (missing(people, ids) || missing(equipment, things)) ? 'The team changed. Check who and what goes again.'
      : ids.length > 12 ? 'Pick up to twelve people.' : null);
  const assignment: Assignment = !businessId || why ? {} : {
    ...(team ? { team_id: team.id } : {}),
    ...(!offer && (team || ids.length || initial.assigned_user_ids) ? { assigned_user_ids: ids } : {}),
    ...(!offer && team ? { equipment_ids: things } : {}),
  };
  // Saved choices are usable only while both the roster and this particular selection still match.
  const version = JSON.stringify([key, page, assignment, why, needsTeam]);
  const visible = useRef<string | null>(null);
  useLayoutEffect(() => {
    visible.current = version;
    return () => { visible.current = null; };
  }, [version]);
  const verify = async () => {
    if (!businessId) return;
    const current = () => visible.current === version && isPerson(null, actor);
    const read = askingAs(current);
    const changed = () => Object.assign(new Error('The team changed. Check who and what goes before trying again.'), {
      code: team || needsTeam ? 'TEAM_NEEDED' : 'TEAM_CHANGED',
    });
    if (why || !current()) throw changed();
    try {
      const fresh = await read(() => crewDays.readTeams(businessId)).catch((failure) => {
        if (isServerBehind(failure)) return { on: false } as const;
        throw failure;
      });
      if (fresh.on !== false && fresh.on !== true) throw changed();
      if (JSON.stringify(fresh.on ? fresh : undefined) !== JSON.stringify(page)) throw changed();
      if (!fresh.on && byName && ids.length) {
        const { members } = await read(() => businessIam.getTeamMembers(businessId));
        const stillHere = members.flatMap(({ user }) => user ? [user.id] : []);
        if (ids.some((id) => !stillHere.includes(id))) throw changed();
      }
      if (!current()) throw changed();
    } catch (failure) {
      if (current()) {
        if (team) setNeedsTeam(true);
        setPicked(null);
        refresh();
      }
      throw failure;
    }
  };
  const refused = (failure: unknown) => {
    const { code, status } = apiError(failure);
    const denied = status === 401 || status === 403;
    if (!denied && !concernsTeam(failure)) return;
    if (code === 'TEAM_NEEDED' || (denied && teams.length > 0)) setNeedsTeam(true);
    setPicked(null);
    refresh();
  };
  return { assignment, verify, version, why, team, teams, people, equipment, ids, things, page, loading, error, unconfirmed, setPicked, refused, refresh, offer };
}

type Route = ReturnType<typeof useRouteTeam>;
export function RouteTeam({ route, change, pressed }: { route: Route; change: () => void; pressed: boolean }) {
  const { team, teams, people, equipment, ids, things, offer, setPicked, why } = route;
  const select = (next: Assignment) => { setPicked(next); change(); };
  const toggle = (list: string[], id: string) => list.includes(id) ? list.filter((one) => one !== id) : [...list, id];
  if (route.loading) return <p role="status" className="text-sm text-app-text-secondary">Checking who can go…</p>;
  if (route.error || route.unconfirmed || (why && !teams.length && !people.length)) return <div><Problem>{route.error || 'We could not confirm the available teams. Refresh before choosing who goes.'}</Problem><button type="button" className={quietButton} onClick={route.refresh}>Refresh</button></div>;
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
        <fieldset className="space-y-1"><legend className={route.page ? 'text-sm font-semibold text-app-text' : 'sr-only'}>Who works this route{team ? '' : ' (optional)'}</legend>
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
