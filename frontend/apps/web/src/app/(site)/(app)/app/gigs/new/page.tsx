'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Image from 'next/image';
import Link from 'next/link';
import * as api from '@pantopus/api';
import { askingAdult } from '@/lib/askingAdult';
import { getAuthToken } from '@pantopus/api';
import { GIG_CATEGORIES } from '@pantopus/ui-utils';
import { buildGigShareUrl } from '@pantopus/utils';
import LocationPicker, { type SelectedLocation } from '@/components/LocationPicker';
import FileUpload from '@/components/FileUpload';
import BusinessesMayAnswer from '@/components/gigs/BusinessesMayAnswer';
import PriceStep, { EMPTY_PRICE, holdSaid, ownWay, priceFields, priceProblem, priceSaid, usualWay, type GigWay, type PriceChoice } from '@/components/gigs/PriceStep';
import { AlreadyPosted, NotConfirmed, askPosted, formOf, mustAsk, newForm, sameAgain, type FormTry, type Found, type Known } from '@/components/gigs/PostedOnce';
import { toast } from '@/components/ui/toast-store';
import { InlineDraftHelper } from '@/components/ai-assistant';
import type { BusinessMembership } from '@pantopus/types';
import { HomeTaskGigComposer } from '@/components/home/tasks/HomeTaskGigComposer';
import { TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { useDealAgent, useGigScope, useNegotiation } from '@/lib/takenCareOf';
import { useMe } from '@/lib/me';
import { useGigListSession } from '@/hooks/useGigListSession';
import { stopId } from '@/components/gig-detail/gigStopRecovery';
import ErrorState from '@/components/ui/ErrorState';
import { draftStamp, dropDraft, noteOnDraft, readDraft, saveDraft, takeOver } from '@/components/deals/drafts';
import JobIncludes, { NO_TAPS, tapsOf, useJobIncludes, type JobTaps } from '@/components/deals/JobIncludes';
import { takeAskedTask } from '@/components/deals/asked';
import { DraftInstructions, HandleItCard, NO_TERMS, asItIs, draftLines, termsFor, untilProblem, type DraftTerms } from '@/components/deals/Instructions';
import { draftSubject, levelOf } from '@/components/deals/negotiate';
import { codeOf, isRefusal } from '@/components/deals/words';
import ReviewTask, { DraftOffer, StartingCard, alsoPublic, mayReplaceDraft, useStartAfterPosting, type PublicTask } from '@/components/deals/ReviewTask';
import { compareUntil, endOf, fromField, lengthText, momentText, toField, whenText } from '@/components/deals/times';

interface TaskItem {
  name: string;
  notes: string;
  budgetCap: string;
  preferredStore: string;
}

const ALL_CATEGORIES = ['General', ...GIG_CATEGORIES];

/** What "Save draft" keeps, on this device alone. Photos and files aren't kept. */
interface FullDraft extends Partial<FormTry> {
  title: string; description: string; category: string; choice: PriceChoice; from: string; until: string; deadline: string; deadlineTime: string; tags: string; isUrgent: boolean;
  items: TaskItem[]; cancellationPolicy: string; location: SelectedLocation | null; beneficiary: string; taps: JobTaps; terms: DraftTerms | null;
  /** The seasonal-checklist item it is for. */
  checklist?: { homeId: string; itemId: string } | null;
}
const DRAFT = 'task.full';

type EditingTask = Awaited<ReturnType<typeof api.gigs.getGigById>> & {
  price_style?: string; scope_version?: number; time_zone?: string; accepted_by?: string; bid_count?: number;
  time_window_start?: string; time_window_end?: string; requirements?: Parameters<typeof tapsOf>[0];
};

// Detail is public. The bid list checks the same owner or business permission as editing.
// An open task's bid_count leaves out withdrawn, rejected and expired offers, which the list keeps.
async function readForEdit(id: string, quiet: boolean) {
  const [task, response] = await Promise.all([api.gigs.getGigById(id), api.gigs.getGigBids(id)]);
  const gig = task as EditingTask;
  if (gig?.id !== id || gig.status !== 'open' || gig.accepted_by || !gig.user_id || !gig.updated_at
    || !['set_price', 'open_bids', 'quotes', 'need_now'].includes(gig.price_style ?? '')
    || !Array.isArray(response?.bids) || !Number.isFinite(Date.parse(gig.updated_at))
    || (gig.bid_count != null && gig.bid_count > response.bids.length)
    || (quiet && (gig.price_style === 'need_now' || (gig.deadline && Date.parse(gig.deadline) <= Date.now())))) {
    throw new Error('Reopen this task to check whether it can still be edited.');
  }
  const waiting: string[] = [];
  for (const bid of response.bids) {
    if (bid?.gig_id !== id || !bid.id || !bid.status) throw new Error('Couldn’t check the latest offers. Try again.');
    if (['withdrawn', 'expired', 'rejected'].includes(bid.status)) continue;
    if (quiet || !['pending', 'countered'].includes(bid.status)) throw new Error('Open the task and review the latest offers first.');
    waiting.push(JSON.stringify([bid.id, bid.status, bid.updated_at]));
  }
  return { gig, bids: waiting.length, version: JSON.stringify([gig.user_id, gig.updated_at, gig.scope_version, gig.price_style, waiting.sort()]) };
}

function PostTaskPageContent({ currentEdit }: { currentEdit?: () => boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editGigId = searchParams.get('editGigId');
  const isEditMode = !!editGigId;
  const quiet = isEditMode && searchParams.get('quiet') === '1';
  const [edit, setEdit] = useState<Awaited<ReturnType<typeof readForEdit>> | null>(null);
  const [changedLocation, setChangedLocation] = useState(false);
  const editPending = useRef(false);
  const zone = edit?.gig.time_zone;
  const savedItems = useRef('[]');
  const taskPath = `/app/gigs/${encodeURIComponent(editGigId ?? '')}`;

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('General');
  const [choice, setChoice] = useState<PriceChoice>(EMPTY_PRICE);
  const setPrice = useCallback((price: string) => setChoice((now) => ({ ...now, price })), []);
  const setHours = useCallback((hours: number) => setChoice((now) => ({ ...now, hours })), []);
  /** The way they chose by hand. It stays when the kind of job changes. */
  const pickedWay = useRef<GigWay | null>(null);
  const chooseCategory = useCallback((next: string) => {
    setCategory(next);
    if (!isEditMode && !pickedWay.current) setChoice((now) => (now.way === 'need_now' ? now : { ...now, way: usualWay(next) }));
  }, [isEditMode]);
  // A task posted under the older bidding keeps its own price field while it is edited.
  const [olderPricing, setOlderPricing] = useState(false);
  const [deadline, setDeadline] = useState<string>('');
  const [estimatedDur, setEstimatedDur] = useState<string>('');

  // Media files for upload
  const [mediaFiles, setMediaFiles] = useState<File[]>([]);

  const [selectedLocation, setSelectedLocation] = useState<SelectedLocation | null>(null);

  const [cancellationPolicy, setCancellationPolicy] = useState<string>('standard');

  // New fields from mobile parity
  const [isUrgent, setIsUrgent] = useState(false);
  const [tags, setTags] = useState('');
  const [deadlineTime, setDeadlineTime] = useState('');
  const [showCategories, setShowCategories] = useState(false);
  const [items, setItems] = useState<TaskItem[]>([]);
  const [prefillSource, setPrefillSource] = useState<{ sourceType: string; sourceId: string; sourceTitle: string } | null>(null);
  // A Home seasonal-checklist "Hire": link the posted task back to that item.
  const [checklistLink, setChecklistLink] = useState<{ homeId: string; itemId: string } | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [initialLoading, setInitialLoading] = useState(isEditMode);

  // ── What the job includes, and the poster's instructions (`gig_scope`, `deal_agent`) ──
  const scope = useGigScope().on;
  const dealsOn = useDealAgent().on;
  const negotiation = useNegotiation().on;
  const me = useMe({ enabled: scope }).data?.id ?? null;
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  const [taps, setTaps] = useState<JobTaps>(NO_TAPS);
  const [terms, setTerms] = useState<DraftTerms | null>(null);
  /** The terms a request in words filled in. */
  const [filledBy, setFilledBy] = useState<string[]>([]);
  const [sheet, setSheet] = useState<'instructions' | 'review' | null>(null);
  const [offered, setOffered] = useState<{ savedAt: number; data: FullDraft } | null>(null);
  /** The edited task as it is saved, and how many bids wait on it. */
  const [saved, setSaved] = useState<{ bids: number; taps: string; when: string }>({ bids: 0, taps: '', when: '' });
  const { starting, start, next: nextPage } = useStartAfterPosting();
  /** When the draft this page holds was saved. */
  const knownDraft = useRef<number | null>(null);
  const form = useRef<FormTry | null>(null);
  const thisForm = () => (form.current ??= newForm());
  /** Written into its draft before it goes out, so that the draft can be posted later as the same task. */
  const noteTry = (tried: boolean, known = thisForm().known) => {
    form.current = { ...thisForm(), tried, known };
    if (me && knownDraft.current !== null) noteOnDraft<FullDraft>(DRAFT, me, knownDraft.current, form.current);
  };
  /** It went out and no answer came, or it turned out to be posted already. */
  const [lost, setLost] = useState(false);
  const [known, setKnown] = useState<Known | undefined>();
  const [before, setBefore] = useState<Found | null>(null);
  /** Where to go once the instructions are on, or the poster has seen that they aren't. */
  const [posted, setPosted] = useState<string | null>(null);
  const handover = useMemo(() => { try { return (JSON.parse(searchParams.get('prefill') ?? 'null') as { handover?: string } | null)?.handover ?? null; } catch { return null; } }, [searchParams]);
  useEffect(() => {
    if (!scope || !me || isEditMode) return;
    // From a card in "Ask Pantopus": the task as it was understood, and what Pantopus may do once it is posted. Nothing is posted by it.
    const said = takeAskedTask();
    if (said) {
      const { task, terms: allowed } = said;
      setTitle(task.title); setDescription(task.description ?? ''); setCategory(task.category);
      pickedWay.current = 'quotes';
      setChoice((now) => ({ ...now, way: 'quotes', hours: task.estimated_duration ?? now.hours }));
      setFrom(toField(task.time_window_start ?? task.scheduled_start)); setUntil(toField(task.time_window_end).slice(11));
      setTaps({ ...NO_TAPS, ticked: Object.fromEntries(task.requirements.map(({ key }) => [key, true])) });
      setTerms({ ...NO_TERMS, limit: allowed.limit_cents ? String(allowed.limit_cents / 100) : '', priority: allowed.priority ?? 'best_value' });
      setFilledBy(said.said);
      if (searchParams.get('sheet') === 'instructions') setSheet('instructions');
      return;
    }
    const given = takeOver<{ taps: JobTaps; terms: DraftTerms | null; from: string; until: string; form?: FormTry }>(handover, me);
    if (given) { if (given.form) form.current = given.form; setTaps(given.taps); setTerms(given.terms); setFrom(given.from); setUntil(given.until); } else if (!searchParams.get('prefill') && !searchParams.get('again')) setOffered(readDraft<FullDraft>(DRAFT, me));
  }, [scope, me, isEditMode, handover, searchParams]);

  // First-gig share prompt
  const [shareModal, setShareModal] = useState<{ gigId: string; title: string; /** Whether Pantopus may also book is asked next. */ next: string | null } | null>(null);

  // "Post as business" — proxy posting
  const [myBusinesses, setMyBusinesses] = useState<BusinessMembership[]>([]);
  const [selectedBeneficiary, setSelectedBeneficiary] = useState<string>(''); // '' = personal

  useEffect(() => {
    if (isEditMode) return;
    const loadBusinesses = async () => {
      const token = getAuthToken();
      if (!token) return;
      try {
        const res = await api.businesses.getMyBusinesses();
        // Only show businesses where user can post gigs
        const allowedBusinesses = (res.businesses || []).filter(
          (b: BusinessMembership) => ['owner', 'admin', 'editor', 'staff'].includes(b.role_base)
        );
        setMyBusinesses(allowedBusinesses);

        const beneficiaryFromQuery = searchParams.get('beneficiary');
        if (
          beneficiaryFromQuery &&
          allowedBusinesses.some((b: BusinessMembership) => String(b.business_user_id) === String(beneficiaryFromQuery))
        ) {
          setSelectedBeneficiary(beneficiaryFromQuery);
        }
      } catch {
        // Not a blocker
      }
    };
    loadBusinesses();
  }, [searchParams, isEditMode]);

  useEffect(() => {
    if (!editGigId || !currentEdit) return;
    let active = true;
    const loadGigForEdit = async () => {
      setInitialLoading(true);
      try {
        const loaded = await readForEdit(editGigId, quiet);
        if (!active || !currentEdit()) return;
        const g = loaded.gig;
        setTitle(g.title || '');
        setDescription(g.description || '');
        setCategory(g.category || 'General');
        setPrice(g.price != null ? String(g.price) : '');
        setOlderPricing(g.price_style === 'open_bids');
        setChoice((now) => ({ ...now, way: g.price_style === 'quotes' ? 'quotes' : g.price_style === 'need_now' ? 'need_now' : 'set_price' }));
        setIsUrgent(Boolean(g.is_urgent));
        setTags(Array.isArray(g.tags) ? g.tags.join(', ') : '');
        if (g.estimated_duration != null) { setEstimatedDur(String(g.estimated_duration)); setHours(Number(g.estimated_duration)); }
        const closing = toField(g.deadline, g.time_zone);
        setDeadline(closing.slice(0, 10));
        setDeadlineTime(closing.slice(11));
        setCancellationPolicy(g.cancellation_policy || 'standard');
        const start = g.time_window_start || g.scheduled_start || null;
        const kept = tapsOf(Array.isArray(g.requirements) ? g.requirements : []);
        setTaps(kept);
        const first = toField(start, g.time_zone);
        const last = toField(g.time_window_end, g.time_zone);
        setFrom(first);
        setUntil(last);
        setSaved({ bids: loaded.bids, taps: JSON.stringify(kept), when: `${first}|${last}` });
        if (Array.isArray(g.items)) {
          const mapped = g.items.map((it: unknown) => {
            const item = (it || {}) as Record<string, unknown>;
            return {
              name: String(item.name || ''),
              notes: String(item.notes || ''),
              budgetCap: String(item.budgetCap ?? ''),
              preferredStore: String(item.preferredStore || ''),
            };
          }).filter((it: TaskItem) => it.name || it.notes || it.budgetCap || it.preferredStore);
          savedItems.current = JSON.stringify(mapped);
          setItems(mapped);
        }

        if (g.location?.latitude != null && g.location.longitude != null && g.exact_address) {
          setSelectedLocation({
            latitude: g.location.latitude,
            longitude: g.location.longitude,
            address: g.exact_address || '',
            city: g.exact_city || null,
            state: g.exact_state || null,
            zip: g.exact_zip || null,
            mode: ((g.origin_mode as SelectedLocation['mode']) || 'address'),
            homeId: g.origin_home_id || null,
            place_id: g.origin_place_id || null,
            label: g.exact_address || 'Gig location',
          });
        }
        setEdit(loaded);
      } catch (e) {
        if (active && currentEdit()) setError(e instanceof Error ? e.message : 'Failed to load task for editing');
      } finally {
        if (active && currentEdit()) setInitialLoading(false);
      }
    };
    void loadGigForEdit();
    return () => { active = false; };
  }, [editGigId, quiet, currentEdit, setPrice, setHours]);

  // ── The same task again, for later: one of their own that nobody took in time ──
  const again = isEditMode ? null : searchParams.get('again');
  useEffect(() => {
    if (!again || !stopId(again)) return;
    let active = true;
    void api.gigs.getGigById(again).then((task) => {
      const g = task as EditingTask & { nobody_took?: unknown };
      // Only what the server calls theirs and over: nobody starts from somebody else's task.
      if (!active || g?.id !== again || !g.nobody_took) return;
      setTitle(g.title || ''); setDescription(g.description || ''); setCategory(g.category || 'General');
      pickedWay.current = 'set_price';
      setChoice((now) => ({ ...now, way: 'set_price', price: g.price != null ? String(g.price) : '', hours: Number(g.estimated_duration) || now.hours }));
      setTags(Array.isArray(g.tags) ? g.tags.join(', ') : '');
      setCancellationPolicy(g.cancellation_policy || 'standard');
      if (g.location?.latitude != null && g.location.longitude != null && g.exact_address) {
        setSelectedLocation({
          latitude: g.location.latitude, longitude: g.location.longitude, address: g.exact_address, city: g.exact_city || null, state: g.exact_state || null, zip: g.exact_zip || null,
          mode: (g.origin_mode as SelectedLocation['mode']) || 'address', homeId: g.origin_home_id || null, place_id: g.origin_place_id || null, label: g.exact_address,
        });
      }
    }).catch(() => { if (active) setError('Your earlier task couldn’t be read. You can still fill in a new one here.'); });
    return () => { active = false; };
  }, [again]);

  // ── Prefill from URL params ──
  useEffect(() => {
    if (isEditMode) return;
    const prefillParam = searchParams.get('prefill');
    if (!prefillParam) return;
    try {
      const data = JSON.parse(prefillParam);
      if (data.title) setTitle(data.title);
      if (data.description) setDescription(data.description);
      if (data.price) setPrice(String(data.price));
      if (data.category) chooseCategory(data.category);
      if (['set_price', 'need_now', 'quotes'].includes(data.way)) {
        pickedWay.current = ownWay({ ...EMPTY_PRICE, way: data.way, price: String(data.price ?? '') }, data.category);
        setChoice((now) => ({ ...now, way: data.way }));
      }
      if (Array.isArray(data.tags) && data.tags.length) {
        setTags(data.tags.join(', '));
      }
      if (data.is_urgent != null) setIsUrgent(Boolean(data.is_urgent));
      if (data.estimated_duration != null) setHours(Number(data.estimated_duration));
      if (data.cancellation_policy) setCancellationPolicy(data.cancellation_policy);
      if (data.deadline) {
        const parsed = new Date(data.deadline);
        if (!isNaN(parsed.getTime())) {
          // Split into date + time so both inputs prefill correctly.
          const yyyy = parsed.getFullYear();
          const mm = String(parsed.getMonth() + 1).padStart(2, '0');
          const dd = String(parsed.getDate()).padStart(2, '0');
          const hh = String(parsed.getHours()).padStart(2, '0');
          const mi = String(parsed.getMinutes()).padStart(2, '0');
          setDeadline(`${yyyy}-${mm}-${dd}`);
          // Only set time if it isn't midnight (which is the default when only a date was supplied).
          if (parsed.getHours() !== 0 || parsed.getMinutes() !== 0) {
            setDeadlineTime(`${hh}:${mi}`);
          }
        }
      }
      const latitude = Number(data.latitude);
      const longitude = Number(data.longitude);
      if (Number.isFinite(latitude) && Number.isFinite(longitude) && data.address) {
        setSelectedLocation({
          latitude,
          longitude,
          address: data.address,
          city: data.city || null,
          state: data.state || null,
          zip: data.zip || null,
          mode: (data.mode as SelectedLocation['mode']) || 'address',
          homeId: data.homeId || null,
          place_id: data.place_id || null,
          label: data.address,
        });
      }
      if (data.sourceType && data.sourceId) {
        setPrefillSource({
          sourceType: data.sourceType,
          sourceId: data.sourceId,
          sourceTitle: data.sourceTitle || data.title || '',
        });
      }
      const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
      const link = new RegExp(`^(${uuid}):(${uuid})$`, 'i').exec(searchParams.get('homeChecklist') ?? '');
      if (link && !searchParams.get('editGigId')) setChecklistLink({ homeId: link[1], itemId: link[2] });
    } catch { /* invalid prefill JSON */ }
  }, [searchParams, isEditMode, chooseCategory, setPrice, setHours]);

  // ── SessionStorage prefill from AI Assistant ──
  useEffect(() => {
    if (isEditMode) return;
    try {
      const raw = sessionStorage.getItem('ai_gig_draft');
      if (!raw) return;
      sessionStorage.removeItem('ai_gig_draft');
      const data = JSON.parse(raw);
      if (data.title) setTitle(data.title);
      if (data.description) setDescription(data.description);
      if (data.price != null) setPrice(String(data.price));
      if (data.category) chooseCategory(data.category);
      if (data.is_urgent != null) setIsUrgent(Boolean(data.is_urgent));
      if (data.tags?.length) setTags(data.tags.join(', '));
      if (data.estimated_duration != null) setHours(Number(data.estimated_duration));
      if (data.cancellation_policy) setCancellationPolicy(data.cancellation_policy);
    } catch { /* ignore */ }
  }, [isEditMode, chooseCategory, setPrice, setHours]);

  // ── Item helpers ──
  const addItem = () => setItems((prev) => [...prev, { name: '', notes: '', budgetCap: '', preferredStore: '' }]);
  const updateItem = (idx: number, field: keyof TaskItem, value: string) =>
    setItems((prev) => prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item)));
  const removeItem = (idx: number) => setItems((prev) => prev.filter((_, i) => i !== idx));

  const parsedPrice = useMemo(() => {
    const n = parseFloat(choice.price);
    return Number.isFinite(n) ? n : 0;
  }, [choice.price]);

  const parsedEstimatedDur = useMemo(() => {
    if (!estimatedDur.trim()) return null;
    const n = parseFloat(estimatedDur);
    return Number.isFinite(n) ? n : null;
  }, [estimatedDur]);

  // ── What the task says, and what only the poster sees ──
  const showWhen = (scope || isEditMode) && choice.way !== 'need_now';
  const startsAt = scope || isEditMode ? fromField(from, zone) : null;
  const endsAt = isEditMode ? fromField(until, zone) : endOf(startsAt, until);
  const scopeChanged = isEditMode && saved.taps !== JSON.stringify(taps);
  const changedTime = isEditMode && showWhen && saved.when !== `${from}|${until}`;
  const closing = deadline ? `${deadline}T${deadlineTime || '00:00'}` : '';
  const deadlineEdited = useRef(false);
  const changeBound = (bound: 'from' | 'until', value: string) => {
    if (bound === 'from') setFrom(value);
    else setUntil(value);

    // Keep an attached deadline visible in the form as its original bound moves.
    // An independent deadline, including one the poster just typed, stays put.
    const task = edit?.gig;
    if (!task?.deadline || deadlineEdited.current) return;
    const original = bound === 'from' ? task.time_window_start || task.scheduled_start : task.time_window_end;
    if (!original || Date.parse(original) !== Date.parse(task.deadline)) return;
    setDeadline(value.slice(0, 10));
    setDeadlineTime(value.slice(11));
  };
  const changedDeadline = isEditMode && closing !== toField(edit?.gig.deadline, zone);
  const job = useJobIncludes({ on: scope, category, text: `${title}\n${description}`, taps, onTaps: setTaps, own: isEditMode });
  const closesAt = fromField(closing, zone);
  const compareAt = compareUntil(startsAt, closesAt && closesAt > new Date() ? closesAt : null);
  const canHandle = dealsOn && !isEditMode && choice.way !== 'need_now';
  // Only where helpers name a price is there anything to negotiate.
  const negotiable = negotiation && choice.way === 'quotes';
  const handled = canHandle && terms ? asItIs(terms, negotiable) : null;
  const mine = canHandle ? (handled ? draftLines(handled, job.asked, compareAt) : null) : undefined;
  const publicTask: PublicTask = {
    title: title.trim(), words: description.trim(),
    line: [whenText(startsAt, endsAt) ?? (choice.way === 'need_now' ? 'As soon as possible' : 'Any day'), lengthText(choice.hours), 'your area'].filter(Boolean).join(' · '),
    price: priceSaid(choice, category), hold: holdSaid(choice), includes: job.shown && !job.failed ? job.rows : null,
    more: [
      ...alsoPublic({ category, tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean), policy: cancellationPolicy, urgent: isUrgent, items: items.map((item) => item.name.trim()).filter(Boolean) }),
      ...(selectedBeneficiary ? [{ label: 'Posted by', value: myBusinesses.find((biz) => biz.business_user_id === selectedBeneficiary)?.business?.name || 'Your business' }] : []),
      ...(closesAt ? [{ label: 'Deadline', value: momentText(closesAt).replace(' · ', ' at ') }] : []),
      ...(mediaFiles.length ? [{ label: 'Files', value: String(mediaFiles.length) }] : []),
    ],
  };
  const asDraft = (): FullDraft => ({ title, description, category, choice, from, until, deadline, deadlineTime, tags, isUrgent, items, cancellationPolicy, location: selectedLocation, beneficiary: selectedBeneficiary, taps, terms, checklist: checklistLink, ...thisForm() });
  const keepDraft = async () => {
    // One that isn't opened here, or that another tab saved since, isn't replaced without a word.
    if (me && draftStamp(DRAFT, me) !== knownDraft.current && draftStamp(DRAFT, me) !== null && !(await mayReplaceDraft())) return;
    const kept = !!me && saveDraft<FullDraft>(DRAFT, me, asDraft());
    if (!kept) { toast.error('This browser couldn’t keep the draft.'); return; }
    knownDraft.current = me ? draftStamp(DRAFT, me) : null;
    setSheet(null);
    setOffered(null);
    toast.success(`Draft saved on this device${mediaFiles.length ? ', without the files' : ''}.${thisForm().tried ? '' : ' Nothing is posted.'}`);
  };
  /** No answer came. The form stays here, and as a draft unless another one is kept there. */
  const notConfirmed = () => {
    if (scope && me && draftStamp(DRAFT, me) === knownDraft.current && saveDraft<FullDraft>(DRAFT, me, asDraft())) knownDraft.current = draftStamp(DRAFT, me);
    setSheet(null);
    setKnown(thisForm().known);
    setLost(true);
    window.scrollTo({ top: 0 });
  };
  /** It is there already: the draft goes, and of what follows a post only what is missing is done, while the task is open. */
  const alreadyThere = async ({ gig, already_posted }: Found) => {
    const open = gig.status === 'open';
    // The same item linked again stays as it is.
    if (open && checklistLink) {
      await api.homeProfile.linkChecklistItemTask(checklistLink.homeId, checklistLink.itemId, gig.id)
        .catch(() => toast.info('This task could not be marked on your seasonal checklist.'));
    }
    if (open && mediaFiles.length) {
      try {
        if (!(await api.upload.getGigMedia(gig.id)).media.length) await api.upload.uploadGigMedia(gig.id, mediaFiles);
      } catch { toast.info('Your files could not be added to the task.'); }
    }
    if (me && knownDraft.current !== null && draftStamp(DRAFT, me) === knownDraft.current) dropDraft(DRAFT);
    setSheet(null);
    setLost(false);
    setBefore({ gig, already_posted });
    if (canHandle && terms && open && !(await start(gig.id, termsFor(asItIs(terms, negotiable), job.asked, compareAt), true))) setPosted(gig.id);
  };
  /** Right after a lost answer, and on "Check again". True: it isn't there, and may go out with the same id. */
  const settle = async (): Promise<boolean> => {
    const answer = await askPosted(thisForm());
    noteTry(true, answer.known);
    if (answer.found) { await alreadyThere(answer.found); return false; }
    notConfirmed();
    return answer.known === 'safe';
  };
  const checkAgain = async () => {
    setSubmitting(true);
    try { await settle(); } finally { setSubmitting(false); }
  };
  const openDraft = (draft: FullDraft) => {
    form.current = formOf(draft, thisForm());
    pickedWay.current = ownWay(draft.choice, draft.category);
    setTitle(draft.title); setDescription(draft.description); setCategory(draft.category); setChoice(draft.choice); setFrom(draft.from); setUntil(draft.until);
    setDeadline(draft.deadline); setDeadlineTime(draft.deadlineTime); setTags(draft.tags); setIsUrgent(draft.isUrgent); setItems(draft.items); setCancellationPolicy(draft.cancellationPolicy);
    setSelectedLocation(draft.location); setSelectedBeneficiary(draft.beneficiary); setTaps(draft.taps); setTerms(draft.terms); setChecklistLink(draft.checklist ?? null); setOffered(null);
    // Whether it was posted isn't known: that is said above its words.
    if (thisForm().tried && !sameAgain(thisForm())) { setKnown(thisForm().known); setLost(true); }
  };
  /** Set by "Post task" on the review: the form's own checks run again, then it goes out. */
  const reviewed = useRef(false);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isEditMode && (!edit || !currentEdit?.() || editPending.current)) return;
    const confirmed = reviewed.current;
    reviewed.current = false;
    setError('');
    setFieldErrors({});

    const token = getAuthToken();
    if (!token) {
      router.push('/login');
      return;
    }

    if (!title.trim()) {
      setFieldErrors({ title: 'Title is required.' });
      setError('Please fix the highlighted fields.');
      return;
    }
    if (title.trim().length < 5) {
      setFieldErrors({ title: 'Title must be at least 5 characters.' });
      setError('Please fix the highlighted fields.');
      return;
    }
    const sameDescription = !!edit && description === (edit.gig.description ?? '');
    if (!sameDescription && !description.trim()) {
      setFieldErrors({ description: 'Description is required.' });
      setError('Please fix the highlighted fields.');
      return;
    }
    if (!sameDescription && description.trim().length < 10) {
      setFieldErrors({ description: 'Description must be at least 10 characters.' });
      setError('Please fix the highlighted fields.');
      return;
    }
    const needsPrice = choice.way !== 'quotes' && !(olderPricing && !Number(edit?.gig.price));
    const problem = isEditMode ? (needsPrice && parsedPrice <= 0 ? 'Set a price first.' : null) : priceProblem(choice);
    if (problem) {
      setFieldErrors({ price: problem });
      setError('Please fix the highlighted fields.');
      return;
    }
    if (parsedEstimatedDur !== null && parsedEstimatedDur <= 0) {
      setFieldErrors({ estimated_duration: 'Estimated duration must be a positive number.' });
      setError('Please fix the highlighted fields.');
      return;
    }

    if ((!isEditMode || changedLocation) && !selectedLocation?.address) {
      setFieldErrors({ location: 'Please choose an exact address (Home, Address, or Current).' });
      setError('Please fix the highlighted fields.');
      return;
    }

    if (scopeChanged && (!scope || !job.requirements)) {
      setError('We couldn’t check what this task includes. Reopen the task before saving.');
      return;
    }
    if (changedTime && until && (!startsAt || !endsAt || endsAt <= startsAt || toField(endsAt, zone) !== until)) {
      setFieldErrors({ when: 'Choose a start and a later end, or clear both to make the time flexible.' });
      setError('Please fix the highlighted fields.');
      return;
    }
    if (changedDeadline && deadline && (!closesAt || closesAt <= new Date() || toField(closesAt, zone) !== closing)) {
      setFieldErrors({ deadline: 'Choose a future date and time.' });
      setError('Please fix the highlighted fields.');
      return;
    }
    // One that may be posted already goes out again although its day has passed: the server knows.
    const again = !isEditMode && sameAgain(thisForm());
    if ((isEditMode ? changedTime : scope) && from && (!startsAt || (startsAt <= new Date() && !again) || (isEditMode && toField(startsAt, zone) !== from))) {
      setFieldErrors({ when: 'Choose a day and time that hasn’t passed.' });
      setError('Please fix the highlighted fields.');
      return;
    }
    const late = canHandle && !again ? untilProblem(terms, startsAt ?? closesAt) : null;
    if (late) { setSheet(null); setError(late); window.scrollTo({ top: 0 }); return; }
    if (scope && !isEditMode && !confirmed) { setSheet('review'); return; }

    // Combine date + optional time for deadline
    let deadlineIso: string | null = null;
    if (isEditMode) {
      deadlineIso = closesAt?.toISOString() ?? null;
    } else if (deadline) {
      if (deadlineTime) {
        deadlineIso = new Date(`${deadline}T${deadlineTime}:00`).toISOString();
      } else {
        deadlineIso = new Date(deadline).toISOString();
      }
    }

    const parsedTags = tags.split(',').map((t) => t.trim()).filter(Boolean);
    // A new task takes only items with a name. A posted one may have others, and keeps whatever says something.
    const validItems = items.filter((it) => it.name.trim() || (isEditMode && [it.notes, it.budgetCap, it.preferredStore].some((part) => part.trim())));

    const payload: Record<string, any> = {
      title: title.trim(),
      description: description.trim(),
      // A new task says how it was priced; an edit changes only the price and the length.
      ...(isEditMode ? { price: parsedPrice, estimated_duration: olderPricing ? parsedEstimatedDur : choice.hours ?? null } : priceFields(choice)),
      category: category?.trim() || null,
      ...(!isEditMode || changedDeadline ? { deadline: deadlineIso } : {}),
      attachments: [] as string[],
      beneficiary_user_id: selectedBeneficiary || null,
      cancellation_policy: cancellationPolicy,
      is_urgent: isEditMode ? isUrgent : isUrgent || undefined,
      ...(isEditMode || parsedTags.length > 0 ? { tags: parsedTags } : {}),
      ...(isEditMode || validItems.length > 0 ? { items: validItems } : {}),
      ...(prefillSource ? { source_type: prefillSource.sourceType, source_id: prefillSource.sourceId } : {}),
      // An edit sends its time and what it includes only when they changed: each of them asks everyone who bid to look again.
      ...((isEditMode ? changedTime : showWhen && !!startsAt)
        ? { schedule_type: startsAt ? 'scheduled' : 'flexible', scheduled_start: startsAt?.toISOString() ?? null, time_window_start: startsAt?.toISOString() ?? null, time_window_end: endsAt?.toISOString() ?? null } : {}),
      ...(scope && job.requirements && (!isEditMode || scopeChanged) ? { requirements: job.requirements } : {}),
      location: selectedLocation
        ? {
            mode: selectedLocation.mode === 'address' ? 'address' : selectedLocation.mode,
            latitude: selectedLocation.latitude,
            longitude: selectedLocation.longitude,
            address: selectedLocation.address,
            city: selectedLocation.city || null,
            state: selectedLocation.state || null,
            zip: selectedLocation.zip || null,
            homeId: selectedLocation.homeId || null,
            place_id: selectedLocation.place_id || null,
          }
        : undefined,
    };
    if (!isEditMode) {
      // A new task leaves out the optional fields left empty; an edit sends null to clear them.
      for (const key of ['category', 'deadline', 'estimated_duration', 'beneficiary_user_id']) {
        if (payload[key] == null) delete payload[key];
      }
    } else {
      // This form never shows a task's saved photos, so an edit must not send a list that replaces them.
      delete payload.attachments;
      // Reposting a location would replace its exact point and geocoding data.
      if (!changedLocation) delete payload.location;
      const original = edit?.gig;
      // Keep the exact instant, including seconds and the clock-change offset, on a side they left alone.
      if (changedTime && original) {
        if (from === toField(original.time_window_start || original.scheduled_start, zone)) {
          delete payload.time_window_start;
          delete payload.scheduled_start;
          delete payload.schedule_type;
        }
        if (until === toField(original.time_window_end, zone)) delete payload.time_window_end;
      }
      if (sameDescription) delete payload.description;
      if (title === original?.title) delete payload.title;
      if (Number(original?.price ?? 0) === parsedPrice) delete payload.price;
      if (Number(original?.estimated_duration ?? 0) === Number(payload.estimated_duration)) delete payload.estimated_duration;
      if (category === (original?.category || 'General')) delete payload.category;
      if (cancellationPolicy === (original?.cancellation_policy || 'standard')) delete payload.cancellation_policy;
      if (isUrgent === Boolean(original?.is_urgent)) delete payload.is_urgent;
      if (tags === (original?.tags || []).join(', ')) delete payload.tags;
      if (JSON.stringify(items) === savedItems.current) delete payload.items;
      delete payload.beneficiary_user_id;
    }

    setSubmitting(true);
    const triedBefore = thisForm().tried;
    let sent = false;

    try {
      let targetGigId = '';
      if (isEditMode && editGigId) {
        editPending.current = true;
        setUploadProgress('Checking the task and latest offers…');
        const latest = await readForEdit(editGigId, quiet);
        if (!currentEdit?.()) return;
        if (latest.version !== edit?.version) throw new Error('The task or its offers changed. Reopen it before saving.');
        setUploadProgress('Saving changes...');
        if (Object.keys(payload).length) {
          const res = await api.gigs.updateGig(editGigId, {
            ...payload,
            expected_updated_at: latest.gig.updated_at,
            ...(quiet ? { quiet_edit: true } : {}),
          });
          if (!currentEdit()) return;
          if (res?.gig?.id !== editGigId) throw new Error('Couldn’t confirm this change. Reopen the task to check it.');
        } else if (!mediaFiles.length) {
          router.push(taskPath);
          return;
        }
        targetGigId = editGigId;
      } else {
        // Step 1: Create the gig
        if (mustAsk(thisForm()) && !(await settle())) return;
        setUploadProgress('Creating task...');
        const res = await askingAdult(() => {
          sent = true;
          noteTry(true);
          return api.gigs.createGigV2({ ...payload, client_request_id: thisForm().requestId } as unknown as Parameters<typeof api.gigs.createGigV2>[0]);
        });
        targetGigId = String(res?.gig?.id || '');
        if (!targetGigId) { await settle(); return; }
        if (res.already_posted) { await alreadyThere({ gig: { id: targetGigId, status: String(res.gig.status) }, already_posted: res.already_posted }); return; }
        setLost(false);
        if (checklistLink) {
          // The task stands even when its checklist item cannot be marked.
          await api.homeProfile.linkChecklistItemTask(checklistLink.homeId, checklistLink.itemId, targetGigId)
            .catch(() => toast.info('This task could not be marked on your seasonal checklist.'));
        }
      }

      if (!targetGigId) {
        throw new Error('Failed to save task — no ID returned');
      }

      // Step 2: Upload media files if any
      if (!quiet && mediaFiles.length > 0) {
        setUploadProgress(`Uploading ${mediaFiles.length} file(s)...`);
        try {
          await api.upload.uploadGigMedia(targetGigId, mediaFiles);
        } catch (uploadErr: unknown) {
          if (currentEdit && !currentEdit()) return;
          console.error('Media upload failed:', uploadErr);
          // Task was created, just media failed — still redirect
          toast.warning(`${isEditMode ? 'Task updated' : 'Task posted'}, but some media failed to upload: ${uploadErr instanceof Error ? uploadErr.message : 'Unknown error'}`);
        }
      }

      if (currentEdit && !currentEdit()) return;
      setUploadProgress('');

      if (scope && !isEditMode) {
        // Only the draft this page holds: another one may be waiting, or may be a post that was never confirmed.
        if (me && knownDraft.current !== null && draftStamp(DRAFT, me) === knownDraft.current) dropDraft(DRAFT);
        setSheet(null);
        // The task is up. When the instructions couldn't be saved, that is said here first, with "Try again".
        if (canHandle && terms && !(await start(targetGigId, termsFor(asItIs(terms, negotiable), job.asked, compareAt)))) { setPosted(targetGigId); return; }
      }

      // Check if first gig — show share prompt
      const FIRST_GIG_KEY = 'pantopus_first_gig_shared';
      if (!isEditMode) {
        try {
          const flag = localStorage.getItem(FIRST_GIG_KEY);
          localStorage.setItem(FIRST_GIG_KEY, '1');
          if (!flag) {
            setShareModal({ gigId: targetGigId, title: title.trim(), next: nextPage.current });
            return;
          }
        } catch { /* non-critical */ }
      }

      toast.success(isEditMode ? 'Task updated' : 'Task posted');
      router.push((!isEditMode && nextPage.current) || `/app/gigs/${targetGigId}`);
    } catch (err: unknown) {
      if (currentEdit && !currentEdit()) return;
      // Another person is signed in now: nothing of this form is kept for them to find.
      if (codeOf(err) === 'AUTH_SESSION_CHANGED') { setSheet(null); setError('Your sign-in changed. Check My tasks before posting again.'); return; }
      if (sent && !isRefusal(err)) { await settle(); return; }
      if (sent) { noteTry(triedBefore); setLost(false); }
      const errData = err && typeof err === 'object' ? (err as Record<string, any>) : null;
      const details = Array.isArray(errData?.validationDetails) ? (errData.validationDetails as Record<string, any>[]) : [];
      if (details.length > 0) {
        const nextFieldErrors: Record<string, string> = {};
        for (const d of details) {
          const rawField = String(d?.field || '');
          const field = rawField.startsWith('location.') ? 'location' : rawField;
          if (field && d?.message && !nextFieldErrors[field]) {
            nextFieldErrors[field] = String(d.message);
          }
        }
        setFieldErrors(nextFieldErrors);
        setError('Please fix the highlighted fields.');
        setSheet(null);
      } else if (isEditMode && (errData?.statusCode === 404 || errData?.statusCode === 405)) {
        setError('Editing is unavailable right now. Your changes are still here. Try saving again later.');
      } else {
        setError(err instanceof Error ? err.message : isEditMode ? 'Failed to update task' : 'Failed to post task');
      }
      if (isEditMode) window.scrollTo({ top: 0 });
      else console.error('Failed to create gig:', err);
    } finally {
      editPending.current = false;
      setSubmitting(false);
      setUploadProgress('');
    }
  };

  const handleShareGig = useCallback(async () => {
    if (!shareModal) return;
    const url = buildGigShareUrl(shareModal.gigId);
    const text = `I just posted a task on Pantopus: ${shareModal.title}. Check it out: ${url}`;
    if (typeof navigator !== 'undefined' && 'share' in navigator) {
      try {
        await navigator.share({ title: shareModal.title, text, url });
      } catch { /* user cancelled */ }
    } else {
      try {
        const clipboard = (navigator as Navigator & { clipboard?: Clipboard }).clipboard;
        if (clipboard?.writeText) {
          await clipboard.writeText(url);
          toast.success('Link copied to clipboard');
        }
      } catch { /* fallback */ }
    }
    toast.success('Task posted');
    router.push(shareModal.next ?? `/app/gigs/${shareModal.gigId}`);
  }, [shareModal, router]);

  const handleSkipShare = useCallback(() => {
    if (!shareModal) return;
    toast.success('Task posted');
    router.push(shareModal.next ?? `/app/gigs/${shareModal.gigId}`);
  }, [shareModal, router]);

  const handleCopyGigLink = useCallback(async () => {
    if (!shareModal) return;
    try {
      await navigator.clipboard.writeText(buildGigShareUrl(shareModal.gigId));
      toast.success('Link copied to clipboard');
    } catch { /* fallback */ }
  }, [shareModal]);

  const inputClass = (field: string) =>
    `w-full px-4 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 ${
      fieldErrors[field] ? 'border-red-300 dark:border-red-700 bg-red-50/40 dark:bg-red-950/40' : 'border-app-border'
    }`;

  if (isEditMode && !initialLoading && !edit) {
    return (
      <div className="text-center">
        <ErrorState title="Can’t edit this task" message={error} onRetry={() => window.location.reload()} />
        <Link href={taskPath} className={TEXT_BUTTON}>Open task</Link>
      </div>
    );
  }

  // ── It was posted before, or the task is up and its instructions aren't ──
  if (before || posted) {
    return (
      <div className="mx-auto max-w-md space-y-3 px-4 py-10">
        {before ? <AlreadyPosted gigId={before.gig.id} said={before.already_posted} /> : null}
        {posted && starting ? <StartingCard starting={starting} category={category} asked={job.asked} onOpenTask={() => router.push(`/app/gigs/${posted}`)}
          onRetry={() => { void start(posted, starting.terms, true).then((on) => { if (on) { toast.success('Your instructions are on.'); router.push(nextPage.current ?? `/app/gigs/${posted}`); } }); }} /> : null}
      </div>
    );
  }

  // ── Share modal (first gig) ─────────────────────────────
  if (shareModal) {
    return (
      <div className="bg-app-surface-raised min-h-screen flex items-center justify-center">
        <div className="bg-white rounded-2xl border border-gray-200 shadow-lg p-8 max-w-md w-full mx-4 text-center">
          <div className="text-5xl mb-4">🎉</div>
          <h2 className="text-xl font-bold text-gray-900 mb-2">Your gig is live!</h2>
          <p className="text-gray-500 mb-6">Share it with people near you to get offers faster.</p>
          <div className="space-y-3">
            <button
              onClick={handleCopyGigLink}
              className="w-full flex items-center justify-center gap-2 py-3 px-4 border border-gray-200 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 transition"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" /></svg>
              Copy link
            </button>
            {typeof navigator !== 'undefined' && 'share' in navigator && (
              <button
                onClick={handleShareGig}
                className="w-full py-3 px-4 bg-primary-600 text-white rounded-lg text-sm font-semibold hover:bg-primary-700 transition"
              >
                Share
              </button>
            )}
            <button
              onClick={handleSkipShare}
              className="w-full py-2 text-gray-400 text-sm hover:text-gray-600 transition"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-app-surface-raised min-h-screen">
      <main className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <h1 className="text-xl font-semibold text-app-text mb-6">{isEditMode ? 'Edit Task' : 'Post Task'}</h1>
        {initialLoading ? (
          <div className="rounded-lg border border-app-border bg-app-surface p-6 text-sm text-app-text-secondary">Loading task details…</div>
        ) : (
        <form onSubmit={handleSubmit} className="bg-app-surface rounded-xl border border-app-border p-6 space-y-5">
          {error ? (
            <div role="alert" className="rounded-lg bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-300">
              {error}
              {isEditMode && <Link href={taskPath} className="ml-2 font-medium underline">Open task</Link>}
            </div>
          ) : null}

          {lost ? <NotConfirmed known={known} busy={submitting} onCheck={() => { void checkAgain(); }} onAgain={() => { reviewed.current = true; void handleSubmit(); }} onMine={() => router.push('/app/my-gigs')} /> : null}

          {scope && offered && !isEditMode ? (
            <DraftOffer title={offered.data.title} savedAt={offered.savedAt} tried={offered.data.tried} onOpen={() => { knownDraft.current = offered.savedAt; openDraft(offered.data); }} onDelete={() => { dropDraft(DRAFT); setOffered(null); }} />
          ) : null}

          {/* Prefill banner */}
          {prefillSource && (
            <div className="flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-lg px-4 py-3">
              <span className="text-lg">🔗</span>
              <p className="text-sm text-blue-700 font-medium">Posting task for: {prefillSource.sourceTitle}</p>
            </div>
          )}

          {/* Post as business selector */}
          {myBusinesses.length > 0 && (
            <div className="rounded-lg border border-app-border bg-app-surface-raised p-3">
              <label className="block text-xs font-semibold text-app-text-secondary uppercase tracking-wider mb-2">Post as</label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedBeneficiary('')}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition border ${
                    selectedBeneficiary === ''
                      ? 'bg-app-surface border-gray-900 text-app-text shadow-sm'
                      : 'border-app-border text-app-text-secondary hover:bg-app-surface'
                  }`}
                >
                  <span className="w-5 h-5 rounded-full bg-gray-300 flex items-center justify-center text-[10px] text-white">👤</span>
                  Personal
                </button>
                {myBusinesses.map((biz) => (
                  <button
                    key={biz.business_user_id}
                    type="button"
                    onClick={() => setSelectedBeneficiary(biz.business_user_id)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition border ${
                      selectedBeneficiary === biz.business_user_id
                        ? 'bg-violet-50 border-violet-500 text-violet-700 shadow-sm'
                        : 'border-app-border text-app-text-secondary hover:bg-app-surface'
                    }`}
                  >
                    {biz.business?.profile_picture_url ? (
                      <Image src={biz.business.profile_picture_url} alt="" width={20} height={20} sizes="20px" quality={75} className="rounded-full object-cover" />
                    ) : (
                      <span className="w-5 h-5 rounded-full bg-violet-200 flex items-center justify-center text-[10px] text-violet-700 font-bold">
                        {(biz.business?.name || 'B')[0]}
                      </span>
                    )}
                    {biz.business?.name || 'Business'}
                  </button>
                ))}
              </div>
              {selectedBeneficiary && (
                <p className="text-[10px] text-violet-600 mt-2 flex items-center gap-1">
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  This task will appear as posted by the business
                </p>
              )}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-app-text-strong mb-2">Title</label>
            <input
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (fieldErrors.title) {
                  setFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next.title;
                    return next;
                  });
                }
              }}
              placeholder="e.g., Need help moving a couch"
              className={inputClass('title')}
              maxLength={120}
              required
            />
            {fieldErrors.title ? <p className="mt-1 text-xs text-red-600">{fieldErrors.title}</p> : null}
            <p className="mt-1 text-xs text-app-text-secondary">{title.length}/120</p>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-sm font-medium text-app-text-strong">Description</label>
              <InlineDraftHelper
                mode="gig"
                seed={description}
                context={{ category, budgetHint: choice.price ? `$${choice.price}` : undefined }}
                compact
                onDraft={(fields) => {
                  if (fields.title) setTitle(fields.title);
                  if (fields.description) setDescription(fields.description);
                  if (fields.price) setPrice(fields.price);
                  if (fields.category) chooseCategory(fields.category);
                  if (fields.isUrgent) setIsUrgent(fields.isUrgent === 'true');
                  if (fields.tags) {
                    try { setTags(JSON.parse(fields.tags).join(', ')); } catch { setTags(fields.tags); }
                  }
                  if (fields.estimatedDuration) setHours(Number(fields.estimatedDuration));
                  if (fields.cancellationPolicy) setCancellationPolicy(fields.cancellationPolicy);
                }}
              />
            </div>
            <textarea
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                if (fieldErrors.description) {
                  setFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next.description;
                    return next;
                  });
                }
              }}
              placeholder="Describe what you need, when, where, and any important details..."
              rows={6}
              className={`${inputClass('description')} resize-none`}
              required={!edit || !!edit.gig.description}
            />
            {fieldErrors.description ? <p className="mt-1 text-xs text-red-600">{fieldErrors.description}</p> : null}
          </div>

          <div>
            <label className="block text-sm font-medium text-app-text-strong mb-2">Location</label>
            <LocationPicker value={selectedLocation} onChange={(value) => { setChangedLocation(true); setSelectedLocation(value); }} />
            {fieldErrors.location ? <p className="mt-1 text-xs text-red-600">{fieldErrors.location}</p> : null}
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            {/* Category Dropdown */}
            <div className="relative">
              <label className="block text-sm font-medium text-app-text-strong mb-2">Category</label>
              <button
                type="button"
                onClick={() => setShowCategories(!showCategories)}
                className={`w-full flex items-center justify-between px-4 py-2 border rounded-lg bg-app-surface text-left focus:outline-none focus:ring-2 focus:ring-primary-500 ${
                  fieldErrors.category ? 'border-red-300 dark:border-red-700 bg-red-50/40 dark:bg-red-950/40' : 'border-app-border'
                }`}
              >
                <span className={category ? 'text-app-text' : 'text-app-text-muted'}>{category || 'Select a category'}</span>
                <svg className={`w-4 h-4 text-app-text-muted transition ${showCategories ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
              </button>
              {showCategories && (
                <div className="absolute z-20 mt-1 w-full bg-app-surface border border-app-border rounded-lg shadow-lg max-h-60 overflow-y-auto">
                  {ALL_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => { chooseCategory(cat); setShowCategories(false); }}
                      className={`w-full flex items-center justify-between px-4 py-2.5 text-sm text-left hover:bg-app-hover transition ${
                        category === cat ? 'bg-blue-50 text-primary-600 font-semibold' : 'text-app-text-strong'
                      }`}
                    >
                      {cat}
                      {category === cat && (
                        <svg className="w-4 h-4 text-primary-600" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" /></svg>
                      )}
                    </button>
                  ))}
                </div>
              )}
              {fieldErrors.category ? <p className="mt-1 text-xs text-red-600">{fieldErrors.category}</p> : null}
            </div>
            {olderPricing && <div>
                <label className="block text-sm font-medium text-app-text-strong mb-2">Budget ($)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={choice.price}
                  onChange={(e) => {
                    setPrice(e.target.value);
                    if (fieldErrors.price) {
                      setFieldErrors((prev) => {
                        const next = { ...prev };
                        delete next.price;
                        return next;
                      });
                    }
                  }}
                  placeholder="50"
                  className={inputClass('price')}
                />
                {fieldErrors.price ? <p className="mt-1 text-xs text-red-600">{fieldErrors.price}</p> : null}
              </div>}
          </div>

          <JobIncludes job={job} own={isEditMode} bids={saved.taps !== JSON.stringify(taps) ? saved.bids : 0} />

          {/* When it is: what a helper's time has to fit, and what "Compare until" starts from. */}
          {showWhen && (
            <div>
              <span id="gig-when" className="mb-2 block text-sm font-medium text-app-text-strong">When (optional)</span>
              {isEditMode && (
                <p className="mb-2 text-sm text-app-text-secondary">
                  Times in {zone || 'your local time zone'}. Changing this window replaces the current time.
                  {saved.bids > 0 && <Link href={taskPath} className="ml-1 font-medium underline">Review waiting offers</Link>}
                </p>
              )}
              <div role="group" aria-labelledby="gig-when" className="flex flex-wrap items-center gap-2">
                <input type="datetime-local" aria-label="Day and time" autoFocus={isEditMode && quiet} value={from} onChange={(e) => changeBound('from', e.target.value)} className={`${inputClass('when')} !w-auto max-w-full bg-app-surface text-app-text`} data-testid="gig.from" />
                <label className="inline-flex max-w-full flex-wrap items-center gap-2 text-sm text-app-text-secondary">until
                  <input type={isEditMode ? 'datetime-local' : 'time'} aria-label={isEditMode ? 'End day and time' : undefined} value={until} disabled={!from && !isEditMode} onChange={(e) => changeBound('until', e.target.value)} className={`${inputClass('when')} !w-auto max-w-full bg-app-surface text-app-text disabled:opacity-60`} data-testid="gig.until" /></label>
              </div>
              {fieldErrors.when ? <p className="mt-1 text-xs text-red-600">{fieldErrors.when}</p> : null}
            </div>
          )}

          {!olderPricing && (
            <div>
              <PriceStep scope={scope} value={choice} onChange={(next) => {
                if (next.way !== choice.way || next.price !== choice.price) pickedWay.current = next.way;
                setChoice(next);
                setFieldErrors(({ price: _price, ...rest }) => rest);
              }} category={category} latitude={selectedLocation?.latitude} longitude={selectedLocation?.longitude} fixedWay={isEditMode} />
              {fieldErrors.price ? <p className="mt-1 text-xs text-red-600">{fieldErrors.price}</p> : null}
            </div>
          )}

          {canHandle && (
            <HandleItCard onPress={() => setSheet('instructions')} line={handled ? `${levelOf(handled.level).title}. Compare until ${momentText(fromField(handled.until ?? '') ?? compareAt).replace(' · ', ' at ')}. You’ll pick and pay.` : undefined} />
          )}

          {/* Urgency Toggle */}
          <div>
            <label className="block text-sm font-medium text-app-text-strong mb-2">Urgency</label>
            <button
              type="button"
              onClick={() => setIsUrgent(!isUrgent)}
              className={`w-full flex items-start gap-3 px-4 py-3 rounded-lg border-2 text-left transition ${
                isUrgent
                  ? 'border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950'
                  : 'border-app-border hover:border-app-border'
              }`}
            >
              <div className={`mt-0.5 w-5 h-5 rounded flex items-center justify-center border-2 transition ${
                isUrgent ? 'bg-red-600 border-red-600' : 'border-app-border'
              }`}>
                {isUrgent && (
                  <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>
                )}
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-base">⚡</span>
                  <span className={`text-sm font-semibold ${isUrgent ? 'text-red-600' : 'text-app-text-strong'}`}>Mark as Urgent</span>
                </div>
                <p className="text-xs text-app-text-secondary mt-1">Urgent tasks get highlighted and appear first in search results</p>
              </div>
            </button>
          </div>

          {/* Tags */}
          <div>
            <label className="block text-sm font-medium text-app-text-strong mb-2">Tags</label>
            <input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="e.g., plumbing, outdoor, heavy-lifting (comma-separated)"
              className={inputClass('tags')}
            />
            {tags.trim().length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {tags.split(',').map((t) => t.trim()).filter(Boolean).map((tag, idx) => (
                  <span key={`${tag}-${idx}`} className="text-xs text-primary-600 bg-blue-50 px-2 py-0.5 rounded-md font-medium">
                    #{tag}
                  </span>
                ))}
              </div>
            )}
            <p className="mt-1 text-xs text-app-text-secondary">Add tags to help people find your task</p>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="gig-deadline-date" className="block text-sm font-medium text-app-text-strong mb-2">Deadline date (optional)</label>
              <input
                id="gig-deadline-date"
                type="date"
                value={deadline}
                onChange={(e) => {
                  deadlineEdited.current = true;
                  setDeadline(e.target.value);
                  if (isEditMode && !e.target.value) setDeadlineTime('');
                }}
                className={inputClass('deadline')}
              />
              {fieldErrors.deadline ? <p className="mt-1 text-xs text-red-600">{fieldErrors.deadline}</p> : null}
            </div>
            <div>
              <label htmlFor="gig-deadline-time" className="block text-sm font-medium text-app-text-strong mb-2">Add time (optional)</label>
              <input
                id="gig-deadline-time"
                type="time"
                value={deadlineTime}
                disabled={isEditMode && !deadline}
                onChange={(e) => { deadlineEdited.current = true; setDeadlineTime(e.target.value); }}
                className={inputClass('deadlineTime')}
              />
            </div>
            {olderPricing && <div>
                <label className="block text-sm font-medium text-app-text-strong mb-2">Estimated Duration (hours)</label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={estimatedDur}
                  onChange={(e) => {
                    setEstimatedDur(e.target.value);
                    if (fieldErrors.estimated_duration) {
                      setFieldErrors((prev) => {
                        const next = { ...prev };
                        delete next.estimated_duration;
                        return next;
                      });
                    }
                  }}
                  placeholder="e.g., 2"
                  className={inputClass('estimated_duration')}
                />
                {fieldErrors.estimated_duration ? <p className="mt-1 text-xs text-red-600">{fieldErrors.estimated_duration}</p> : null}
              </div>}
          </div>

          {/* Items (for errands / pickup tasks) */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-sm font-medium text-app-text-strong">Items</label>
              <button
                type="button"
                onClick={addItem}
                className="flex items-center gap-1 text-sm text-primary-600 font-semibold hover:text-primary-700 transition"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                Add item
              </button>
            </div>
            {items.length === 0 && (
              <p className="text-xs text-app-text-secondary">Optional: add specific items for errands or pickup tasks</p>
            )}
            <div className="space-y-3">
              {items.map((item, idx) => (
                <div key={idx} className="bg-app-surface-raised border border-app-border rounded-lg p-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-app-text-secondary">Item {idx + 1}</span>
                    <button type="button" onClick={() => removeItem(idx)} className="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                    </button>
                  </div>
                  <input
                    value={item.name}
                    onChange={(e) => updateItem(idx, 'name', e.target.value)}
                    placeholder="Item name"
                    className="w-full px-3 py-1.5 border border-app-border rounded-md text-sm mb-2 focus:outline-none focus:ring-1 focus:ring-primary-500"
                  />
                  <input
                    value={item.notes}
                    onChange={(e) => updateItem(idx, 'notes', e.target.value)}
                    placeholder="Notes (size, brand, etc.)"
                    className="w-full px-3 py-1.5 border border-app-border rounded-md text-sm mb-2 focus:outline-none focus:ring-1 focus:ring-primary-500"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      value={item.budgetCap}
                      onChange={(e) => updateItem(idx, 'budgetCap', e.target.value)}
                      placeholder="Budget cap"
                      className="px-3 py-1.5 border border-app-border rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-primary-500"
                    />
                    <input
                      value={item.preferredStore}
                      onChange={(e) => updateItem(idx, 'preferredStore', e.target.value)}
                      placeholder="Preferred store"
                      className="px-3 py-1.5 border border-app-border rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-primary-500"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Cancellation Policy */}
          <div>
            <label className="block text-sm font-medium text-app-text-strong mb-2">Cancellation Policy</label>
            <div className="space-y-2">
              {[
                { value: 'flexible', label: 'Flexible', desc: 'Free cancellation anytime before work starts.', icon: '🟢' },
                { value: 'standard', label: 'Standard', desc: 'Free within 1 hour of acceptance. 5% fee after.', icon: '🟡' },
                { value: 'strict', label: 'Strict', desc: 'Free within 10 minutes of acceptance. 10% fee after.', icon: '🔴' },
              ].map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setCancellationPolicy(p.value)}
                  className={`w-full flex items-start gap-3 px-4 py-3 rounded-lg border-2 text-left transition ${
                    cancellationPolicy === p.value
                      ? 'border-primary-500 bg-primary-50'
                      : 'border-app-border hover:border-app-border'
                  }`}
                >
                  <span className="text-lg mt-0.5">{p.icon}</span>
                  <div>
                    <p className="font-medium text-app-text text-sm">{p.label}</p>
                    <p className="text-xs text-app-text-secondary">{p.desc}</p>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Media attaches in a separate request outside the quiet edit's offer check. */}
          {quiet ? (
            <p className="text-sm text-app-text-secondary">Your existing attachments will stay on the task. You can add files from the regular task editor.</p>
          ) : <FileUpload
            label="Attachments (optional)"
            accept={['image', 'video', 'document']}
            maxFiles={10}
            maxSize={100 * 1024 * 1024}
            files={mediaFiles}
            onFilesSelected={setMediaFiles}
            helperText="Upload photos, videos, or documents to help describe your task. Max 10 files."
          />}

          {/* Upload progress */}
          {uploadProgress && (
            <div className="flex items-center gap-2 text-sm text-blue-600">
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div>
              {uploadProgress}
            </div>
          )}

          <div className="pt-2">
            {!isEditMode && !scope && <BusinessesMayAnswer className="mb-3" />}
            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-primary-600 text-white py-3 rounded-lg hover:bg-primary-700 font-semibold disabled:opacity-50"
            >
              {submitting ? (uploadProgress || (isEditMode ? 'Saving…' : 'Posting…')) : (isEditMode ? 'Save Changes' : scope ? 'Review task' : 'Post Task')}
            </button>
            {scope && !isEditMode ? <button type="button" onClick={() => { void keepDraft(); }} disabled={submitting} className={`mt-1 w-full justify-center ${TEXT_BUTTON}`} data-testid="gig.saveDraft">Save draft</button> : null}
          </div>
        </form>
        )}
        {scope && !isEditMode ? (
          <ReviewTask open={sheet === 'review'} onClose={() => setSheet(null)} task={publicTask} mine={mine} level={handled?.level} posting={submitting} failure={sheet === 'review' ? error || null : null} onSaveDraft={() => { void keepDraft(); }}
            onPost={() => { reviewed.current = true; void handleSubmit(); }} />
        ) : null}
        {canHandle ? (
          <DraftInstructions key={filledBy.join()} said={filledBy} goal={{ title: publicTask.title || 'Your task', line: publicTask.line }} negotiable={negotiable} task={draftSubject({ category, requirements: job.requirements, hours: choice.hours, from: startsAt, to: endsAt, deadline: closesAt, place: selectedLocation })} open={sheet === 'instructions'} onClose={() => setSheet(null)} value={terms} onUse={(next) => { setTerms(next); setSheet(null); }} onManual={() => { setTerms(null); setSheet(null); }}
            asked={job.asked} until={compareAt} latest={startsAt ?? closesAt} />
        ) : null}
      </main>
    </div>
  );
}

function GigComposerEntry() {
  const params = useSearchParams();
  const home = params.get('sourceHomeId');
  const task = params.get('sourceTaskId');
  return home !== null || task !== null
    ? <HomeTaskGigComposer key={`${home}:${task}`} homeId={home || ''} taskId={task || ''}
        invalid={params.has('editGigId') || !!params.get('beneficiary') || !!params.get('prefill')} />
    : params.has('editGigId')
      ? <EditTask key={params.toString()} id={params.get('editGigId')} />
      : <PostTaskPageContent />;
}

function EditTask({ id }: { id: string | null }) {
  const session = useGigListSession();
  if (!stopId(id)) return <ErrorState message="Open the task you want to edit." />;
  if (session.retired) return <ErrorState message="Your session changed. Reopen the task to edit it." onRetry={() => window.location.reload()} />;
  if (!session.active) return null;
  return <PostTaskPageContent currentEdit={session.isCurrent} />;
}

export default function PostTaskPage() {
  return (
    <Suspense>
      <GigComposerEntry />
    </Suspense>
  );
}
