// A change of a plan whose answer was lost: everybody may have been told already. What the plan says now decides.

import { plans } from '@pantopus/api';

export type PlanChanges = Parameters<typeof plans.edit>[1];

/** Not known whether it went through, and the plan can't be read either. */
export class Unsure extends Error {
  constructor(readonly changes: PlanChanges | null = null) { super('We couldn’t tell if that went through.'); }
}
const DID_NOT_SAVE = 'That didn’t save. Try again.';

/** A clear no is one. Anything else may have arrived, and only its answer was lost. */
const isLost = (error: unknown) => {
  const status = (error as { statusCode?: number } | null)?.statusCode;
  return !status || status >= 500 || status === 408;
};
const at = (iso: string | null | undefined) => Date.parse(iso ?? '') || null;

/** What a host can change, as the plan says it. */
const said = (plan: plans.Detail) => JSON.stringify([
  plan.title, plan.about, plan.spots, at(plan.starts_at), at(plan.ends_at), placeOf(plan), plan.place?.note, plan.details, plan.repeat, plan.dates?.options.map((one) => [at(one.starts_at), at(one.ends_at)]),
  plan.guests_can_invite, plan.kids_welcome, plan.auto_rules, plan.label, plan.price?.cents, plan.pay_here, plan.deal, plan.group_pay?.text, plan.bring, plan.chip_in, plan.gift,
]);
const placeOf = (plan: plans.Detail) => JSON.stringify([plan.place_kind, plan.place?.name, plan.place?.address, plan.place?.link]);

/** Whether `now` has the changes. Those it says word for word have to be there; for the rest, something has to be another. */
function hasThem(before: plans.Detail, now: plans.Detail, changes: PlanChanges): boolean {
  const asked: (boolean | undefined)[] = [
    changes.title === undefined ? undefined : now.title === changes.title,
    changes.spots === undefined ? undefined : now.spots === changes.spots,
    changes.starts_at === undefined ? undefined : at(now.starts_at) === at(changes.starts_at),
    changes.ends_at === undefined ? undefined : at(now.ends_at) === at(changes.ends_at),
    // The same place chosen again changes nothing there is to see.
    changes.place === undefined ? undefined : placeOf(now) !== placeOf(before) || (now.place_kind === changes.place.kind && (changes.place.kind !== 'public' || now.place?.name === changes.place.name)),
  ];
  const known = asked.filter((one) => one !== undefined);
  return known.length ? known.every(Boolean) : said(now) !== said(before);
}

/** The plan as it is now, when the change is in it. */
export async function lookAfter(before: plans.Detail, changes: PlanChanges): Promise<plans.Detail> {
  const now = await plans.detail(before.id).catch(() => null);
  if (!now) throw new Unsure(changes);
  if (!hasThem(before, now, changes)) throw new Error(DID_NOT_SAVE);
  return now;
}

/** `send` changes the plan; its lost answer isn't a no. */
export async function changeOf(before: plans.Detail, changes: PlanChanges, send: () => Promise<plans.Detail>): Promise<plans.Detail> {
  try {
    return await send();
  } catch (error) {
    if (!isLost(error)) throw error;
    return lookAfter(before, changes);
  }
}

/** The same for calling it off. */
export async function cancelOf<T>(id: string, send: () => Promise<T>): Promise<T | null> {
  try {
    return await send();
  } catch (error) {
    if (!isLost(error)) throw error;
    const now = await plans.detail(id).catch(() => null);
    if (!now) throw new Unsure();
    if (now.state !== 'cancelled') throw new Error(DID_NOT_SAVE);
    return null;
  }
}
