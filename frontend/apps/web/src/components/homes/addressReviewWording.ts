import type * as api from '@pantopus/api';

type Case = api.admin.AddressReviewCase;
type Detail = api.admin.AddressReviewCaseDetail;
type Person = api.admin.AddressReviewPerson;

/** One thing that happened or was said, in order. */
export interface StoryItem {
  title: string;
  at?: string | null;
  /** Their own words. */
  quote?: string | null;
  detail?: string | null;
}

/** One way to decide a case: what it does to people's access and who is told, said before it's chosen. */
export interface Decision {
  /** lift ends a hold that "It looks wrong" kept. */
  outcome: api.admin.AddressReviewOutcome | 'lift';
  label: string;
  effect: string;
  /** It takes someone's access away. */
  removes?: boolean;
  done: string;
}

const KINDS: Record<string, string> = {
  probation_dispute: 'Residency dispute',
  moved_out_report: 'Moved-out report',
  removal_vote: 'Household vote',
  owner_objection: 'Owner check stopped',
  sale_recorded: 'Home sold',
  address_watch: 'Address watch',
  postcard_report: 'Postcard reported',
  record_problem: 'Home record',
  floor_plan_sheet: 'Floor-plan sheet',
};

const SIGNALS: Record<string, string> = {
  ACCOUNT_MANY_HOMES: 'This account said it lives at more than 2 homes in 30 days.',
  CMRA_MAILBOX: 'USPS lists the address as a business that rents out mailboxes.',
  PO_BOX: 'The address is a PO box.',
  HOME_LIMIT: '10 or more other people asked to live here in 30 days.',
  MANY_CLAIMANTS: '3 or more people added, claimed or asked to live at this home in 30 days.',
  HOUSEHOLD_CHURN: '3 or more people joined this home and left it again in 30 days.',
  TURNED_AWAY_ELSEWHERE: 'Another household turned this account down in the last 90 days.',
  USPS_VACANT: 'USPS lists the address as vacant.',
  BUSINESS_ADDRESS: 'Address records say this is a business.',
  NEW_ACCOUNT: 'The account was less than 7 days old.',
};

const VERDICTS: Record<string, string> = {
  BUSINESS: 'This address looks like a business.',
  MIXED_USE: 'This address looks like homes and businesses together.',
  UNDELIVERABLE: 'USPS doesn’t deliver to this address.',
  UNVERIFIED_STREET_NUMBER: 'The street number couldn’t be confirmed.',
  LOW_CONFIDENCE: 'The map couldn’t place this address exactly.',
  SERVICE_ERROR: 'The address check didn’t finish.',
  CONFLICT: 'A home saved while address checks were down turned out to be at an address that already has a household.',
};

const ROLES: Record<string, string> = {
  owner: 'Owner', admin: 'Admin', manager: 'Manager', property_manager: 'Manager', member: 'Member', family: 'Member', roommate: 'Member',
  household: 'Member', lease_resident: 'Resident', renter: 'Renter', tenant: 'Renter', restricted_member: 'Restricted member',
  caregiver: 'Caregiver', guest: 'Guest', service_provider: 'Service provider',
};

const words = (code: unknown) => String(code ?? '').replace(/_/g, ' ').toLowerCase();
const sentence = (code: unknown) => { const text = words(code); return text ? `${text[0].toUpperCase()}${text.slice(1)}.` : ''; };
const reasonOf = (c: Case, code: string) => c.reasons.find((r): r is Record<string, any> => typeof r === 'object' && r?.code === code);

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function formatDate(iso?: string | null) {
  // A day with no time is that day here too, not the evening before.
  return iso ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00` : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
}

export function personName(person: Person | null | undefined, fallback = 'Someone') {
  return person?.name || (person?.username ? `@${person.username}` : fallback);
}

export function roleName(role?: string | null) {
  return role ? ROLES[role] || words(role) : '';
}

export function kindLabel(c: Case) {
  return KINDS[c.trigger || ''] || 'Address check';
}

export function addressLine(place: { address?: string | null; address2?: string | null; city?: string | null; state?: string | null; zipcode?: string | null } | null | undefined) {
  if (!place) return '';
  const street = [place.address, place.address2].filter(Boolean).join(', ');
  return [street, place.city, [place.state, place.zipcode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}

/** The place a case is about, for the list. */
export function placeLine(c: Case) {
  if (c.home) return addressLine(c.home);
  if (c.address) return addressLine({ address: c.address.line1, address2: c.address.line2, city: c.address.city, state: c.address.state, zipcode: c.address.zip });
  const first = sheetOf(c)?.sheet?.building?.addresses?.[0];
  return first ? addressLine({ address: first.line1, city: first.city, state: first.state, zipcode: first.zip }) : 'No address on this case';
}

/** How the home is named in a sentence. */
function homeName(c: Case) {
  return c.home?.name || c.home?.address || 'the home';
}

/** How someone's place in a home was established. */
export function proofLine(source?: string | null, at?: string | null) {
  const on = at ? ` on ${formatDate(at)}` : '';
  switch (source) {
    case 'address': return `Proved the address${on}`;
    case 'household': return `Let in by the household${on}, without proof of the address`;
    case 'claim': return `Claimed the home${on}, without proof of the address`;
    case 'probation': return 'On probation: nobody in the household answered their request';
    case 'legacy': return `Verified${on}, before Pantopus kept how`;
    default: return source ? `Verified${on} (${words(source)})` : 'No proof recorded';
  }
}

/** The access the person has now. */
export function accessNow(c: Detail): { text: string; on: boolean } {
  const m = c.membership;
  if (!m) return { text: 'Isn’t in this home on Pantopus.', on: false };
  if (m.verification_status === 'suspended_challenged') return { text: `Access is off because the household said no.${c.trigger === 'probation_dispute' ? ' It stays off until this is decided.' : ''}`, on: false };
  if (!m.is_active || m.verification_status === 'moved_out' || m.verification_status === 'inactive') return { text: 'No longer in this home.', on: false };
  if (m.verification_status === 'verified') return { text: `Has access now (${roleName(m.role_base || m.role) || 'Member'}).`, on: true };
  return { text: 'Asked to join. No access to the household yet.', on: false };
}

export function stillLivesHere(c: Case) {
  return c.trigger === 'moved_out_report' ? reasonOf(c, 'STILL_LIVES_HERE') : undefined;
}

/** A floor-plan sheet's own record: what was sent, and who allowed it. */
export function sheetOf(c: Case): Record<string, any> | undefined {
  return c.trigger === 'floor_plan_sheet' ? c.reasons.find((r): r is Record<string, any> => typeof r === 'object' && r?.kind === 'floor_plan_sheet') : undefined;
}

/** One line for the list: what the case is. */
export function headline(c: Case) {
  const name = personName(c.person);
  switch (c.trigger) {
    case 'probation_dispute': return `${name} proved the address, and the household said no`;
    case 'moved_out_report': return `${personName(c.reporter)} says ${name} moved out`;
    case 'removal_vote': return `The household voted to remove ${name}, who contests it`;
    case 'owner_objection': return `${personName(c.reporter)} objected to ${name} as this home’s owner`;
    case 'sale_recorded': return `This home was sold, and ${name} hasn’t said if they still live here`;
    case 'address_watch': return c.person ? `${name} asked to live here and was flagged` : 'Requests to live here were flagged';
    case 'postcard_report': return `Someone here didn’t ask for ${name}’s postcard`;
    case 'record_problem': return `${name} says something on this home’s record is wrong`;
    case 'floor_plan_sheet': return `${name} sent a building’s floor plans`;
    default: return VERDICTS[c.verdict_status] || sentence(c.verdict_status);
  }
}

function recordLine(r: Record<string, any>): StoryItem {
  switch (r.kind) {
    case 'record_problem':
      return { title: `${r.label || `Something under ${words(r.section)}`} looks wrong to them`, at: r.at, quote: r.note,
        detail: r.shown ? `The record shows: ${r.shown}` : null };
    case 'household_conflict':
      return { title: `The household entered something else for ${words(r.field)}`, at: r.at, detail: `The record shows: ${r.shown ?? 'nothing'}. They entered: ${r.entered ?? 'nothing'}.` };
    case 'floor_plan_no': return { title: `They say plan ${r.plan ?? ''} isn’t their layout`, at: r.at };
    case 'floor_plan_no_undone': return { title: 'They took that answer back', at: r.at };
    default: return { title: sentence(r.kind || r.code) || 'Something was reported', at: r.at, quote: r.note };
  }
}

/** What happened and what each person said, oldest first. */
export function story(c: Detail): StoryItem[] {
  const name = personName(c.person);
  switch (c.trigger) {
    case 'probation_dispute': {
      const items: StoryItem[] = [];
      if (c.request) items.push({ title: `${name} asked to join as ${roleName(c.request.claimed_role || 'member').toLowerCase()}`, at: c.request.created_at });
      if (c.household_answer) {
        items.push({ title: `${personName(c.household_answer.by, 'Someone in the household')} said no for the household`, at: c.household_answer.at,
          quote: c.household_answer.note, detail: c.household_answer.note ? null : 'They gave no reason.' });
      }
      if (c.postcard) {
        items.push({ title: 'Pantopus mailed a postcard with a code', at: c.postcard.requested_at, detail: `To ${addressLine(c.postcard.sent_to) || 'an address that wasn’t recorded'}` });
        if (c.postcard.verified_at) items.push({ title: `${name} entered the code from that postcard`, at: c.postcard.verified_at });
      }
      return items.sort((a, b) => Date.parse(a.at || c.created_at) - Date.parse(b.at || c.created_at));
    }
    case 'moved_out_report': {
      const report = reasonOf(c, 'MOVED_OUT_REPORTED');
      const answer = stillLivesHere(c);
      return [
        { title: `${personName(c.reporter)} says ${name} moved out`, at: c.created_at, quote: report?.note,
          detail: `${report?.note ? '' : 'They added no note. '}How they’re verified: ${lowerFirst(proofLine(report?.reporter_verified_by, report?.reporter_verified_at))}.` },
        answer ? { title: `${name} says they still live there`, at: answer.at, quote: answer.note, detail: answer.note ? null : 'They added no note.' }
          : { title: `${name} hasn’t answered`, detail: `They were told on ${formatDate(c.created_at)}, and can say on the home’s Members page that they still live there.` },
      ];
    }
    case 'removal_vote':
      return [{ title: 'The vote to remove them passed', at: c.created_at,
        detail: `${name} proved the address and contested the vote, so it waits for Pantopus. How anyone voted is never shown.` }];
    case 'owner_objection': {
      const objection = reasonOf(c, 'OWNER_OBJECTED');
      const why: Record<string, string> = { not_the_owner: 'They chose “They don’t own this home”.', dont_know: 'They chose “I don’t know anything about this”.', other: 'They chose “Something else”.' };
      return [
        { title: `${name}’s ID matched the county’s owner of record`, detail: 'Their 7-day wait stopped when this came in. Nothing opened.' },
        { title: `${personName(c.reporter)} objected`, at: objection?.at || c.created_at, quote: objection?.note, detail: why[objection?.reason] || null },
        { title: 'Decide the claim itself in Review claims', detail: 'Closing this case changes nobody’s access. They aren’t told who objected.' },
      ];
    }
    case 'sale_recorded': {
      const asked = reasonOf(c, 'SALE_NOT_ANSWERED');
      return [
        { title: `County records show a sale on ${asked?.sale_date ? formatDate(`${asked.sale_date}T12:00:00Z`) : 'a date that wasn’t recorded'}`, detail: `${name} proved this address before that.` },
        { title: `${name} was asked if they still live here and hasn’t answered`, at: asked?.asked_at, detail: 'Closing this case changes nobody’s access. To end a membership, use a moved-out report.' },
      ];
    }
    case 'address_watch':
      return c.reasons.flatMap((signal) => (typeof signal === 'string' ? [{ title: SIGNALS[signal] || sentence(signal) }] : []));
    case 'postcard_report': {
      const items: StoryItem[] = [{ title: 'Someone at the home scanned a verification postcard and said it wasn’t theirs', at: c.created_at,
        detail: `${name} asked for that postcard. It was canceled, so its code no longer works.` }];
      if (c.proved_at) items.push({ title: `${name} proved this address`, at: c.proved_at });
      return items.sort((a, b) => Date.parse(a.at || c.created_at) - Date.parse(b.at || c.created_at));
    }
    case 'record_problem':
      return c.reasons.map((r) => (typeof r === 'object' ? recordLine(r) : { title: sentence(r) }));
    case 'floor_plan_sheet': {
      const sent = sheetOf(c);
      const permission = sent?.permission || {};
      return [
        { title: `${count(sent?.summary?.plans ?? 0, 'plan')}, with ${count(sent?.summary?.mapped_units ?? 0, 'unit')} named`, at: c.created_at,
          detail: sent?.original ? 'The original file was kept.' : 'No original file was kept.' },
        { title: `Permission from ${permission.granted_by || 'someone who isn’t named'}`, at: permission.granted_at,
          detail: `As ${words(permission.role) || 'not said'}, for ${words(permission.scope) || 'not said'}.` },
      ];
    }
    default:
      return c.reasons.map((r) => ({ title: typeof r === 'string' ? sentence(r) : sentence(r.code || r.kind) }));
  }
}

/** Something that will stop an approval, said before the reviewer tries it. */
export function warning(c: Detail): string | null {
  if (c.trigger !== 'probation_dispute') return null;
  if (!c.postcard) return 'The postcard behind this case can’t be found, so the server won’t let them in on it.';
  if (!c.postcard.matches_home) return 'The postcard went to a different address than the home has now, so the server won’t let them in on it.';
  return null;
}

/** What ending a hold gives back. The same whether a case is closed or a kept hold is lifted later. */
function holdEnds(c: Detail) {
  const name = personName(c.person);
  if (c.trigger === 'postcard_report') {
    return `${name} can use the quick address check at ${homeName(c)} again, and ask for a postcard there. Nobody’s access changes, and nobody is told.`;
  }
  const who = c.person ? `${name}’s request` : 'requests from people new to this home';
  if (c.home_held) return `This hold on ${name} ends, but everyone new to this home is still held, and so are they. Nobody is told.`;
  return `The hold ends: ${who} can go ahead again if the household doesn’t answer. Nobody gets in just because you ended it, and nobody is told. Pantopus checks again then, and may open a new case.`;
}

/** What "It looks wrong" keeps: the hold as it is while the case is open. */
function holdStays(c: Detail) {
  const until = 'It stays until a Pantopus admin lifts it, under “Blocked”. Nobody is told.';
  const name = personName(c.person);
  if (c.trigger === 'postcard_report') {
    const again = c.proved_at && !accessNow(c).on ? ` They proved this address on ${formatDate(c.proved_at)}; this also stops them from proving it by mail again.` : '';
    return `${name} stays blocked at ${homeName(c)}: no quick address check, and no more postcards.${again} Nobody’s access changes. ${until}`;
  }
  if (c.person && accessNow(c).on) return `The hold on ${name} stays, but it doesn’t touch the access they have now. ${until}`;
  return c.person
    ? `${name} stays blocked at ${homeName(c)}: they can’t claim it, and they don’t get in when the household doesn’t answer. They can still ${c.mail_held ? '' : 'prove the address by mail, or '}join if the household says yes. ${until}`
    : `Everyone new to this home stays blocked: they can’t claim it, and they don’t get in when the household doesn’t answer. They can still prove the address by mail, or join if the household says yes. People who already live here aren’t affected. ${until}`;
}

/** The hold an admin kept, and how to end it. */
export function lifting(c: Detail): Decision {
  return { outcome: 'lift', label: 'Lift the block', effect: holdEnds(c), done: 'The block is lifted.' };
}

/** Whether a decided case still holds anyone, for the cases that can. */
export function holdNow(c: Detail): string | null {
  if (c.trigger !== 'address_watch' && c.trigger !== 'postcard_report') return null;
  if (!c.hold_kept) return c.hold_lifted ? null : 'The hold ended with this decision.';
  return c.person ? `${personName(c.person)} is still blocked at ${homeName(c)}.` : 'Everyone new to this home is still blocked.';
}

const RECORD_ONLY = 'Nothing changes for anyone, and nobody is told.';

/** What each decision does. Kept beside what the server does with it (routes/adminAddressReview.js). */
export function decisions(c: Detail): Decision[] {
  const name = personName(c.person);
  const home = homeName(c);
  switch (c.trigger) {
    case 'probation_dispute': {
      const returning = c.membership?.verification_status === 'suspended_challenged';
      const proofAgain = c.mail_held ? 'They can’t prove the address by mail again: a reported postcard holds them here too.'
        : 'They can prove the address by mail again, which opens a new case.';
      return [
        { outcome: 'approved', label: returning ? 'Give their access back' : 'Let them in',
          effect: `${name} ${returning ? 'gets back into' : 'joins'} the household at ${home} right away, as someone who proved the address. They’re told, and so is everyone there who answers requests to join. Nobody else’s access changes.`,
          done: `${name} is in the household.` },
        { outcome: 'rejected', label: 'Keep them out',
          effect: `The household’s no stands and ${name} stays out of ${home}. They’re told that Pantopus kept it. ${proofAgain}`,
          done: `${name} stays out.` },
        { outcome: 'dismissed', label: 'Close without deciding',
          effect: `${name} stays out of ${home}, and nobody is told. ${proofAgain}`,
          done: 'Case closed.' },
      ];
    }
    case 'moved_out_report': {
      const reporter = personName(c.reporter, 'the person who reported it');
      return [
        { outcome: 'approved', label: 'They moved out: end their access', removes: true,
          effect: `${name} loses access to ${home} right away, and any residency letter they have for it stops being valid. They’re told they were removed, not who reported it. ${reporter} is told too. You can’t undo it here: ${name} would have to join the home again.`,
          done: `${name} no longer has access.` },
        { outcome: 'rejected', label: 'They still live there',
          effect: `${name} keeps their access. They and ${reporter} are told. Nobody can report ${name} here again for 30 days.`,
          done: `${name} stays.` },
        { outcome: 'dismissed', label: 'Close without deciding',
          effect: `${name} keeps their access. They and ${reporter} are told that they stay. Someone can report it again right away.`,
          done: `Case closed. ${name} stays.` },
      ];
    }
    case 'removal_vote': return [
      { outcome: 'approved', label: 'Remove them, as the household voted', removes: true,
        effect: `${name} loses access to ${home} right away and is told. You can’t undo it here: they would have to join the home again.`,
        done: 'Decision saved.' },
      { outcome: 'rejected', label: 'They stay',
        effect: `The vote is set aside. ${name} keeps their access and is told.`, done: `${name} stays.` },
      { outcome: 'dismissed', label: 'Close without deciding',
        effect: `The vote is set aside, the same as “They stay”: ${name} keeps their access and is told.`, done: `Case closed. ${name} stays.` },
    ];
    case 'owner_objection': return [
      { outcome: 'approved', label: 'They do own it', effect: `Saves your answer. ${RECORD_ONLY} ${name}’s claim still waits in Review claims: approve it there.`, done: 'Saved.' },
      { outcome: 'rejected', label: 'They don’t own it', effect: `Saves your answer. ${RECORD_ONLY} ${name}’s claim still waits in Review claims: reject it there.`, done: 'Saved.' },
      { outcome: 'dismissed', label: 'Close without deciding', effect: RECORD_ONLY, done: 'Case closed.' },
    ];
    case 'sale_recorded': return [
      { outcome: 'approved', label: 'They still live there', effect: `Saves your answer. ${RECORD_ONLY}`, done: 'Saved.' },
      { outcome: 'rejected', label: 'They moved out', effect: `Saves your answer. ${RECORD_ONLY} ${name} keeps their access until someone at the home reports that they moved out, or a new owner’s claim is approved.`, done: 'Saved.' },
      { outcome: 'dismissed', label: 'Close without deciding', effect: RECORD_ONLY, done: 'Case closed.' },
    ];
    case 'address_watch':
    case 'postcard_report': return [
      { outcome: 'approved', label: 'It looks fine', effect: holdEnds(c), done: 'Case closed. The hold has ended.' },
      { outcome: 'rejected', label: 'It looks wrong', effect: holdStays(c), done: c.person ? `Case closed. ${name} stays blocked.` : 'Case closed. The hold stays.' },
      { outcome: 'dismissed', label: 'Close without deciding', effect: holdEnds(c), done: 'Case closed. The hold has ended.' },
    ];
    case 'record_problem': return [
      { outcome: 'approved', label: 'The record is wrong', effect: `Saves that you agree with them. ${RECORD_ONLY} The home’s page keeps showing what the record says.`, done: 'Saved.' },
      { outcome: 'rejected', label: 'The record is right', effect: `Saves that the record is right. ${RECORD_ONLY}`, done: 'Saved.' },
      { outcome: 'dismissed', label: 'Close without deciding', effect: RECORD_ONLY, done: 'Case closed.' },
    ];
    case 'floor_plan_sheet': return [
      { outcome: 'approved', label: 'Accept the sheet', effect: `Saves that the sheet and its permission are good. ${RECORD_ONLY} Homes in the building show its plans only after a release is built from the sheet.`, done: 'Saved.' },
      { outcome: 'rejected', label: 'Turn it down', effect: `Saves that the sheet can’t be used. ${RECORD_ONLY}`, done: 'Saved.' },
      { outcome: 'dismissed', label: 'Close without deciding', effect: RECORD_ONLY, done: 'Case closed.' },
    ];
    default: return [
      { outcome: 'approved', label: 'The address is fine', effect: `Saves your answer. ${RECORD_ONLY}`, done: 'Saved.' },
      { outcome: 'rejected', label: 'It can’t be a home', effect: `Saves your answer. ${RECORD_ONLY}`, done: 'Saved.' },
      { outcome: 'dismissed', label: 'Close without deciding', effect: RECORD_ONLY, done: 'Case closed.' },
    ];
  }
}

/** How a decided case was decided, in the words of its button. */
export function decidedAs(c: Detail) {
  const outcome = c.hold_kept ? 'rejected' : c.status;
  return decisions(c).find((d) => d.outcome === outcome)?.label || words(outcome);
}
