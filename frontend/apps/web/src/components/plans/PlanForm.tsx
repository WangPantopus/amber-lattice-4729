'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { PLAN_WORDS, useAskBeforeLeaving } from '@/lib/unsaved';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { chatItems, homes, plans } from '@pantopus/api';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';
import { primaryHomeOf } from '@/lib/householdCopyRules';
import { buttonClass, detailPath, fieldClass, plansPath, usePlansArea } from './PlansWorkspace';
import PlanExtraFields, { readExtras } from './PlanExtraFields';
import PlanPreview, { PlanReviewActions, type DealQuote } from './PlanPreview';
import PlanKindFields, { readKindDetails } from './PlanKindFields';
import PlanPublicPlace from './PlanPublicPlace';
import PlanScheduleFields, { readRepeat, readTimes } from './PlanScheduleFields';
import { QUICK_STARTS, nextTime as nextUsual, timesOf, type QuickStart } from './quickStarts';
import PlanBusinessFields, { readBusinessFields } from './PlanBusinessFields';
import { startPlanFromMoment, useMomentPlanSeed, type MomentPlanSeed } from '@/components/reinvented/plan/WantToCome';
import { clearPendingPlan, readPendingPlan, type PendingPlanDraft } from './pendingPlan';
import { askAboutTable } from '@/components/tableRequests/moves';
import { askedStart } from '@/components/planMessages/planChange';
import { changeOf, lookAfter, Unsure } from './lostChange';

const newer: plans.Kind[] = ['food_drinks', 'game_night', 'outdoors', 'something_else'];
const onlineKinds: plans.Kind[] = [
  'watch_party',
  'walk_coffee',
  'study_group',
  'game_night',
  'something_else',
  'food_drinks',
];
type PlaceMode = plans.MeetingPlace['kind'] | 'keep';
type Changes = Parameters<typeof plans.edit>[1];
const inputLabel = 'block text-sm font-medium';

type Draft = plans.NewPlan | plans.NewBusinessPlan;
/** The home as its host knows it, for the preview only they see: its name and its address. */
function homeWords(from: { id: string; name?: string | null; address?: string | null }[], id: string) {
  const home = from.find((h) => h.id === id);
  return home ? [home.name, home.address].filter(Boolean).join(', ') : undefined;
}

export default function PlanForm({
  initial,
  againId,
  samePeople,
  fromMoment,
  draftId,
  agreedId,
}: {
  initial?: plans.Detail;
  againId?: string;
  samePeople?: boolean;
  /** Pulse, reinvented "Want to come?" (CONTRACT 6g): the author's own Moment the plan starts from. Unset: today's form. */
  fromMoment?: string;
  /** Signed-out /plans builder draft id (Track G3). */
  draftId?: string;
  /** "Make it a plan" on a time two people agreed on in their chat: the message it stands in. */
  agreedId?: string;
}) {
  const [webDraft] = useState<PendingPlanDraft | null>(() => readPendingPlan(draftId));
  const seed = useMomentPlanSeed(fromMoment);
  const agreed = useQuery({
    queryKey: ['plans', 'agreed', agreedId],
    queryFn: () => chatItems.getAgreedTime(agreedId!),
    enabled: !!agreedId,
    gcTime: 0,
    retry: false,
  });
  const again = useQuery({
    queryKey: ['plans', 'again', againId],
    queryFn: () => plans.detail(againId!),
    enabled: !!againId,
    gcTime: 0,
    retry: false,
  });
  const [occasion, setOccasion] = useState<plans.Occasion>();
  const [quick, setQuick] = useState<QuickStart>();
  const [previewing, setPreviewing] = useState(false);
  const occasionFlag = useFeatureFlag('plans_occasions');
  const privateFlag = useFeatureFlag('plans_private');
  const kindsFlag = useFeatureFlag('plans_kinds');
  const [hostId, setHostId] = useState(initial?.business?.user_id || '');
  const choices = useQuery({
    queryKey: ['plans', 'host-as'],
    queryFn: plans.hostAs,
    enabled: !initial || !!initial.business,
  });
  const business = choices.data?.businesses.find((item) => item.user_id === hostId);
  const occasions = useQuery({
    queryKey: ['plans', 'occasions'],
    queryFn: plans.occasions,
    enabled: !initial && !hostId && !againId && occasionFlag && kindsFlag && privateFlag,
    retry: false,
  });
  if (fromMoment && !seed.data) {
    return <p role="status">{seed.isPending ? 'Loading your Moment…' : 'This Moment can’t start a plan.'}</p>;
  }
  if (agreedId && !agreed.data) {
    if (agreed.isPending || agreed.isFetching) return <p role="status">Loading the time you agreed on…</p>;
    // Only the server's own no ends it; without a connection it can be tried again.
    if ((agreed.error as { statusCode?: number } | null)?.statusCode === 404) return <p role="status">This time can’t be made into a plan any more.</p>;
    return (
      <p role="status">
        Couldn’t load the time you agreed on.{' '}
        <button type="button" onClick={() => void agreed.refetch()} className="font-semibold text-primary-700">Try again</button>
      </p>
    );
  }
  if (agreed.data?.plan_id) {
    return (
      <p role="status">
        {agreed.data.can_open === false ? `${agreed.data.with.name} already made a plan for this time. You can open it once they invite you.`
          : <>This time already has a plan. <Link href={detailPath(agreed.data.plan_id)} className="font-semibold text-primary-700">Open the plan</Link></>}
      </p>
    );
  }
  if (
    againId &&
    (!again.data || again.data.viewer.role !== 'host' || again.data.state !== 'ended' || again.data.business)
  ) {
    return (
      <p role="status">
        {again.isPending ? 'Loading your past plan…' : 'This plan is unavailable to host again.'}
      </p>
    );
  }
  return (
    <>
      <div hidden={previewing}>
      {!initial && !fromMoment && !agreedId && !!choices.data?.businesses.length && (
        <label className="mb-4 block text-sm font-medium">
          Host as
          <select className={fieldClass} value={hostId} onChange={(e) => setHostId(e.target.value)}>
            <option value="">Myself</option>
            {choices.data.businesses.map((item) => (
              <option key={item.user_id} value={item.user_id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {choices.isError && (
        <button className="mb-3 text-sm text-primary-700" onClick={() => void choices.refetch()}>
          Retry business hosting options
        </button>
      )}
      {!initial && !hostId && !againId && !fromMoment && !agreedId && !!occasions.data?.occasions.length && (
        <label className={inputLabel}>
          Coming up
          <select
            className={fieldClass}
            value={occasion?.key || ''}
            onChange={(e) => { setQuick(undefined); setOccasion(occasions.data.occasions.find((o) => o.key === e.target.value)); }}
          >
            <option value="">Choose an occasion (optional)</option>
            {occasions.data.occasions.map((o) => (
              <option key={o.key} value={o.key}>
                {o.text}
              </option>
            ))}
          </select>
        </label>
      )}
      {!initial && !hostId && !againId && !fromMoment && !agreedId && !webDraft && (
        <div className="mb-4 mt-4 first:mt-0">
          <p id="plan-quick-title" className="text-sm font-medium">Start with</p>
          <ul className="mt-1.5 flex flex-wrap gap-2" aria-labelledby="plan-quick-title">
            {QUICK_STARTS.filter((q) => kindsFlag || !newer.includes(q.kind)).map((q) => (
              <li key={q.label}>
                <button
                  type="button"
                  aria-pressed={quick === q}
                  data-testid={`plan-quick-${q.kind}`}
                  onClick={() => { setOccasion(undefined); setQuick(quick === q ? undefined : q); }}
                  className={`min-h-[40px] rounded-full border px-4 text-sm font-semibold transition ${
                    quick === q ? 'border-primary-600 bg-primary-600 text-white' : 'border-app bg-surface text-app hover:bg-surface-raised'
                  }`}
                >
                  {q.label}
                </button>
              </li>
            ))}
          </ul>
          {quick && <p role="status" className="mt-2 text-sm text-app-secondary">Filled in below. Change what you like, then choose where to meet.</p>}
        </div>
      )}
      </div>
      <PlanEditor
        key={hostId || againId || occasion?.key || quick?.label || webDraft?.id || 'personal'}
        quick={hostId || occasion ? undefined : quick}
        initial={initial}
        business={business}
        again={again.data}
        samePeople={samePeople}
        occasion={hostId ? undefined : occasion}
        fromMoment={seed.data}
        agreed={agreed.data}
        webDraft={webDraft}
        onPreview={setPreviewing}
      />
    </>
  );
}

function PlanEditor({
  initial: current,
  business,
  again,
  samePeople,
  occasion,
  fromMoment,
  agreed,
  webDraft,
  quick,
  onPreview,
}: {
  initial?: plans.Detail;
  business?: plans.BusinessHost;
  again?: plans.Detail;
  samePeople?: boolean;
  occasion?: plans.Occasion;
  fromMoment?: MomentPlanSeed;
  agreed?: chatItems.AgreedTime;
  webDraft?: PendingPlanDraft | null;
  /** One of "Start with": filled in until the person changes it. */
  quick?: QuickStart;
  /** Told while the preview stands there: what is above the form goes with the form. */
  onPreview: (shown: boolean) => void;
}) {
  const [initial] = useState(current);
  const defaults = initial ?? again;
  const [preview, setPreview] = useState<Draft>();
  useEffect(() => {
    onPreview(!!preview);
    return () => onPreview(false);
  }, [preview, onPreview]);
  const [dealEdit, setDealEdit] = useState<{ changes: Changes; quote: DealQuote }>();
  const query = useSearchParams();
  const gameId = query.get('game');
  // "Change the plan" from what Pantopus suggested (contract 15, 4.1): the better time, already filled in, and as long as
  // the plan was. Nothing changes until it is saved.
  const [askedTime] = useState(() => {
    const start = initial?.starts_at && initial.ends_at && !initial.dates ? askedStart(query) : null;
    return start === null ? null : { starts_at: start, ends_at: new Date(Date.parse(start) + Date.parse(initial!.ends_at!) - Date.parse(initial!.starts_at!)).toISOString() };
  });
  const isBusiness = !!business || !!initial?.business;
  const router = useRouter();
  const client = useQueryClient();
  const { gps, refreshGPS } = usePlansArea();
  const more = useFeatureFlag('plans_kinds');
  const playdates = useFeatureFlag('plans_playdates');
  const privatePlans = useFeatureFlag('plans_private');
  const online = useFeatureFlag('plans_online');
  const guestAnswers = useFeatureFlag('plans_guest_answers');
  const datePolls = useFeatureFlag('plans_find_date');
  const repeats = useFeatureFlag('plans_repeat');
  const [kind, setKind] = useState<plans.Kind>(
    defaults?.kind || occasion?.kind || quick?.kind || webDraft?.kind || business?.kinds[0]?.kind || (gameId ? 'watch_party' : 'walk_coffee'),
  );
  // Who a draft or a past plan was for never waits for the switch, which is still loading on a first visit: an
  // invite-only one must not open as a public one, and who a plan is for can't change once it's posted.
  const [audience, setAudience] = useState(
    initial?.audience || again?.audience || (privatePlans && occasion?.fills.audience) || (privatePlans && agreed ? 'invited' as const : undefined) || (privatePlans && quick?.audience) || webDraft?.audience || 'nearby',
  );
  // "Find another place first" (contract 15, 6.5) opens at the list of places.
  const [anotherPlace] = useState(() => !!initial && !initial.business && query.get('place') === '1');
  const meeting = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (!anotherPlace) return;
    meeting.current?.scrollIntoView({ block: 'start' });
    meeting.current?.querySelector('select')?.focus({ preventScroll: true });
  }, [anotherPlace]);
  const [placeMode, setPlaceMode] = useState<PlaceMode>(
    anotherPlace ? 'public' : initial ? 'keep' : again?.place_kind || occasion?.fills.place_kind || (webDraft?.atHome ? 'home' : 'public'),
  );
  const [offerDates, setOfferDates] = useState(!!initial?.dates || Boolean(webDraft?.offerDates));
  const poll =
    !!initial?.dates ||
    (!initial && audience === 'invited' && kind !== 'playdate' && datePolls && offerDates);
  const atHome = kind === 'watch_party' || kind === 'walk_coffee' || newer.includes(kind);
  const onlineAllowed = online && onlineKinds.includes(kind);
  const effectivePlace: PlaceMode =
    (placeMode === 'home' && !atHome) || (placeMode === 'online' && !onlineAllowed) ? 'public' : placeMode;
  const effectiveKind = effectivePlace === 'keep' ? initial?.place_kind : effectivePlace;
  const preset = occasion?.kind === kind ? occasion : undefined;
  const startingDetails =
    defaults?.kind === kind
      ? defaults.details
      : (preset?.details ?? (quick?.kind === kind ? quick.details : webDraft?.kind === kind ? webDraft.details : undefined));
  const [quickTime] = useState(() =>
    agreed ? timesOf(new Date(agreed.starts_at), 60)
      : quick ? timesOf(nextUsual(quick.weekday, quick.hour, quick.minute), quick.minutes) : webDraft?.time);
  const [nextTime] = useState(() => {
    if (!again?.starts_at || !again.ends_at) return undefined;
    const start = new Date(again.starts_at),
      end = new Date(again.ends_at);
    const week = 7 * 86400_000;
    const weeks = Math.max(1, Math.ceil((Date.now() - start.getTime() + 1) / week));
    return {
      starts_at: new Date(start.getTime() + weeks * week).toISOString(),
      ends_at: new Date(end.getTime() + weeks * week).toISOString(),
    };
  });
  const dirty = useRef(new Set<string>(askedTime ? ['times'] : []));
  const [error, setError] = useState('');
  // Something typed and not posted or saved: leaving asks first.
  const [touched, setTouched] = useState(false);
  const myHomes = useQuery({
    queryKey: ['plans', 'host-homes'],
    queryFn: homes.getMyHomes,
    enabled: effectivePlace === 'home',
    gcTime: 0,
  });
  const hostHomes = (myHomes.data?.homes || []).filter((h) => h.location && h.can_host !== false && h.access_kind !== 'verification');
  // The home they live in, as on the phones, not one they rent out.
  const lives = myHomes.data ? primaryHomeOf(myHomes.data)?.id : undefined;
  const livesAt = hostHomes.find((h) => h.id === lives) ?? (hostHomes.length === 1 ? hostHomes[0] : undefined);
  const save = useMutation({
    mutationFn: async (input: { changes: Changes } | { check: Changes } | { create: plans.NewPlan | plans.NewBusinessPlan }) => {
      if ('check' in input) return lookAfter(initial!, input.check);
      if ('create' in input && 'host_as' in input.create) return plans.create(input.create);
      if ('create' in input && agreed) {
        // The other may have made it while this form was open: one time, one plan. PlanForm then says so.
        const now = await chatItems.getAgreedTime(agreed.id).catch(() => null);
        if (now?.plan_id) {
          client.setQueryData(['plans', 'agreed', agreed.id], now);
          throw new Error('This time already has a plan.');
        }
      }
      if ('changes' in input && isBusiness) return changeOf(initial!, input.changes, () => plans.edit(initial!.id, input.changes));
      const needsLocation =
        'create' in input
          ? 'audience' in input.create && input.create.audience === 'nearby'
          : !!input.changes.place && initial?.audience === 'nearby';
      const fix =
        needsLocation && (!gps || Date.now() - Date.parse(gps.timestamp) > 240_000)
          ? await refreshGPS()
          : gps;
      if ('create' in input && fromMoment && !('host_as' in input.create))
        return startPlanFromMoment(fromMoment.id, { ...input.create, gps: fix ?? undefined });
      if ('create' in input) {
        const plan = await plans.create({ ...input.create, gps: fix ?? undefined });
        if (!agreed) return plan;
        // The card in the chat leads to the plan from now on, for both. If that isn't kept, the plan stands all the same.
        const kept = await chatItems.setAgreedPlan(agreed.id, plan.id).catch(() => null);
        if (!kept?.plan_id || kept.plan_id === plan.id) return plan;
        // Both posted at the same moment: one time, one plan. The other's came first, so this one is taken back.
        if (!(await plans.cancel(plan.id, '').then(() => true, () => false))) return plan;
        client.setQueryData(['plans', 'agreed', agreed.id], kept);
        throw new Error('This time already has a plan.');
      }
      return changeOf(initial!, input.changes, () => plans.edit(initial!.id, { ...input.changes, gps: fix ?? undefined }));
    },
    onSuccess: async (plan) => {
      if (webDraft?.id) clearPendingPlan(webDraft.id);
      await client.invalidateQueries({ queryKey: ['plans'] });
      if (initial) void askAboutTable(client, plan.table_question);
      router.replace(
        detailPath(plan.id) +
          (again && samePeople ? '?peopleFrom=' + encodeURIComponent(again.id) + '#invitations'
            : agreed ? '?agreed=' + encodeURIComponent(agreed.id) + '#invitations' : ''),
      );
    },
  });
  useAskBeforeLeaving(touched && !save.isSuccess, PLAN_WORDS);
  /** Until it is known what came of the last change, that is the only thing to find out. */
  const unsure = save.error instanceof Unsure ? save.error.changes : null;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (save.isPending) return;
    if (unsure) { save.mutate({ check: unsure }); return; }
    const data = new FormData(e.currentTarget);
    const value = (key: string) => String(data.get(key) || '').trim();
    setError('');
    try {
      const times = readTimes(data);
      const repeat = readRepeat(data);
      if (repeat?.weekdays && !repeat.weekdays.length) throw new Error('Choose the days it repeats on.');
      const details = readKindDetails(
        kind,
        data,
        startingDetails,
      );
      let place: plans.MeetingPlace | undefined;
      if (!isBusiness && effectivePlace === 'public') {
        if (!value('latitude') || !value('longitude'))
          throw new Error('Choose the meeting point on the map or use your current location.');
        place = {
          kind: 'public',
          name: value('placeName'),
          address: value('placeAddress'),
          place_id: value('placeId') || undefined,
          latitude: Number(value('latitude')),
          longitude: Number(value('longitude')),
        };
      } else if (effectivePlace === 'home') place = { kind: 'home', home_id: value('home') };
      else if (effectivePlace === 'online') place = { kind: 'online', link: value('link') };
      const title = value('title'),
        about = value('about'),
        spots = Number(value('spots')),
        guest_note = value('note');
      const guests_can_invite = data.has('friend'),
        kids_welcome = data.has('kidsWelcome');
      const auto_rules = isBusiness
        ? data.get('admission') === 'open' || data.has('price')
          ? ['open']
          : []
        : data.getAll('rule').map(String);
      const extras =
        audience === 'invited' && !isBusiness && kind !== 'playdate'
          ? readExtras(data, initial, dirty.current)
          : {};
      const businessFields = isBusiness ? readBusinessFields(data, initial, dirty.current) : {};
      if (business && !initial) {
        setPreview({
          ...businessFields,
          host_as: { business_user_id: business.user_id },
          business_location_id: value('businessLocation'),
          label: value('label'),
          kind,
          title,
          about,
          spots,
          details,
          guest_note,
          auto_rules,
          join_requirement: 'located',
          ...times[0],
        });
      } else if (!initial && place) {
        setPreview({
          kind,
          audience,
          title,
          about,
          spots,
          details,
          guest_note,
          place,
          ...times[0],
          date_options: poll ? times : undefined,
          repeat,
          guests_can_invite,
          kids_welcome,
          auto_rules,
          occasion: preset?.key,
          hosted_again_from: again?.id,
          ...extras,
        });
      } else if (initial) {
        const changes: Changes = { ...businessFields, ...extras };
        if (title !== initial.title) changes.title = title;
        if (about !== (initial.about || '')) changes.about = about;
        if (spots !== initial.spots) changes.spots = spots;
        if (guest_note !== (initial.place?.note || '')) changes.guest_note = guest_note;
        if (dirty.current.has('details')) changes.details = details;
        if (place) changes.place = place;
        if (poll && dirty.current.has('times')) changes.date_options = times;
        if (!poll && (dirty.current.has('times') || dirty.current.has('gameSelection'))) {
          if (Date.parse(times[0].starts_at) !== Date.parse(initial.starts_at || ''))
            changes.starts_at = times[0].starts_at;
          if (Date.parse(times[0].ends_at) !== Date.parse(initial.ends_at || ''))
            changes.ends_at = times[0].ends_at;
        }
        if (repeat !== undefined && (repeat || initial.repeat)) changes.repeat = repeat;
        if (dirty.current.has('friend')) changes.guests_can_invite = guests_can_invite;
        if (dirty.current.has('kidsWelcome')) changes.kids_welcome = kids_welcome;
        if (dirty.current.has('rule') || dirty.current.has('admission')) changes.auto_rules = auto_rules;
        const moved =
          changes.place ||
          changes.business_location_id ||
          (changes.starts_at &&
            Math.abs(Date.parse(changes.starts_at) - Date.parse(initial.starts_at || '')) > 30 * 60_000);
        if (
          initial.going_count &&
          moved &&
          !window.confirm('Save these changes and ask guests to confirm they’re still coming?')
        )
          return;
        if (initial.business && changes.deal) {
          setDealEdit({
            changes,
            quote: {
              host_as: { business_user_id: initial.business.user_id },
              deal: changes.deal,
              spots,
              starts_at: times[0].starts_at,
              price_cents: data.has('price')
                ? Math.round(Number(data.get('priceAmount')) * 100)
                : changes.price_cents === undefined
                  ? initial.price?.cents
                  : null,
              pay_here: changes.pay_here ?? !!initial.pay_here,
            },
          });
        } else save.mutate({ changes });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check the plan details and try again.');
    }
  }
  return (
    <div className="space-y-4">
      <Link
        href={initial ? detailPath(initial.id) : plansPath}
        className="inline-flex items-center gap-2 text-sm font-medium text-primary-700"
      >
        <ArrowLeft size={16} />
        {initial ? 'Back to plan' : 'All plans'}
      </Link>
      <h2 className="text-2xl font-bold">{initial ? 'Edit plan' : 'Host a plan'}</h2>
      <form
        hidden={!!preview || !!dealEdit}
        className="space-y-5"
        onSubmit={submit}
        onChange={(e) => {
          const field = e.target;
          if (
            field instanceof HTMLInputElement ||
            field instanceof HTMLSelectElement ||
            field instanceof HTMLTextAreaElement
          )
            dirty.current.add(field.name);
          setTouched(true);
        }}
      >
        {!initial && (
          <label className={inputLabel}>
            Kind of plan
            <select
              className={fieldClass}
              value={kind}
              onChange={(e) => setKind(e.target.value as plans.Kind)}
            >
              {business
                ? business.kinds.map((k) => (
                    <option key={k.kind} value={k.kind}>
                      {k.name}
                    </option>
                  ))
                : (Object.keys(plans.kindNames) as plans.Kind[])
                    .filter((k) => (k !== 'playdate' || playdates) && (!newer.includes(k) || more))
                    .map((k) => (
                      <option key={k} value={k}>
                        {plans.kindNames[k]}
                      </option>
                    ))}
            </select>
          </label>
        )}
        {!initial && !isBusiness && (privatePlans || audience === 'invited') && (
          <label className={inputLabel}>
            Who can see this plan?
            <select
              className={fieldClass}
              value={audience}
              onChange={(e) => setAudience(e.target.value as typeof audience)}
            >
              <option value="nearby">People nearby</option>
              <option value="invited">Only people I invite</option>
            </select>
          </label>
        )}
        <label className={inputLabel}>
          Plan title
          <input
            className={fieldClass}
            name="title"
            maxLength={80}
            defaultValue={defaults?.title || fromMoment?.title || agreed?.title || occasion?.fills.title || quick?.title || webDraft?.title}
            required
          />
        </label>
        <div key={kind} className="space-y-3" onChange={() => dirty.current.add('details')}>
          <PlanKindFields
            kind={kind}
            details={startingDetails}
          />
        </div>
        <label className={inputLabel}>
          About the plan (optional)
          <textarea
            className={fieldClass}
            name="about"
            maxLength={500}
            defaultValue={
              defaults?.about
              || (webDraft?.bringItems?.length
                ? `Bring list ideas: ${webDraft.bringItems.join(', ')}`
                : undefined)
            }
          />
        </label>
        {!initial && !isBusiness && datePolls && audience === 'invited' && kind !== 'playdate' && (
          <label className="block">
            <input type="checkbox" checked={offerDates} onChange={(e) => setOfferDates(e.target.checked)} />{' '}
            Find a date together
          </label>
        )}
        {webDraft?.whenHint && !webDraft.offerDates && (
          <p className="text-sm text-app-secondary">Your draft says “{webDraft.whenHint}”. Choose the date and time below.</p>
        )}
        <PlanScheduleFields
          initial={initial}
          asked={askedTime}
          suggested={
            nextTime ??
            (preset?.fills.starts_at &&
            preset.fills.ends_at &&
            Date.parse(preset.fills.starts_at) > Date.now()
              ? { starts_at: preset.fills.starts_at, ends_at: preset.fills.ends_at }
              : quickTime)
          }
          poll={poll}
          canRepeat={!isBusiness && repeats}
          onTimesChange={() => dirty.current.add('times')}
        />
        <label className={inputLabel}>
          {kind === 'playdate' ? 'Spots for families' : 'Spots for guests'}
          <input
            className={fieldClass}
            type="number"
            name="spots"
            min="1"
            max={business?.limits.spots_max ?? (audience === 'invited' && guestAnswers ? 100 : 30)}
            defaultValue={defaults?.spots ?? preset?.fills.spots ?? quick?.spots ?? 4}
            required
          />
        </label>
        {!isBusiness && kind !== 'playdate' && guestAnswers && (
          <label className="block">
            <input
              type="checkbox"
              name="kidsWelcome"
              defaultChecked={defaults?.kids_welcome ?? preset?.fills.kids_welcome}
            />{' '}
            Kids welcome
          </label>
        )}
        {audience === 'invited' && (
          <label className="block">
            <input type="checkbox" name="friend" defaultChecked={defaults?.guests_can_invite} /> Guests can
            invite a friend
          </label>
        )}
        {audience === 'invited' && !isBusiness && kind !== 'playdate' && (
          <PlanExtraFields
            initial={initial}
            kind={kind}
            starter={preset?.fills.bring}
            touch={(key) => dirty.current.add(key)}
          />
        )}
        <fieldset ref={meeting} className="scroll-mt-20 space-y-3 border-t border-app pt-4">
          <legend className="font-semibold">Meeting details</legend>
          {isBusiness ? (
            <PlanBusinessFields key={kind} business={business} kind={kind} initial={initial} />
          ) : (
            <>
              <label className={inputLabel}>
                Where are you meeting?
                <select
                  className={fieldClass}
                  value={effectivePlace}
                  onChange={(e) => setPlaceMode(e.target.value as PlaceMode)}
                >
                  {initial && <option value="keep">Keep current meeting place</option>}
                  <option value="public">At a public place</option>
                  {atHome && <option value="home">At my home</option>}
                  {onlineAllowed && <option value="online">Online</option>}
                </select>
              </label>
              {effectivePlace === 'keep' && (
                <p className="text-sm text-app-secondary">
                  {initial?.place?.name || initial?.place?.link_host || initial?.area.label}
                </p>
              )}
              {effectivePlace === 'public' && (
                <PlanPublicPlace
                  kind={kind}
                  previous={again?.place_kind === 'public' ? again.place : (fromMoment?.place as plans.Detail['place'] | undefined)}
                />
              )}
              {effectivePlace === 'online' && (
                <label className={inputLabel}>
                  Meeting link
                  <input
                    className={fieldClass}
                    type="url"
                    name="link"
                    placeholder="https://"
                    maxLength={300}
                    defaultValue={defaults?.place?.link ?? ''}
                    required
                  />
                  <span className="text-xs text-app-muted">Only confirmed guests see the link.</span>
                </label>
              )}
              {effectivePlace === 'home' && (
                <label className={inputLabel}>
                  Your home
                  {/* Drawn again once the homes are in, with the one they live in chosen. */}
                  <select key={hostHomes.length} className={fieldClass} name="home" defaultValue={livesAt?.id ?? ''} required>
                    <option value="">Choose your home</option>
                    {hostHomes.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name || h.address || h.city}
                      </option>
                    ))}
                  </select>
                  {myHomes.isSuccess && !hostHomes.length ? (
                    <span role="status" className="text-sm text-app-secondary">
                      {myHomes.data?.homes.length
                        ? 'You can host at home once your own is confirmed and on the map. Choose “At a public place” above.'
                        : <>You don’t have a home on Pantopus yet. Choose “At a public place” above, or <Link href="/app/homes/new" className="font-semibold text-primary-600 hover:underline">add your home</Link> and come back to this plan.</>}
                    </span>
                  ) : (
                    <span className="text-xs text-app-muted">Guests see the address after they’re in.</span>
                  )}
                </label>
              )}
            </>
          )}
          <label className={inputLabel}>
            Note for approved guests (optional)
            <textarea
              className={fieldClass}
              name="note"
              maxLength={500}
              defaultValue={defaults?.place?.note ?? ''}
            />
          </label>
        </fieldset>
        {!isBusiness && audience === 'nearby' && kind !== 'playdate' && (
          <fieldset className="space-y-2 border-t border-app pt-4">
            <legend className="font-semibold">Joining this plan</legend>
            <p className="text-sm">You approve requests. Who can join automatically?</p>
            {Object.entries({
              hosted_before: 'People I’ve hosted',
              ...(effectiveKind !== 'home' ? { verified: 'People with a verified address' } : {}),
              ...(effectiveKind === 'public' && ['walk_coffee', 'pickup_game'].includes(kind)
                ? { anyone_nearby: 'Anyone nearby' }
                : {}),
            }).map(([v, l]) => (
              <label key={v} className="block text-sm">
                <input
                  type="checkbox"
                  name="rule"
                  value={v}
                  defaultChecked={defaults?.auto_rules?.includes(v)}
                />{' '}
                {l}
              </label>
            ))}
          </fieldset>
        )}
        {(error || save.isError) && (
          <p role="alert" className="text-sm text-red-700">
            {error || save.error?.message}
          </p>
        )}
        <button className={buttonClass} disabled={save.isPending || save.isSuccess}>
          {save.isPending ? (save.variables && 'check' in save.variables ? 'Checking…' : 'Saving…') : unsure ? 'Check again' : initial ? 'Save changes' : 'Preview plan'}
        </button>
      </form>
      {dealEdit && (
        <section className="space-y-3 rounded-xl border border-app p-4">
          <h3 className="text-lg font-semibold">Review your deal</h3>
          <PlanReviewActions
            label={unsure ? 'Check again' : 'Save changes'}
            quote={dealEdit.quote}
            saving={save.isPending || save.isSuccess}
            error={save.error?.message}
            onBack={() => {
              save.reset();
              setDealEdit(undefined);
            }}
            onPost={() => save.mutate(unsure ? { check: unsure } : { changes: dealEdit.changes })}
          />
        </section>
      )}
      {preview && (
        <PlanPreview
          draft={preview}
          business={business}
          home={'place' in preview && preview.place.kind === 'home' ? homeWords(hostHomes, preview.place.home_id) : undefined}
          saving={save.isPending || save.isSuccess}
          error={save.error?.message}
          onBack={() => {
            save.reset();
            setPreview(undefined);
          }}
          onPost={() => save.mutate({ create: preview })}
        />
      )}
    </div>
  );
}
