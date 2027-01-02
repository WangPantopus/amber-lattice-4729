'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import { askingAdult } from '@/lib/askingAdult';
import { usePostUndo } from '@/components/magic-task-v2/PostConfirmation';
import { isRefusal } from '@/components/deals/words';
import { useGigListSession } from '@/hooks/useGigListSession';
import { getAuthToken } from '@pantopus/api';
import { GIG_CATEGORIES } from '@pantopus/ui-utils';
import PriceStep, { EMPTY_PRICE, holdSaid, ownWay, priceFields, priceProblem, priceSaid, usualWay, type GigWay, type PriceChoice } from '@/components/gigs/PriceStep';
import { money } from '@/components/gigs/priceWords';
import { AlreadyPosted, NotConfirmed, askPosted, formOf, mustAsk, newForm, sameAgain, type FormTry, type Found, type Known } from '@/components/gigs/PostedOnce';
import LocationPicker, { type SelectedLocation } from '@/components/LocationPicker';
import { toast } from '@/components/ui/toast-store';
import { TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { useDealAgent, useGigScope, useNegotiation } from '@/lib/takenCareOf';
import { useMe } from '@/lib/me';
import { draftStamp, dropDraft, handOver, noteOnDraft, readDraft, saveDraft } from '@/components/deals/drafts';
import JobIncludes, { NO_TAPS, useJobIncludes, type JobTaps } from '@/components/deals/JobIncludes';
import { DraftInstructions, HandleItCard, asItIs, draftLines, termsFor, untilProblem, type DraftTerms } from '@/components/deals/Instructions';
import { draftSubject, levelOf } from '@/components/deals/negotiate';
import ReviewTask, { DraftOffer, StartingCard, alsoPublic, mayReplaceDraft, useStartAfterPosting, type PublicTask } from '@/components/deals/ReviewTask';
import { compareUntil, endOf, fromField, lengthText, momentText, timeField, toField, whenText } from '@/components/deals/times';
import type {
  ScheduleType,
  MagicDraftResponse,
  MagicTaskDraft,
  MagicPostResponse,
  SmartTemplate,
  TaskArchetype,
} from '@pantopus/types';

// V2 creation modules
import ArchetypeChips from '@/components/gig-v2-create/ArchetypeChips';
import CareModule, { isCareCategory, type CareData } from '@/components/gig-v2-create/CareModule';
import DeliveryModule, { isDeliveryCategory, type DeliveryData } from '@/components/gig-v2-create/DeliveryModule';
import EventModule, { type EventData } from '@/components/gig-v2-create/EventModule';
import LogisticsModule, { type LogisticsData } from '@/components/gig-v2-create/LogisticsModule';
import ProServicesModule, { isProCategory, type ProServicesData } from '@/components/gig-v2-create/ProServicesModule';
import RemoteModule, { type RemoteData } from '@/components/gig-v2-create/RemoteModule';
import UrgentModule, { type UrgentData } from '@/components/gig-v2-create/UrgentModule';
import BusinessesMayAnswer from '@/components/gigs/BusinessesMayAnswer';

// ─── Constants ───────────────────────────────────────────────────────

const SCHEDULE_OPTIONS: { value: ScheduleType; label: string; icon: string }[] = [
  { value: 'asap', label: 'Now', icon: '⚡' },
  { value: 'today', label: 'Today', icon: '📅' },
  { value: 'scheduled', label: 'Schedule', icon: '🗓️' },
  { value: 'flexible', label: 'Flexible', icon: '🤷' },
];

const ALL_CATEGORIES = ['General', ...GIG_CATEGORIES];

// ─── Undo Toast ──────────────────────────────────────────────────────

function UndoToast({
  gig,
  sentAt,
  instructions,
  isCurrent,
  onUndone,
  stay = false,
  next = null,
}: {
  gig: MagicPostResponse['gig'];
  sentAt: number;
  instructions: React.ReactNode;
  isCurrent: () => boolean;
  onUndone: () => void;
  /** Something here still waits for the poster: the task doesn't open by itself. */
  stay?: boolean;
  /** Opens in the place of the task, once "Undo" is over. */
  next?: string | null;
}) {
  const router = useRouter();
  const gigId = gig.id;
  const { undo, busy, seconds, available, uncertain, handleUndo } = usePostUndo({
    gig, sentAt,
    onUndone: () => { if (isCurrent()) onUndone(); },
    onClose: () => { if (isCurrent()) router.replace('/app/my-gigs'); },
  });
  // Notify the poster that the task was received only after the deadline passes.
  const phase = undo === 'idle' && !available ? 'notifying' : 'waiting';

  useEffect(() => {
    if (phase !== 'notifying' || stay) return;
    const t = setTimeout(() => router.push(next ?? `/app/gigs-v2/${gigId}`), 2000);
    return () => clearTimeout(t);
  }, [phase, gigId, router, stay, next]);

  return (
    <>
      {undo === 'idle' && instructions}
      <div className="fixed bottom-[var(--fab-lift,0px)] left-0 right-0 z-50">
        <div className="mx-auto max-w-xl bg-gray-900 rounded-t-xl px-6 pt-4 pb-6 shadow-2xl text-white">
          {uncertain ? (
            <div role="alert">
              <p>{undo === 'refused' ? 'Undo isn’t available.' : 'We couldn’t confirm Undo.'} Check My tasks before posting again.</p>
              <button type="button" className="mt-2 font-semibold text-blue-300" onClick={() => router.push('/app/my-gigs')}>Go to My tasks</button>
            </div>
          ) : available ? (
            <>
              <div className="flex items-center justify-between mb-3">
                <span className="font-semibold" role="timer">{seconds} {seconds === 1 ? 'second' : 'seconds'} left to undo</span>
                <button type="button" onClick={() => { if (isCurrent()) void handleUndo(); }} className="px-4 py-1.5 text-sm font-semibold text-blue-400 bg-gray-800 rounded-lg hover:bg-gray-700">
                  Undo
                </button>
              </div>
              <div className="h-1 bg-gray-700 rounded-full overflow-hidden">
                <div className="h-full bg-blue-400 rounded-full transition-[width] duration-75" style={{ width: `${seconds * 10}%` }} />
              </div>
              <p className="mt-2 text-sm text-gray-300">Leaving this page won’t undo your post.</p>
            </>
          ) : (
            <p role="status" className="font-semibold text-center">{busy ? 'Undoing your post…' : 'Task received'}</p>
          )}
        </div>
      </div>
    </>
  );
}

// ─── Main Content ────────────────────────────────────────────────────

type Screen = 'composer' | 'posted' | 'unknown' | 'already';

/** What "Save draft" keeps, on this device alone. */
interface QuickDraft extends Partial<FormTry> {
  text: string; scheduleType: ScheduleType; scheduledDate: string; until: string; choice: PriceChoice; location: SelectedLocation | null;
  response: MagicDraftResponse | null; category: string; archetype: TaskArchetype | null; modules: Record<string, unknown>; taps: JobTaps; terms: DraftTerms | null;
}
const DRAFT = 'task.quick';

function QuickComposerContent() {
  const router = useRouter();

  // ── Auth check ──
  useEffect(() => {
    if (!getAuthToken()) router.push('/login');
  }, [router]);

  // ── Screen state ──
  const [screen, setScreen] = useState<Screen>('composer');

  // ── Composer fields ──
  const [text, setText] = useState('');
  // The words of a request that found nobody ("Post a task" in DispatchPicker), once.
  useEffect(() => {
    try {
      const words = sessionStorage.getItem('task_words');
      sessionStorage.removeItem('task_words');
      if (words) setText(words);
    } catch { /* storage refused: starts empty */ }
  }, []);
  const [scheduleType, setScheduleType] = useState<ScheduleType>('asap');
  const [scheduledDate, setScheduledDate] = useState('');
  const [choice, setChoice] = useState<PriceChoice>(EMPTY_PRICE);
  // Need now starts when someone accepts it, so it and a later time put each other back.
  const whenBefore = useRef<ScheduleType | null>(null);
  // What they chose by hand stays: "Go" and another kind of job only fill in what is still empty.
  const pickedWay = useRef<GigWay | null>(null);
  const pickedCategory = useRef(false);
  const choosePrice = (next: PriceChoice) => {
    if (next.way !== choice.way || next.price !== choice.price) pickedWay.current = next.way;
    if (next.way === 'need_now' && choice.way !== 'need_now') { whenBefore.current = scheduleType; setScheduleType('asap'); }
    // Need now was only looked at: the day they had chosen comes back.
    if (next.way !== 'need_now' && choice.way === 'need_now' && whenBefore.current) { setScheduleType(whenBefore.current); whenBefore.current = null; }
    setChoice(next);
  };
  const chooseWhen = (when: ScheduleType) => {
    whenBefore.current = null;
    setScheduleType(when);
    if (when !== 'asap') {
      if (pickedWay.current === 'need_now') pickedWay.current = null;
      setChoice((now) => (now.way === 'need_now' ? { ...now, way: 'set_price' } : now));
    }
  };
  const chooseCategory = (next: string) => {
    setDraftCategory(next);
    if (!pickedWay.current) setChoice((now) => (now.way === 'need_now' ? now : { ...now, way: usualWay(next) }));
  };
  const [selectedLocation, setSelectedLocation] = useState<SelectedLocation | null>(null);

  // ── Templates ──
  const [templates, setTemplates] = useState<SmartTemplate[]>([]);

  useEffect(() => {
    api.magicTask.getTemplateLibrary()
      .then(res => setTemplates(res.templates || []))
      .catch(() => {});
  }, []);

  // ── What the job includes, and the poster's instructions (`gig_scope`, `deal_agent`) ──
  const scope = useGigScope().on;
  const dealsOn = useDealAgent().on;
  const negotiation = useNegotiation().on;
  const me = useMe({ enabled: scope }).data?.id ?? null;
  const [until, setUntil] = useState('');
  const [taps, setTaps] = useState<JobTaps>(NO_TAPS);
  const [terms, setTerms] = useState<DraftTerms | null>(null);
  const [sheet, setSheet] = useState<'instructions' | 'review' | null>(null);
  const [offered, setOffered] = useState<{ savedAt: number; data: QuickDraft } | null>(null);
  const pickedWhen = useRef(false);
  const { starting: latestStart, start } = useStartAfterPosting();
  /** When the draft this page holds was saved. */
  const knownDraft = useRef<number | null>(null);
  const form = useRef<FormTry | null>(null);
  const thisForm = () => (form.current ??= newForm());
  /** Written into its draft before it goes out, so that the draft can be posted later as the same task. */
  const noteTry = (tried: boolean, known = thisForm().known) => {
    form.current = { ...thisForm(), tried, known };
    if (me && knownDraft.current !== null) noteOnDraft<QuickDraft>(DRAFT, me, knownDraft.current, form.current);
  };
  /** Of a form whose answer never came: what the server said when it was asked. */
  const [known, setKnown] = useState<Known | undefined>();
  const [before, setBefore] = useState<Found | null>(null);
  useEffect(() => { if (scope && me) setOffered(readDraft<QuickDraft>(DRAFT, me)); }, [scope, me]);

  // ── Archetype & module state ──
  const [archetypeOverride, setArchetypeOverride] = useState<TaskArchetype | null>(null);
  const [deliveryData, setDeliveryData] = useState<DeliveryData>({
    pickupAddress: '', pickupNotes: '', dropoffAddress: '', dropoffNotes: '',
    deliveryProofRequired: false, items: [],
  });
  const [proServicesData, setProServicesData] = useState<ProServicesData>({
    requiresLicense: false, licenseType: '', requiresInsurance: false,
    scopeDescription: '', depositRequired: false, depositAmount: '',
  });
  const [careData, setCareData] = useState<CareData>({
    careType: 'child', agesOrDetails: '', count: 1, specialNeeds: '',
    languagePreference: '', preferredHelperId: null, emergencyNotes: '',
  });
  const [logisticsData, setLogisticsData] = useState<LogisticsData>({
    workerCount: 1, vehicleNeeded: false, vehicleType: '', toolsNeeded: [],
    accessInstructions: '', petsOnProperty: false, stairsInfo: 'none', heavyLifting: false,
  });
  const [remoteData, setRemoteData] = useState<RemoteData>({
    deliverableType: 'document', fileFormat: '', revisionCount: 1,
    timezone: '', meetingRequired: false, dueDate: null,
  });
  const [eventData, setEventData] = useState<EventData>({
    eventType: 'party', guestCount: null, shiftStart: null, shiftEnd: null,
    dressCode: '', roleType: 'general', venueDetails: '',
  });
  const [urgentData, setUrgentData] = useState<UrgentData>({
    responseWindowMinutes: 15, fulfillmentMode: 'come_here',
    shareLocationDuringTask: false, roadsideVehicleNotes: '',
  });

  // ── Draft state ──
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [draftResponse, setDraftResponse] = useState<MagicDraftResponse | null>(null);
  const [draftCategory, setDraftCategory] = useState('');
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);

  // ── Post state ──
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState('');
  const [postResult, setPostResult] = useState<(MagicPostResponse & { sentAt: number }) | null>(null);
  const sending = useRef(false);
  const session = useGigListSession();

  // ── Handlers ──

  const handleGo = async () => {
    if (!text.trim()) return;
    setDrafting(true);
    setDraftError('');
    try {
      const response = await api.magicTask.getMagicDraft({
        text: text.trim(),
        context: {
          locationMode:
            selectedLocation?.mode === 'address' || selectedLocation?.mode === 'custom'
              ? 'address'
            : selectedLocation?.mode || 'home',
          ...(choice.way !== 'quotes' && Number(choice.price) > 0 ? { budget: Number(choice.price) } : {}),
        },
      });
      setDraftResponse(response);
      if (!pickedCategory.current) chooseCategory(response.draft.category || '');
      // The time their words name, until they choose one.
      const named = scope && !pickedWhen.current && pickedWay.current !== 'need_now' && response.draft.schedule_type === 'scheduled' ? response.draft.time_window_start : null;
      if (named && new Date(named) > new Date()) {
        chooseWhen('scheduled');
        setScheduledDate(toField(named));
        setUntil(response.draft.time_window_end ? timeField(response.draft.time_window_end) : '');
      }
    } catch (err: any) {
      setDraftError(err?.message || 'Something went wrong. Try again.');
    } finally {
      setDrafting(false);
    }
  };

  // ── Derived module visibility (matches mobile logic) ──
  const inferredArchetype = (draftResponse?.draft?.task_archetype || 'general') as TaskArchetype;
  const activeArchetype = archetypeOverride || inferredArchetype;
  const showDelivery = activeArchetype === 'delivery_errand' || (!archetypeOverride && isDeliveryCategory(draftCategory));
  const showProServices = activeArchetype === 'pro_service_quote' || (!archetypeOverride && isProCategory(draftCategory));
  const showCare = activeArchetype === 'care_task' || (!archetypeOverride && isCareCategory(draftCategory));
  const showLogistics = activeArchetype === 'home_service' || activeArchetype === 'pro_service_quote' || activeArchetype === 'event_shift';
  const showRemote = activeArchetype === 'remote_task';
  const showEvent = activeArchetype === 'event_shift';
  const showUrgent = choice.way === 'need_now';

  // ── What the task says, and what only the poster sees ──
  const startsAt = scheduleType === 'scheduled' ? fromField(scheduledDate) : null;
  const endsAt = scope ? endOf(startsAt, until) : null;
  const job = useJobIncludes({ on: scope && !!draftResponse, category: draftCategory, text: `${text}\n${draftResponse?.draft.title ?? ''}\n${draftResponse?.draft.description ?? ''}`, taps, onTaps: setTaps });
  const compareAt = compareUntil(startsAt, endsAt);
  const canHandle = dealsOn && choice.way !== 'need_now';
  // Only where helpers name a price is there anything to negotiate.
  const negotiable = negotiation && choice.way === 'quotes';
  const handled = canHandle && terms ? asItIs(terms, negotiable) : null;
  const mine = canHandle ? (handled ? draftLines(handled, job.asked, compareAt) : null) : undefined;
  const modules = { deliveryData, proServicesData, careData, logisticsData, remoteData, eventData, urgentData };
  const asDraft = (): QuickDraft => ({ text, scheduleType, scheduledDate, until, choice, location: selectedLocation, response: draftResponse, category: draftCategory, archetype: archetypeOverride, modules, taps, terms, ...thisForm() });
  const keepDraft = async () => {
    // One that isn't opened here, or that another tab saved since, isn't replaced without a word.
    if (me && draftStamp(DRAFT, me) !== knownDraft.current && draftStamp(DRAFT, me) !== null && !(await mayReplaceDraft())) return;
    const kept = !!me && saveDraft<QuickDraft>(DRAFT, me, asDraft());
    if (!kept) { toast.error('This browser couldn’t keep the draft.'); return; }
    knownDraft.current = me ? draftStamp(DRAFT, me) : null;
    setSheet(null);
    setOffered(null);
    toast.success(thisForm().tried ? 'Draft saved on this device.' : 'Draft saved on this device. Nothing is posted.');
  };
  /** No answer came. The form stays here, and as a draft unless another one is kept there. */
  const notConfirmed = () => {
    if (scope && me && draftStamp(DRAFT, me) === knownDraft.current && saveDraft<QuickDraft>(DRAFT, me, asDraft())) knownDraft.current = draftStamp(DRAFT, me);
    sending.current = false;
    setPosting(false);
    setKnown(thisForm().known);
    setScreen('unknown');
  };
  /** It is there already: the draft goes, and its instructions are given only if it has none. */
  const alreadyThere = (found: Found) => {
    sending.current = false;
    setPosting(false);
    setBefore(found);
    setSheet(null);
    setScreen('already');
    if (scope && me && knownDraft.current !== null && draftStamp(DRAFT, me) === knownDraft.current) dropDraft(DRAFT);
    if (canHandle && terms && found.gig.status === 'open') void start(found.gig.id, termsFor(asItIs(terms, negotiable), job.asked, compareAt), true);
  };
  /** Right after a lost answer, and on "Check again". True: it isn't there, and may go out with the same id. */
  const settle = async (): Promise<boolean> => {
    sending.current = true;
    setPosting(true);
    const answer = await askPosted(thisForm());
    if (!session.isCurrent()) return false;
    noteTry(true, answer.known);
    if (answer.found) { alreadyThere(answer.found); return false; }
    notConfirmed();
    return answer.known === 'safe';
  };
  const openDraft = (draft: QuickDraft) => {
    form.current = formOf(draft, thisForm());
    pickedWhen.current = true;
    pickedWay.current = ownWay(draft.choice, draft.category);
    pickedCategory.current = !!draft.category && draft.category !== draft.response?.draft.category;
    setText(draft.text); setScheduleType(draft.scheduleType); setScheduledDate(draft.scheduledDate); setUntil(draft.until); setChoice(draft.choice); setSelectedLocation(draft.location);
    setDraftResponse(draft.response); setDraftCategory(draft.category); setArchetypeOverride(draft.archetype); setTaps(draft.taps); setTerms(draft.terms);
    const kept = draft.modules as typeof modules;
    setDeliveryData(kept.deliveryData); setProServicesData(kept.proServicesData); setCareData(kept.careData); setLogisticsData(kept.logisticsData);
    setRemoteData(kept.remoteData); setEventData(kept.eventData); setUrgentData(kept.urgentData);
    setOffered(null);
    // Whether it was posted isn't known: that comes before its words.
    if (thisForm().tried && !sameAgain(thisForm())) { setKnown(thisForm().known); setScreen('unknown'); }
  };
  const missing = (): string | null => (activeArchetype !== 'remote_task' && !selectedLocation?.address ? 'Please select a location before posting.'
    // One that may be posted already goes out again although its day has passed: the server knows.
    : scope && scheduleType === 'scheduled' && (!startsAt || (startsAt <= new Date() && !sameAgain(thisForm()))) ? 'Choose a day and time that hasn’t passed.' : priceProblem(choice) ?? (canHandle && !sameAgain(thisForm()) ? untilProblem(terms, startsAt) : null));
  const review = () => { const problem = missing(); setPostError(problem ?? ''); if (!problem) setSheet('review'); };
  const publicTask: PublicTask | null = draftResponse ? {
    title: draftResponse.draft.title, words: draftResponse.draft.description,
    line: [whenText(startsAt, endsAt) ?? { asap: 'As soon as possible', today: 'Today', flexible: 'Any day', scheduled: '' }[scheduleType], lengthText(choice.hours), activeArchetype === 'remote_task' ? 'online' : 'your area'].filter(Boolean).join(' · '),
    price: priceSaid(choice, draftCategory), hold: holdSaid(choice), includes: job.shown && !job.failed ? job.rows : null, more: alsoPublic({ category: draftCategory, tags: draftResponse.draft.tags, policy: draftResponse.draft.cancellation_policy ?? 'standard', urgent: choice.way === 'need_now' }),
  } : null;

  const handlePost = async () => {
    if (!draftResponse || sending.current || !session.isCurrent()) return;
    const draft = draftResponse.draft;

    const locationOptional = activeArchetype === 'remote_task';
    if (!locationOptional && !selectedLocation?.address) {
      setPostError('Please select a location before posting.');
      setScreen('composer');
      return;
    }
    const problem = priceProblem(choice);
    if (problem) { setPostError(problem); setScreen('composer'); return; }
    if (mustAsk(thisForm()) && !(await settle())) return;
    const priced = priceFields(choice);

    sending.current = true;
    let sentAt = 0;
    const triedBefore = thisForm().tried;
    setPosting(true);
    setPostError('');
    try {
      // Merge user's overrides (schedule, price, category) into the AI draft
      const mergedDraft: Record<string, any> = {
        ...draft,
        category: draftCategory,
        schedule_type: scheduleType,
        ...(scheduleType === 'scheduled' && scheduledDate
          ? { time_window_start: new Date(scheduledDate).toISOString() }
          : {}),
        ...(scope ? { time_window_start: startsAt?.toISOString() ?? null, time_window_end: endsAt?.toISOString() ?? null, ...(job.requirements ? { requirements: job.requirements } : {}) } : {}),
        pay_type: priced.pay_type,
        hourly_rate: undefined,
        budget_fixed: priced.price || undefined,
        budget_range: undefined,
        estimated_hours: choice.hours ?? undefined,
      };

      // Override archetype if user selected one
      if (archetypeOverride) {
        mergedDraft.task_archetype = archetypeOverride;
      }

      // Merge engagement-mode module data
      if (showDelivery) {
        mergedDraft.pickup_address = deliveryData.pickupAddress || null;
        mergedDraft.pickup_notes = deliveryData.pickupNotes || null;
        mergedDraft.dropoff_address = deliveryData.dropoffAddress || null;
        mergedDraft.dropoff_notes = deliveryData.dropoffNotes || null;
        mergedDraft.delivery_proof_required = deliveryData.deliveryProofRequired;
        if (deliveryData.items.length > 0) mergedDraft.items = deliveryData.items;
      }
      if (showProServices) {
        mergedDraft.requires_license = proServicesData.requiresLicense;
        mergedDraft.license_type = proServicesData.licenseType || null;
        mergedDraft.requires_insurance = proServicesData.requiresInsurance;
        mergedDraft.scope_description = proServicesData.scopeDescription || null;
        mergedDraft.deposit_required = proServicesData.depositRequired;
        mergedDraft.deposit_amount = proServicesData.depositAmount ? parseFloat(proServicesData.depositAmount) : null;
      }
      if (showCare) mergedDraft.care_details = careData;
      if (showLogistics) mergedDraft.logistics_details = logisticsData;
      if (showRemote) mergedDraft.remote_details = remoteData;
      if (showEvent) mergedDraft.event_details = eventData;
      if (showUrgent) {
        mergedDraft.starts_asap = true;
        mergedDraft.response_window_minutes = urgentData.responseWindowMinutes;
        mergedDraft.urgent_details = urgentData;
        mergedDraft.is_urgent = true;
      }

      const post = () => api.magicTask.magicPost({
        client_request_id: thisForm().requestId,
        text,
        draft: mergedDraft as any,
        location: selectedLocation ? {
          mode: selectedLocation.mode === 'custom' ? 'custom' : selectedLocation.mode,
          latitude: selectedLocation.latitude,
          longitude: selectedLocation.longitude,
          address: selectedLocation.address,
          city: selectedLocation.city,
          state: selectedLocation.state,
          zip: selectedLocation.zip,
          homeId: selectedLocation.homeId,
          place_id: selectedLocation.place_id,
        } : undefined,
        ...(showRemote ? { task_format: 'remote' as const } : {}),
        source_flow: 'magic',
        engagement_mode: priced.engagement_mode,
        ...('hold_payment_method_id' in priced ? { hold_payment_method_id: priced.hold_payment_method_id } : {}),
        ai_confidence: draftResponse.confidence,
      });
      const result = await askingAdult(() => {
        // An age confirmation may come before the actual request.
        if (!session.isCurrent()) throw new Error('Your sign-in changed.');
        sentAt = Date.now();
        noteTry(true);
        return post();
      });
      if (!session.isCurrent()) return;
      if (typeof result?.gig?.id !== 'string' || !result.gig.id.trim()) {
        await settle();
        return;
      }
      if (result.already_posted) { alreadyThere({ gig: result.gig, already_posted: result.already_posted }); return; }
      setPostResult({ ...result, sentAt });
      setScreen('posted');
      if (scope) {
        setSheet(null);
        if (me && knownDraft.current !== null && draftStamp(DRAFT, me) === knownDraft.current) dropDraft(DRAFT);
      }
      if (canHandle && terms) void start(result.gig.id, termsFor(asItIs(terms, negotiable), job.asked, compareAt));
    } catch (err: any) {
      if (!session.isCurrent()) return;
      if (sentAt && !isRefusal(err)) {
        await settle();
        return;
      }
      if (sentAt) noteTry(triedBefore);
      sending.current = false;
      setScreen('composer');
      setPostError(err?.message || 'Failed to post task. Please try again.');
      setPosting(false);
    }
  };

  const handleEditDetails = () => {
    if (!draftResponse) return;
    const draft = draftResponse.draft;
    const prefill = JSON.stringify({
      title: draft.title,
      description: draft.description,
      price: choice.price,
      way: choice.way,
      estimated_duration: choice.hours ?? null,
      category: draftCategory,
      tags: draft.tags?.join(',') || '',
      // What only they see never stands in the address: it waits in this tab.
      ...(scope && me ? { handover: handOver(me, { taps, terms, from: startsAt ? scheduledDate : '', until, form: thisForm() }) } : {}),
      ...(selectedLocation ? {
        latitude: selectedLocation.latitude,
        longitude: selectedLocation.longitude,
        address: selectedLocation.address,
        city: selectedLocation.city || null,
        state: selectedLocation.state || null,
        zip: selectedLocation.zip || null,
        mode: selectedLocation.mode,
        homeId: selectedLocation.homeId || null,
        place_id: selectedLocation.place_id || null,
      } : {}),
    });
    router.push(`/app/gigs/new?prefill=${encodeURIComponent(prefill)}`);
  };

  const handleTemplateSelect = (t: SmartTemplate) => {
    if (t.template.title) setText(t.template.title);
    if (t.template.schedule_type) chooseWhen(t.template.schedule_type);
  };

  const handleUndone = useCallback(() => {
    // Keep the poster’s words, price and time here for editing. Never repost on their behalf.
    sending.current = false;
    form.current = { ...thisForm(), tried: false };
    setPostResult(null);
    setPosting(false);
    setScreen('composer');
    toast.success('Task removed. You can edit the draft here.');
  }, []);

  const draft = draftResponse?.draft;
  const payLabel = choice.way === 'quotes' ? 'Get quotes'
    : `${Number(choice.price) > 0 ? money(choice.price) : 'No price yet'}${choice.way === 'need_now' ? ' · Need now' : ''}`;
  const scheduleLabel = draft
    ? SCHEDULE_OPTIONS.find(s => s.value === scheduleType)
    : null;

  if (!session.retired && screen === 'unknown') {
    return (
      <div className="mx-auto max-w-md px-4 py-8">
        <NotConfirmed known={known} busy={posting} onAgain={() => { void handlePost(); }} onCheck={() => { void settle(); }} onBack={scope ? () => { setSheet(null); setScreen('composer'); } : undefined} onMine={() => router.push('/app/my-gigs')} />
      </div>
    );
  }

  if (session.retired) {
    return (
      <div className="mx-auto max-w-md px-4 py-8 text-app-text">
        <p role="alert">Your sign-in changed. Check My tasks before posting again.</p>
        <button type="button" className={TEXT_BUTTON} onClick={() => router.push('/app/my-gigs')}>Go to My tasks</button>
      </div>
    );
  }

  // ── It was posted before ──
  if (screen === 'already' && before) {
    const starting = latestStart?.gigId === before.gig.id ? latestStart : null;
    return (
      <div className="mx-auto max-w-md space-y-3 px-4 py-8">
        <AlreadyPosted gigId={before.gig.id} said={before.already_posted} />
        {starting ? <StartingCard starting={starting} category={draftCategory} asked={job.asked} onRetry={() => { void start(starting.gigId, starting.terms, true); }} onOpenTask={() => router.push(`/app/gigs-v2/${starting.gigId}`)} /> : null}
      </div>
    );
  }

  // ── Posted screen ──
  if (screen === 'posted' && postResult) {
    const starting = latestStart?.gigId === postResult.gig.id ? latestStart : null;
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <UndoToast
          gig={postResult.gig}
          sentAt={postResult.sentAt}
          instructions={starting ? (
            <div className="w-full max-w-md px-4"><StartingCard starting={starting} category={draftCategory} asked={job.asked} onRetry={() => { void start(starting.gigId, starting.terms); }} onOpenTask={() => router.push(`/app/gigs-v2/${starting.gigId}`)} /></div>
          ) : null}
          isCurrent={session.isCurrent}
          onUndone={handleUndone}
          stay={starting?.state === 'failed' || starting?.state === 'working'}
          next={starting?.gigId === postResult.gig.id ? starting.next : null}
        />
      </div>
    );
  }

  // ── Composer + Preview ──
  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-app-text">Quick Post</h1>
        <p className="text-app-text-secondary text-sm mt-1">
          Describe what you need in one sentence — AI handles the rest
        </p>
      </div>

      <div className="flex flex-col lg:flex-row gap-8">
        {/* ── Left: Composer (~60%) ── */}
        <div className="flex-1 lg:max-w-[60%] space-y-5">
          {scope && offered ? (
            <DraftOffer title={offered.data.response?.draft.title || offered.data.text.slice(0, 80)} savedAt={offered.savedAt} tried={offered.data.tried} onOpen={() => { knownDraft.current = offered.savedAt; openDraft(offered.data); }}
              onDelete={() => { dropDraft(DRAFT); setOffered(null); }} />
          ) : null}
          {/* Template chips */}
          {templates.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {templates.map(t => (
                <button
                  key={t.id}
                  onClick={() => handleTemplateSelect(t)}
                  className="px-3 py-1.5 text-sm rounded-full border border-app-border hover:border-primary-400 hover:bg-primary-50 transition-colors"
                >
                  {t.icon} {t.label}
                </button>
              ))}
            </div>
          )}

          {/* Magic text input */}
          <div className="relative">
            <textarea
              value={text}
              onChange={e => setText(e.target.value)}
              disabled={drafting}
              placeholder="e.g. I need someone to help me move a couch this Saturday…"
              rows={4}
              className="w-full rounded-xl border border-app-border bg-app-surface text-app-text px-4 py-3 text-base resize-none focus:ring-2 focus:ring-primary-400 focus:border-transparent disabled:opacity-60 placeholder:text-app-text-muted"
            />
            <div className="absolute top-3 right-3 text-primary-400">
              <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                <path d="M10 2L12.09 8.26L18.18 8.97L13.54 13.14L14.81 19.02L10 16.27L5.19 19.02L6.46 13.14L1.82 8.97L7.91 8.26L10 2Z" />
              </svg>
            </div>
          </div>

          {/* When chips */}
          <div>
            <label className="block text-sm font-medium text-app-text-secondary mb-2">When</label>
            <div className="flex flex-wrap gap-2">
              {SCHEDULE_OPTIONS.map(opt => (
                <button
                  key={opt.value}
                  onClick={() => { pickedWhen.current = true; chooseWhen(opt.value); }}
                  className={`px-4 py-2 rounded-full text-sm font-medium transition-colors ${
                    scheduleType === opt.value
                      ? 'bg-primary-600 text-white'
                      : 'bg-app-surface-sunken text-app-text-strong hover:bg-app-hover'
                  }`}
                >
                  {opt.icon} {opt.label}
                </button>
              ))}
            </div>
            {scheduleType === 'scheduled' && (
              <input
                type="datetime-local"
                aria-label="Day and time"
                value={scheduledDate}
                onChange={e => { pickedWhen.current = true; setScheduledDate(e.target.value); }}
                className="mt-2 rounded-lg border border-app-border bg-app-surface text-app-text px-3 py-2 text-sm"
              />
            )}
            {scope && scheduleType === 'scheduled' && (
              <label className="ml-2 mt-2 inline-flex items-center gap-2 text-sm text-app-text-secondary">
                until
                <input type="time" value={until} onChange={(e) => { pickedWhen.current = true; setUntil(e.target.value); }}
                  className="rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm text-app-text" data-testid="gig.until" />
              </label>
            )}
          </div>

          {/* Where */}
          <div>
            <label className="block text-sm font-medium text-app-text-secondary mb-2">Where</label>
            <LocationPicker value={selectedLocation} onChange={setSelectedLocation} />
          </div>

          <JobIncludes job={job} />

          <PriceStep value={choice} onChange={choosePrice} category={draftCategory} scope={scope}
            latitude={selectedLocation?.latitude} longitude={selectedLocation?.longitude} />

          {canHandle && (
            <HandleItCard onPress={() => setSheet('instructions')} line={handled ? `${levelOf(handled.level).title}. Compare until ${momentText(fromField(handled.until ?? '') ?? compareAt).replace(' · ', ' at ')}. You’ll pick and pay.` : undefined} />
          )}

          {/* Archetype selection (after draft ready) */}
          {draftResponse && (
            <ArchetypeChips
              inferredArchetype={inferredArchetype}
              selectedArchetype={archetypeOverride}
              onSelect={setArchetypeOverride}
            />
          )}

          {/* Engagement-mode-specific modules (progressive disclosure) */}
          {draftResponse && (
            <div className="space-y-4">
              {showDelivery && (
                <DeliveryModule category={draftCategory} data={deliveryData} onChange={setDeliveryData} />
              )}
              {showProServices && (
                <ProServicesModule category={draftCategory} data={proServicesData} onChange={setProServicesData} />
              )}
              {showCare && (
                <CareModule category={draftCategory} data={careData} onChange={setCareData} />
              )}
              {showLogistics && (
                <LogisticsModule data={logisticsData} onChange={setLogisticsData} />
              )}
              {showRemote && (
                <RemoteModule data={remoteData} onChange={setRemoteData} />
              )}
              {showEvent && (
                <EventModule data={eventData} onChange={setEventData} />
              )}
              {showUrgent && (
                <UrgentModule data={urgentData} onChange={setUrgentData} />
              )}
            </div>
          )}

          {/* Go button */}
          <button
            onClick={handleGo}
            disabled={!text.trim() || drafting}
            className="w-full flex items-center justify-center gap-2 bg-primary-600 text-white py-3.5 rounded-xl font-semibold text-lg hover:bg-primary-700 disabled:opacity-40 transition-colors"
          >
            {drafting ? (
              <span className="flex items-center gap-2">
                <span className="animate-spin inline-block h-5 w-5 border-2 border-white border-t-transparent rounded-full" />
                Drafting…
              </span>
            ) : (
              <>
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M10 2L12.09 8.26L18.18 8.97L13.54 13.14L14.81 19.02L10 16.27L5.19 19.02L6.46 13.14L1.82 8.97L7.91 8.26L10 2Z" />
                </svg>
                Go
              </>
            )}
          </button>

          {draftError && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
              {draftError}
            </div>
          )}
        </div>

        {/* ── Right: Live Preview (~40%) ── */}
        <div className="lg:w-[40%] lg:min-w-[340px]">
          {draft ? (
            <div className="sticky top-8 space-y-4">
              <div className="bg-app-surface border border-app-border rounded-2xl p-6 shadow-sm">
                <h3 className="text-xs font-semibold text-app-text-muted uppercase tracking-wide mb-3">Preview</h3>

                <h2 className="text-xl font-bold text-app-text mb-2">{draft.title}</h2>
                <p className="text-sm text-app-text-secondary leading-relaxed mb-4 line-clamp-4">{draft.description}</p>

                {/* Chips */}
                <div className="flex flex-wrap gap-2 mb-3">
                  {/* Category chip — clickable */}
                  <div className="relative">
                    <button
                      onClick={() => setShowCategoryPicker(!showCategoryPicker)}
                      className="px-3 py-1 rounded-full text-sm font-medium border border-primary-500 text-primary-600 hover:bg-primary-50"
                    >
                      {draftCategory || 'Category'}
                    </button>
                    {showCategoryPicker && (
                      <div className="absolute top-full left-0 mt-1 bg-app-surface border border-app-border rounded-lg shadow-lg z-10 max-h-48 overflow-y-auto w-48">
                        {ALL_CATEGORIES.map(cat => (
                          <button
                            key={cat}
                            onClick={() => {
                              pickedCategory.current = true;
                              chooseCategory(cat);
                              setShowCategoryPicker(false);
                            }}
                            className={`block w-full text-left px-3 py-2 text-sm hover:bg-app-hover ${
                              cat === draftCategory ? 'font-semibold text-primary-600' : 'text-app-text-strong'
                            }`}
                          >
                            {cat}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {scheduleLabel && (
                    <span className="px-3 py-1 rounded-full text-sm font-medium bg-app-surface-sunken text-app-text-strong">
                      {scheduleLabel.icon} {scheduleLabel.label}
                    </span>
                  )}

                  <span className="px-3 py-1 rounded-full text-sm font-medium bg-app-surface-sunken text-app-text-strong">
                    {scope && (choice.way === 'quotes' || Number(choice.price) > 0) ? priceSaid(choice, draftCategory) : payLabel}
                  </span>
                </div>

                {/* Privacy note */}
                <div className="flex items-center gap-1.5 pt-3 border-t border-app-border-subtle text-xs text-app-text-secondary">
                  <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z" clipRule="evenodd" />
                  </svg>
                  Exact address shared after someone is accepted
                </div>
              </div>

              {postError && (
                <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
                  {postError}
                </div>
              )}

              {!scope && <BusinessesMayAnswer />}

              {/* CTAs */}
              {scope ? (
                <div className="space-y-1">
                  <button type="button" onClick={review} className="w-full bg-primary-600 text-white py-3.5 rounded-xl font-semibold text-lg hover:bg-primary-700 transition-colors" data-testid="gig.review">Review task</button>
                  <button type="button" onClick={() => { void keepDraft(); }} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="gig.saveDraft">Save draft</button>
                </div>
              ) : <button
                onClick={handlePost}
                disabled={posting}
                className="w-full bg-primary-600 text-white py-3.5 rounded-xl font-semibold text-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
              >
                {posting ? (
                  <span className="flex items-center justify-center gap-2">
                    <span className="animate-spin inline-block h-5 w-5 border-2 border-white border-t-transparent rounded-full" />
                    Posting…
                  </span>
                ) : (
                  'Post'
                )}
              </button>}

              <button
                onClick={handleEditDetails}
                className="w-full py-3 rounded-xl font-semibold text-primary-600 border border-primary-500 hover:bg-primary-50 transition-colors"
              >
                Edit details
              </button>
            </div>
          ) : (
            <div className="sticky top-8 bg-app-surface-raised border border-dashed border-app-border-strong rounded-2xl p-8 text-center">
              <div className="text-4xl mb-3">✨</div>
              <p className="text-app-text-secondary text-sm">
                Type what you need and tap <strong>Go</strong> — your draft will appear here
              </p>
            </div>
          )}
        </div>
      </div>
      {scope && publicTask ? (
        <ReviewTask open={sheet === 'review'} onClose={() => setSheet(null)} task={publicTask} mine={mine} level={handled?.level} onPost={() => { void handlePost(); }} onSaveDraft={() => { void keepDraft(); }} posting={posting} failure={sheet === 'review' ? postError || null : null} />
      ) : null}
      {canHandle ? (
        <DraftInstructions goal={{ title: publicTask?.title || 'Your task', line: publicTask?.line }} negotiable={negotiable} task={draftSubject({ category: draftCategory, requirements: job.requirements, hours: choice.hours, from: startsAt, to: endsAt, place: selectedLocation })} open={sheet === 'instructions'} onClose={() => setSheet(null)} value={terms} onUse={(next) => { setTerms(next); setSheet(null); }} onManual={() => { setTerms(null); setSheet(null); }}
          asked={job.asked} until={compareAt} latest={startsAt ?? null} />
      ) : null}
    </div>
  );
}

// ─── Page Export ──────────────────────────────────────────────────────

export default function QuickComposerPage() {
  return (
    <Suspense>
      <QuickComposerContent />
    </Suspense>
  );
}
