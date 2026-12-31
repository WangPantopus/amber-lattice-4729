'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import * as api from '@pantopus/api';
import { Wallet, Gift, Search, Home, Car, Wrench, MapPin, Globe, Navigation, AlertTriangle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import Image from 'next/image';
import { CATEGORIES, CONDITIONS, CONDITION_LABELS, LISTING_TYPE_TEMPLATES, type ListingTypeKey } from './constants';
import type { ListingCategory, ListingCondition, ListingLocationPrecision, ListingLayer, ListingType } from '@pantopus/types';
import { CategoryIcon } from './iconMap';
import { toast } from '@/components/ui/toast-store';
import TradesSwitch from '@/components/trades/TradesSwitch';
import { InlineDraftHelper } from '@/components/ai-assistant';
import { getErrorMessage } from '@pantopus/utils';
import type { dealItems, privateItems } from '@pantopus/api';
import { EMPTY_ITEM, factsOf, handoffOf, itemDraft, itemProblem, type ItemDraft } from '@/components/deals/items/draft';
import FactFields from '@/components/deals/items/FactFields';
import HandoffFields from '@/components/deals/items/HandoffFields';
import { useFactList } from '@/components/deals/items/useItems';
import SellDraftSheet, { type Selling } from '@/components/deals/items/SellDraftSheet';
import { handSelling, startSelling } from '@/components/deals/items/sell';
import { listingLines } from '@/components/deals/items/draft';
import { listingPath } from '@/components/deals/items/paths';
import { dropDraft, readDraft, saveDraft as keepDraft } from '@/components/deals/drafts';
import { InfoCard, centsOf } from '@/components/deals/parts';
import { privatePath } from '@/components/deals/private/handOffer';
import PrivateReview, { MOST_PRIVATE_PHOTOS, type Begun } from '@/components/deals/private/PrivateReview';
import { CHANGE_OFF, filesOf, isChangeOff, takeReplacing } from '@/components/deals/private/replacing';
import WhoCanSee, { NO_PRIVATE_TERMS, PrivateTermsFields, type PrivateTerms } from '@/components/deals/private/WhoCanSee';
import { useReadBack } from '@/components/deals/Permission';
import { usePinned } from '@/components/deals/usePinned';
import { usePrivateAgain } from '@/components/deals/private/usePrivate';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { windowsProblem } from '@/components/deals/WindowFields';
import { useCoversFab } from '@/components/fabCover';
import { useHeld } from '@/components/deals/useHeld';
import { codeOf, isRefusal } from '@/components/deals/words';
import { useMe } from '@/lib/me';
import YouReceive from '@/components/deals/items/YouReceive';
import { useDealItems, useDealPrivate, useItemDeals } from '@/lib/takenCareOf';
import { useRouter } from 'next/navigation';
import type { SnapSellListingBootstrap } from './snapSellTypes';

export type { SnapSellListingBootstrap };

interface CreateListingModalProps {
  onClose: () => void;
  onCreated: () => void;
  userLocation: { latitude: number; longitude: number } | null;
  /** The town that place is in, as others read it on the listing: never an address. */
  areaName?: string | null;
  userHomeId?: string | null;
  snapSellBootstrap?: SnapSellListingBootstrap | null;
  onSnapSellBootstrapConsumed?: () => void;
}

// ── Location sharing options ────────────────────────────────
type LocationMode = 'meetup' | 'neighborhood' | 'none' | 'exact';
/** What is kept of a listing that isn't posted yet, for this account on this device: everything typed, but its photos. */
interface KeptListing {
  type: ListingTypeKey; title: string; description: string; price: string; category: string; condition: string; meetup: string; negotiable: boolean; location: LocationMode; item: ItemDraft;
  budget?: string; delivery?: boolean; ingredients?: string; bestBy?: string; trades?: { on: boolean; wish: string };
}
/** How long typing has to rest before it is kept. */
const KEEP_AFTER_MS = 500;

const LOCATION_MODE_DEFAULTS: Record<string, LocationMode> = {
  sell_item: 'meetup',
  free_item: 'meetup',
  wanted_request: 'neighborhood',
  rent_sublet: 'meetup',
  vehicle_sale: 'meetup',
  vehicle_rent: 'meetup',
  service_gig: 'none',
};

const LOCATION_OPTIONS: { key: LocationMode; label: string; description: string; icon: LucideIcon; precision: string }[] = [
  { key: 'meetup', label: 'Meetup area', description: 'Buyers see a pin near it, not at it. Never your address.', icon: MapPin, precision: 'approx_area' },
  { key: 'neighborhood', label: 'Area only', description: 'Show your area name, no pin', icon: Navigation, precision: 'neighborhood_only' },
  { key: 'none', label: 'Remote / Ship only', description: 'No location shown', icon: Globe, precision: 'none' },
  { key: 'exact', label: 'Exact address', description: 'Buyers see a pin near it. You share the address yourself, after you say yes.', icon: AlertTriangle, precision: 'exact_place' },
];

const MEETUP_OPTIONS: { key: string; label: string }[] = [
  { key: 'porch_pickup', label: 'Porch Pickup' },
  { key: 'public_meetup', label: 'Public Meetup' },
  { key: 'flexible', label: 'Flexible' },
];

const TYPE_CARDS: { key: ListingTypeKey; label: string; icon: LucideIcon; description: string }[] = [
  { key: 'sell_item', label: 'Sell Item', icon: Wallet, description: 'List something for sale' },
  { key: 'free_item', label: 'Give Away', icon: Gift, description: 'Give something away for free' },
  { key: 'wanted_request', label: 'Wanted', icon: Search, description: 'Request something you need' },
  { key: 'rent_sublet', label: 'Rent / Sublet', icon: Home, description: 'Rent or sublet a space' },
  { key: 'vehicle_sale', label: 'Sell Vehicle', icon: Car, description: 'Sell a car, truck, or bike' },
  { key: 'vehicle_rent', label: 'Rent Vehicle', icon: Car, description: 'Rent out a car, truck, or bike' },
  { key: 'service_gig', label: 'Offer Service', icon: Wrench, description: 'Offer a skill or service' },
];

export default function CreateListingModal({
  onClose,
  onCreated,
  userLocation,
  areaName,
  userHomeId,
  snapSellBootstrap,
  onSnapSellBootstrapConsumed,
}: CreateListingModalProps) {
  // Step state
  const [step, setStep] = useState<'type' | 'form'>('type');
  const [selectedType, setSelectedType] = useState<ListingTypeKey | null>(null);

  // Form fields
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('other');
  const [price, setPrice] = useState('');
  const [budgetMax, setBudgetMax] = useState('');
  const [condition, setCondition] = useState('good');
  const [files, setFiles] = useState<File[]>([]);
  const [isAddressAttached, setIsAddressAttached] = useState(false);
  const [locationMode, setLocationMode] = useState<LocationMode>('meetup');
  const [creating, setCreating] = useState(false);

  // New fields for mobile parity
  const [meetupPreference, setMeetupPreference] = useState('flexible');
  const [deliveryAvailable, setDeliveryAvailable] = useState(false);
  const [trades, setTrades] = useState({ on: false, wish: '' });
  const [isNegotiable, setIsNegotiable] = useState(false);
  // Food & Baked Goods: the server refuses an offer of food without ingredients and a best-by date
  const [ingredients, setIngredients] = useState('');
  const [bestByDate, setBestByDate] = useState('');
  const [priceSuggestion, setPriceSuggestion] = useState<{ low: number; high: number; basis?: string } | null>(null);

  // What the seller confirms about it, and how it changes hands (while `deal_items` is on): only for things offered.
  const itemsOn = useDealItems().on;
  useCoversFab(itemsOn);
  const [item, setItem] = useState<ItemDraft>(EMPTY_ITEM);
  const changeItem = (part: Partial<ItemDraft>) => setItem((now) => ({ ...now, ...part }));
  // "Sell with Pantopus", over this form: what it is told stays there, never in the draft that is kept.
  const router = useRouter();
  const sellsOn = useItemDeals().on;
  const [selling, setSelling] = useState(false);
  // "Who can see it" (while `deal_private` is on): a public listing until somebody chooses otherwise. `replacing`: what it takes the place of, as it was reviewed.
  const privateOn = useDealPrivate().on;
  const [audience, setAudience] = useState<privateItems.Audience>('public');
  const [hiddenTerms, setHiddenTerms] = useState<PrivateTerms>(NO_PRIVATE_TERMS);
  const [reviewing, setReviewing] = useState(false);
  const [replacing, setReplacing] = useState<privateItems.AudienceReview | null>(null);
  const [suggested, setSuggested] = useState<Record<string, dealItems.FactValue>>({});
  const [copying, setCopying] = useState<{ left: number; missing: number } | null>(null);
  /** "Private match" is chosen and can't be had: nothing may be posted (17-founder-review.md, 1.1). */
  const [stuck, setStuck] = useState(false);
  const begun = useRef<Begun | null>(null);
  const privateAgain = usePrivateAgain();
  const footer = useRef<HTMLDivElement>(null);
  const pinned = usePinned(footer, itemsOn);
  /** What it takes the place of changed while this form was filled in: the server's sentence, over what ends now. */
  const [changedLine, setChangedLine] = useState<string | null>(null);
  /** What ends is something else now: the next press waits until it can have been read. */
  const heldForEnds = useHeld(replacing?.review_key);
  const [fromPhotos, setFromPhotos] = useState(false);
  const replaceRead = useRef(false);
  const replacesOne = useRef(false);
  useEffect(() => {
    if (replaceRead.current) return;
    replaceRead.current = true;
    const review = takeReplacing();
    if (!review) return;
    replacesOne.current = true;
    const { form } = review;
    const free = form.free ?? form.isFree ?? false;
    const cents = form.price_cents ?? (form.price != null ? Math.round(form.price * 100) : null);
    setReplacing(review); setAudience(review.to);
    setSelectedType(free ? 'free_item' : 'sell_item'); setStep('form');
    setTitle(form.title); setDescription(form.description); /* None: this one can't be a private match, and its seller chooses another. */ setCategory(form.category ?? ''); if (form.condition) setCondition(form.condition); setPrice(cents ? String(cents / 100) : '');
    const kept = itemDraft({ facts: Object.entries(form.item?.facts ?? {}).map(([key, value]) => ({ key, value })) } as unknown as dealItems.ItemBlock);
    const windows = form.pickup_windows ?? form.handoff?.pickup?.windows ?? [];
    setItem({ ...EMPTY_ITEM, kind: form.item?.kind ?? null, answers: kept.answers, ...(review.to === 'public' && windows.length ? { pickup: true, pickupTimes: windows } : {}) });
    if (windows.length) setHiddenTerms((now) => ({ ...now, windows }));
    setSuggested(form.suggested ?? {});
    if (!form.photos.length) return;
    setCopying({ left: form.photos.length, missing: 0 });
    void filesOf(form.photos).then(({ files: copied, missing }) => { setFiles((now) => [...copied, ...now].slice(0, 10)); setCopying(missing ? { left: 0, missing } : null); });
  }, []);

  const template = selectedType ? LISTING_TYPE_TEMPLATES[selectedType] : null;
  const isFood = category === 'food_baked_goods';
  const ingredientList = ingredients.split(/[,\n]/).map((item) => item.trim()).filter(Boolean);
  // Asked of whoever offers food, not of someone looking for it
  const needsFoodDetails = isFood && selectedType !== 'wanted_request';
  const foodDetailsMissing = needsFoodDetails && (ingredientList.length === 0 || !bestByDate);
  const isFree = selectedType === 'free_item';
  /** Trades are for a thing with a price, not for a gift or a wish. */
  const tradable = selectedType === 'sell_item' && template?.layer === 'goods' && audience !== 'private';
  const offersItem = itemsOn && template?.layer === 'goods' && selectedType !== 'wanted_request';
  const factList = useFactList({ category, kind: item.kind, text: `${title}\n${description}`, enabled: offersItem });
  // What was confirmed for people it fits only is proposed again, never taken along.
  const facts = useMemo(() => { const list = offersItem && !factList.isError ? factList.data ?? null : null; return list && Object.keys(suggested).length ? { ...list, facts: list.facts.map((fact) => (fact.key in suggested ? { ...fact, suggested: suggested[fact.key] } : fact)) } : list; }, [offersItem, factList.isError, factList.data, suggested]);
  /** Only a thing one sells or gives away can be a private match. */
  const isThing = selectedType === 'sell_item' || selectedType === 'free_item';
  // Once it is chosen it stays, also when the switch goes off meanwhile: this form never becomes a public one by itself, and the server says why it can't go up.
  const hidden = isThing && audience === 'private';
  const choosesAudience = isThing && !replacing && (hidden || (privateOn && offersItem));
  const itemWrong = replacing && !category ? 'Choose a category.' : offersItem ? (hidden ? itemProblem({ ...item, pickup: false, delivery: false }, facts, isFree) ?? windowsProblem(hiddenTerms.windows, 'Add at least one time people can come by.') : itemProblem(item, facts, isFree)) : null;
  // What is left of the price and of the least offer, by the server alone, while they type.
  const sums = useReadBack(hidden && !isFree && centsOf(price) ? JSON.stringify([price, hiddenTerms.min]) : null, () => api.privateItems.previewPrivate({
    title: '', description: '', category: category || 'other', free: false, price_cents: centsOf(price), min_net_cents: hiddenTerms.min.trim() ? centsOf(hiddenTerms.min) : null, photo_file_ids: [], pickup_windows: [],
  }));
  /** From private to public on this form: what was confirmed for people it fits is proposed again, never taken along. */
  const chooseAudience = (next: privateItems.Audience) => {
    if (next === 'public' && audience === 'private') {
      // Read from what was answered, not from the questions: this category may have none, and the answers would come back with another one.
      const said = Object.fromEntries(Object.entries(item.answers).map(([key, value]): [string, dealItems.FactValue] => [key, typeof value === 'object' ? { w: Number(value.w), d: Number(value.d), h: Number(value.h) } : /^\d+$/.test(value) ? Number(value) : value]));
      setSuggested((was) => ({ ...was, ...said }));
      setItem((now) => ({ ...now, answers: {} }));
    }
    setAudience(next);
    if (stuck && next === 'public') goTo('title');
  };
  const photosOnly = files.filter((file) => file.type.startsWith('image/')).slice(0, MOST_PRIVATE_PHOTOS);

  // What was typed stays when the page is closed or reloaded, and "Save draft" on "Sell with Pantopus" says so: the whole form but its
  // photos, for this account on this device. The form opens with it, and it goes when the listing is posted and on signing out.
  const account = useMe().data?.id ?? null;
  const [fromDraft, setFromDraft] = useState(false);
  const draftRead = useRef(false);
  /** It was opened with something of its own: photos that were just taken, or what the assistant wrote. */
  const [opensWithMore] = useState(() => !!snapSellBootstrap || (typeof window !== 'undefined' && !!sessionStorage.getItem('ai_listing_draft')));
  const nothingTyped = !title && !description && !opensWithMore;
  useEffect(() => {
    if (!account || draftRead.current) return;
    draftRead.current = true;
    // A form that takes the place of something is about that thing, whatever was kept from another day.
    if (replacesOne.current) return;
    const kept = nothingTyped ? readDraft<KeptListing>('listing', String(account))?.data : null;
    if (!kept || !(kept.type in LISTING_TYPE_TEMPLATES)) return;
    setSelectedType(kept.type); setTitle(kept.title); setDescription(kept.description); setPrice(kept.price); setCategory(kept.category); setCondition(kept.condition);
    setMeetupPreference(kept.meetup); setIsNegotiable(kept.negotiable); setTrades(kept.trades ?? { on: false, wish: '' }); setLocationMode(kept.location); setItem({ ...EMPTY_ITEM, ...kept.item }); setFromDraft(true); setStep('form');
    setBudgetMax(kept.budget ?? ''); setDeliveryAvailable(!!kept.delivery); setIngredients(kept.ingredients ?? ''); setBestByDate(kept.bestBy ?? '');
  }, [account, nothingTyped]);
  // What only people it fits may see isn't left on this device, and neither is what was private until now.
  const mayKeep = !!account && !!selectedType && !hidden && !replacing;
  const keepListing = (): boolean => mayKeep && keepDraft('listing', String(account), {
    type: selectedType, title, description, price, category, condition, meetup: meetupPreference, negotiable: isNegotiable, location: locationMode, item,
    budget: budgetMax, delivery: deliveryAvailable, ingredients, bestBy: bestByDate, trades,
  } satisfies KeptListing);
  const startOver = () => { dropDraft('listing'); setFromDraft(false); setTitle(''); setDescription(''); setPrice(''); setBudgetMax(''); setIngredients(''); setBestByDate(''); setCategory('other'); setItem(EMPTY_ITEM); setTrades({ on: false, wish: '' }); setStep('type'); };

  // Kept while it is typed, and once more as the form closes. Posted, there is nothing to keep.
  const posted = useRef(false);
  const keepNow = useRef(() => {});
  useEffect(() => { keepNow.current = () => { if (!posted.current && (title || description)) keepListing(); }; });
  useEffect(() => {
    if (hidden) { if (!replacing) dropDraft('listing'); return undefined; }
    if (!title && !description) return undefined;
    const rest = setTimeout(() => keepNow.current(), KEEP_AFTER_MS);
    return () => clearTimeout(rest);
  }, [title, description, price, budgetMax, category, condition, selectedType, meetupPreference, deliveryAvailable, isNegotiable, trades, locationMode, item, ingredients, bestByDate, hidden, replacing]);
  useEffect(() => () => keepNow.current(), []);
  /** It is up: what was kept of it goes. What takes the place of something leaves another draft alone. */
  const clearDraft = () => { posted.current = true; if (!replacing) dropDraft('listing'); };

  // ── Prefill from AI draft (via sessionStorage bridge) ────
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('ai_listing_draft');
      if (!raw || replacesOne.current) return;
      sessionStorage.removeItem('ai_listing_draft');
      const draft = JSON.parse(raw);
      if (draft.title) setTitle(draft.title);
      if (draft.description) setDescription(draft.description);
      if (draft.price != null) setPrice(String(draft.price));
      if (draft.category) setCategory(draft.category);
      if (draft.condition) setCondition(draft.condition);
      // Skip to form step if we have content
      if (draft.title || draft.description) setStep('form');
    } catch { /* ignore parse errors */ }
  }, []);

  // Clear on every comparison change; a late response cannot restore another area's hint.
  useEffect(() => {
    let cancelled = false;
    setPriceSuggestion(null);
    if (!category || category === 'other' || category === 'all' || !userLocation
      || !selectedType || !['sell_item', 'vehicle_sale'].includes(selectedType)) return;
    api.listings.getPriceSuggestion({
      category, lat: userLocation.latitude, lng: userLocation.longitude, condition: condition || undefined,
    }).then(({ suggestion }) => {
      if (!cancelled) setPriceSuggestion(suggestion);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [category, condition, selectedType, userLocation?.latitude, userLocation?.longitude]);

  // Apply Snap & Sell (FAB) bootstrap once when parent passes it
  useEffect(() => {
    if (!snapSellBootstrap) return;
    const b = snapSellBootstrap;
    setFiles(b.files);
    setFromPhotos(b.files.length > 0 && !!b.title);
    if (b.title) setTitle(b.title);
    if (b.description) setDescription(b.description);
    if (b.category) setCategory(b.category);
    if (b.condition) setCondition(b.condition);
    if (b.price != null) setPrice(b.price);
    if (b.budgetMax != null) setBudgetMax(b.budgetMax);
    if (b.meetupPreference) setMeetupPreference(b.meetupPreference);
    if (b.deliveryAvailable != null) setDeliveryAvailable(b.deliveryAvailable);
    if (b.priceSuggestion !== undefined) setPriceSuggestion(b.priceSuggestion);
    if (b.listingType && b.listingType in LISTING_TYPE_TEMPLATES) {
      setSelectedType(b.listingType);
      if (b.listingType === 'vehicle_sale' || b.listingType === 'vehicle_rent') {
        setCategory('vehicles');
      } else if (b.category === 'food_baked_goods' && LISTING_TYPE_TEMPLATES[b.listingType].layer !== 'goods') {
        // As when the type is picked by hand: no category picker shows for it, so food would stay unseen
        setCategory('other');
      }
      setLocationMode(LOCATION_MODE_DEFAULTS[b.listingType] || 'meetup');
    } else {
      setSelectedType(null);
    }
    setStep(b.needsTypeStep ? 'type' : 'form');
    onSnapSellBootstrapConsumed?.();
  }, [snapSellBootstrap, onSnapSellBootstrapConsumed]);

  const handleSelectType = async (key: ListingTypeKey) => {
    if (audience === 'private' && key !== 'sell_item' && key !== 'free_item') {
      if (!(await askFirst({ title: 'This kind is always public', description: 'Anyone looking nearby can find it, with your name on it. Nothing is posted yet.', confirmLabel: 'Go on as public', cancelLabel: 'Go back' }))) return;
      chooseAudience('public');
    }
    setSelectedType(key);
    // Auto-set category for vehicles
    if (key === 'vehicle_sale' || key === 'vehicle_rent') {
      setCategory('vehicles');
    } else if (isFood && LISTING_TYPE_TEMPLATES[key].layer !== 'goods') {
      // Rentals and services have no category picker, so a food pick made before would stay unseen
      setCategory('other');
    }
    // Set default location mode per listing type
    setLocationMode(LOCATION_MODE_DEFAULTS[key] || 'meetup');
    setStep('form');
  };

  /** What ends, read once more; what was typed stays. True when it is something else now. */
  const readEndsAgain = async (): Promise<boolean> => {
    if (!replacing) return false;
    try {
      const next = await api.privateItems.reviewAudience(replacing.from, replacing.to);
      setReplacing({ ...next, form: replacing.form });
      return next.review_key !== replacing.review_key;
    } catch {
      return false;
    }
  };
  /** From a problem in the review to its part of this form. */
  const goTo = (field: string) => {
    setReviewing(false);
    setTimeout(() => {
      const part = document.querySelector<HTMLElement>(`[data-part~="${field}"]`);
      part?.scrollIntoView({ block: 'center' });
      // The field itself; a button only where there is none. Over a description stands one that writes it.
      (part?.querySelector<HTMLElement>('input:not([type="file"]), textarea, select') ?? part?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
    }, 350);
  };

  const handleCreate = async (sell: Selling | null = null) => {
    // Nothing goes up for everybody from a form that says "Private match".
    if (!title.trim() || !selectedType || foodDetailsMissing || itemWrong || audience === 'private') return;
    setCreating(true); setChangedLine(null);
    try {
      const locOption = LOCATION_OPTIONS.find(o => o.key === locationMode);
      const locPrecision = (locOption?.precision || 'approx_area') as ListingLocationPrecision;

      // Build location fields based on mode
      let latitude: number | undefined;
      let longitude: number | undefined;
      if (locationMode !== 'none' && userLocation) {
        latitude = userLocation.latitude;
        longitude = userLocation.longitude;
      }

      const data: Parameters<typeof api.listings.createListing>[0] = {
        title: title.trim(),
        description: description.trim() || undefined,
        category: category as ListingCategory,
        condition: template?.requiresCondition ? (condition as ListingCondition) : undefined,
        listingType: selectedType as ListingType,
        layer: template?.layer as ListingLayer,
        isFree: selectedType === 'free_item',
        isWanted: selectedType === 'wanted_request',
        isAddressAttached,
        homeId: isAddressAttached ? (userHomeId ?? undefined) : undefined,
        locationPrecision: locPrecision,
        latitude,
        longitude,
        locationName: locationMode === 'none' ? undefined : areaName ?? undefined,
        price: template?.requiresPrice && price ? parseFloat(price) : undefined,
        budgetMax: selectedType === 'wanted_request' && budgetMax ? parseFloat(budgetMax) : undefined,
        meetupPreference,
        deliveryAvailable,
        openToTrades: tradable && trades.on,
        tradePreferences: tradable && trades.on && trades.wish.trim() ? trades.wish.trim() : undefined,
        isNegotiable,
        ...(needsFoodDetails ? { ingredients: ingredientList, bestByDate } : {}),
        ...(privateOn ? { audience } : {}),
        ...(replacing?.to === 'public' ? { replaces: { id: replacing.from.id, review_key: replacing.review_key } } : {}),
        ...(offersItem ? { item: factsOf(item, facts) ?? undefined, handoff: handoffOf(item, { big: !!facts?.needs_loading, free: isFree }) ?? undefined, deliveryAvailable: item.delivery } : {}),
      } as any;

      const sentAt = Date.now();
      const newListing = await api.listings.createListing(data).then((result) => result?.listing, async (error) => {
        // Only the answer may have got lost: a listing of theirs that has just come in says so, and nothing is posted twice.
        if (!itemsOn || isRefusal(error)) throw error;
        const mine = await api.listings.getMyListings({ limit: 10 }).catch(() => null);
        if (!mine) throw new Error('I couldn’t confirm that. Look at Your listings before you try again.');
        const there = mine.listings.find((one) => one.title === data.title && Date.parse(one.created_at) > sentAt - 5000);
        if (!there) throw error;
        return there;
      });

      let photosUploadFailed = false;
      if (newListing?.id && files.length > 0) {
        try {
          await api.upload.uploadListingMedia(newListing.id, files);
        } catch {
          photosUploadFailed = true;
        }
      }

      clearDraft();
      // With the same tap, and only if the server reads the very same permission for the listing as it is posted.
      const sells = sell && newListing?.id ? await startSelling(newListing.id, sell.terms, sell.shown) : null;
      if (sells === false && sell && newListing?.id) handSelling(newListing.id, sell.draft);
      if (photosUploadFailed) {
        toast.warning('Listing created, but some photos failed to upload. You can add photos by editing the listing.');
      } else {
        toast.success(sells ? (sell?.terms.auto ? 'Your listing is live. I compare its offers, and accept only what you allowed.' : 'Your listing is live. I compare its offers, and you accept.') : sells === false ? 'Your listing is live. Look at your instructions once more.' : 'Your listing is live.');
      }
      onCreated();
      onClose();
      if (sells !== null && newListing?.id) router.push(listingPath(newListing.id));
    } catch (err: unknown) {
      const already = replacing && codeOf(err) === 'ALREADY_PUBLIC' ? (err as { data?: { listing_id?: string } }).data?.listing_id : undefined;
      if (already) {
        clearDraft();
        toast.info(`${getErrorMessage(err)} Look at its photos.`);
        onCreated(); onClose();
        router.push(listingPath(already));
        return;
      }
      if (replacing && ['AUDIENCE_CHANGED', 'AUDIENCE_BLOCKED'].includes(codeOf(err) ?? '')) { await readEndsAgain(); setChangedLine(getErrorMessage(err)); return; }
      toast.error(replacing && isChangeOff(err) ? CHANGE_OFF : getErrorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  const form = (
    <div data-testid="listing.form" className={`fixed bg-black/30 ${itemsOn ? 'inset-x-0 bottom-0 top-14 z-[45]' : 'inset-0 z-[1000]'} flex items-center justify-center p-4`}>
      <div className={`bg-app-surface rounded-2xl w-full max-w-2xl ${itemsOn ? 'max-h-full' : 'max-h-[90vh]'} overflow-y-auto`}>
        {/* Header */}
        <div className="sticky top-0 bg-app-surface border-b border-app-border px-6 py-4 flex items-center justify-between rounded-t-2xl z-10">
          <div className="flex items-center gap-3">
            {step === 'form' && !replacing && (
              <button
                onClick={() => setStep('type')}
                className="text-app-text-muted hover:text-app-text-secondary"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
              </button>
            )}
            <h2 className="text-xl font-semibold text-app-text">
              {step === 'type' ? 'What would you like to do?' : template?.label || 'Create Listing'}
            </h2>
          </div>
          <button onClick={onClose} className="text-app-text-muted hover:text-app-text-secondary">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Step 1: Choose type */}
        {step === 'type' && (
          <div className="p-6 grid grid-cols-2 sm:grid-cols-3 gap-3">
            {TYPE_CARDS.map((type) => (
              <button
                key={type.key}
                onClick={() => handleSelectType(type.key)}
                className="flex flex-col items-center gap-2 p-4 rounded-xl border border-app-border hover:border-primary-300 hover:bg-primary-50 transition text-center"
              >
                <type.icon className="w-8 h-8" />
                <span className="text-sm font-semibold text-app-text">{type.label}</span>
                <span className="text-[11px] text-app-text-secondary">{type.description}</span>
              </button>
            ))}
          </div>
        )}

        {/* Step 2: Form */}
        {step === 'form' && (
          <>
            <div className="p-6 space-y-5">
              {fromDraft ? <p className="text-sm text-app-text-secondary" data-testid="listing.fromDraft">From your draft. Add your photos again. <button type="button" onClick={startOver} className="font-semibold text-primary-600 hover:underline">Start over</button></p> : null}
              {/* Title */}
              <div data-part="title">
                <label className="block text-sm font-medium text-app-text-strong mb-1">Title *</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={selectedType === 'wanted_request' ? 'What are you looking for?' : 'What are you listing?'}
                  className="w-full px-3 py-2.5 rounded-lg border border-app-border text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                />
              </div>

              {/* Description */}
              <div data-part="description">
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-app-text-strong">Description</label>
                  <InlineDraftHelper
                    mode="listing"
                    compact
                    seed={title}
                    context={{ listingType: selectedType || undefined, category, existingTitle: title || undefined }}
                    onDraft={(fields) => {
                      if (fields.title) setTitle(fields.title);
                      if (fields.description) setDescription(fields.description);
                      if (fields.price) setPrice(fields.price);
                    }}
                  />
                </div>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Add details..."
                  rows={3}
                  className="w-full px-3 py-2.5 rounded-lg border border-app-border text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 resize-none"
                />
              </div>

              {/* Category (for goods/vehicles) */}
              {(template?.layer === 'goods') && (
                <div data-part="category">
                  <label className="block text-sm font-medium text-app-text-strong mb-2">Category</label>
                  <div className="flex flex-wrap gap-2">
                    {CATEGORIES.slice(1).map((c) => (
                      <button
                        key={c.key}
                        onClick={() => setCategory(c.key)}
                        className={`px-3 py-1.5 rounded-full text-sm font-medium transition ${
                          category === c.key
                            ? 'bg-primary-600 text-white'
                            : 'bg-app-surface-sunken text-app-text-strong hover:bg-app-hover'
                        }`}
                      >
                        <CategoryIcon name={c.emoji} className="w-4 h-4 inline-block" /> {c.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* What the server needs from whoever offers food */}
              {needsFoodDetails && (
                <>
                  <div>
                    <label htmlFor="listing-ingredients" className="block text-sm font-medium text-app-text-strong mb-1">Ingredients *</label>
                    <textarea
                      id="listing-ingredients"
                      value={ingredients}
                      onChange={(e) => setIngredients(e.target.value)}
                      placeholder="Flour, butter, eggs..."
                      rows={2}
                      className="w-full px-3 py-2.5 rounded-lg border border-app-border text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 resize-none"
                    />
                    <p className="text-xs text-app-text-muted mt-1">Separate them with commas.</p>
                  </div>
                  <div>
                    <label htmlFor="listing-best-by" className="block text-sm font-medium text-app-text-strong mb-1">Best by *</label>
                    <input
                      id="listing-best-by"
                      type="date"
                      value={bestByDate}
                      onChange={(e) => setBestByDate(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-lg border border-app-border text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                    />
                  </div>
                </>
              )}

              {/* Price (for sell/rent/gig types) */}
              {template?.requiresPrice && (
                <div data-part="price_cents">
                  <label className="block text-sm font-medium text-app-text-strong mb-1">Price</label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-app-text-muted text-sm">$</span>
                    <input
                      value={price}
                      onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ''))}
                      placeholder="0.00"
                      inputMode="decimal"
                      className="w-full pl-7 pr-3 py-2.5 rounded-lg border border-app-border text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                    />
                  </div>
                  {!hidden && offersItem && !isFree ? <YouReceive cents={centsOf(price)} className="mt-1.5" /> : null}
                  {hidden && sums.read?.sums?.ask && price ? <p role="status" className={`mt-1.5 text-sm font-semibold text-app-text ${sums.settled ? '' : 'opacity-50'}`} data-testid="listing.sum">{sums.read.sums.ask.line}</p> : null}
                  {priceSuggestion && (
                    <p className="text-xs text-app-text-muted mt-1">
                      Suggested: ${priceSuggestion.low}&ndash;${priceSuggestion.high}
                      {priceSuggestion.basis && <span className="block">{priceSuggestion.basis}</span>}
                    </p>
                  )}
                  {hidden ? null : <label className="flex items-center gap-2 mt-2">
                    <input type="checkbox" checked={isNegotiable} onChange={(e) => setIsNegotiable(e.target.checked)} className="rounded text-primary-600" />
                    <span className="text-sm text-app-text-strong">Price is negotiable</span>
                  </label>}
                </div>
              )}

              {tradable ? <TradesSwitch value={trades} onChange={setTrades} /> : null}

              {/* Budget max (for wanted) */}
              {selectedType === 'wanted_request' && (
                <div>
                  <label className="block text-sm font-medium text-app-text-strong mb-1">Max Budget (optional)</label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-app-text-muted text-sm">$</span>
                    <input
                      value={budgetMax}
                      onChange={(e) => setBudgetMax(e.target.value.replace(/[^0-9.]/g, ''))}
                      placeholder="0.00"
                      inputMode="decimal"
                      className="w-full pl-7 pr-3 py-2.5 rounded-lg border border-app-border text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                    />
                  </div>
                </div>
              )}

              {/* Condition (for goods/vehicles) */}
              {template?.requiresCondition && (
                <div data-part="condition">
                  <label className="block text-sm font-medium text-app-text-strong mb-2">Condition</label>
                  <div className="flex flex-wrap gap-2">
                    {CONDITIONS.map((key) => (
                      <button
                        key={key}
                        onClick={() => setCondition(key)}
                        className={`px-3 py-1.5 rounded-full text-sm font-medium transition ${
                          condition === key
                            ? 'bg-primary-600 text-white'
                            : 'bg-app-surface-sunken text-app-text-strong hover:bg-app-hover'
                        }`}
                      >
                        {CONDITION_LABELS[key]}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {choosesAudience ? <div data-part="audience"><WhoCanSee category={category} free={isFree} value={audience} onChange={chooseAudience} onStuck={setStuck} onCategory={() => goTo('category')} /></div> : null}

              {offersItem ? <div id="facts" data-part="item"><FactFields sees={hidden ? 'Only people it fits will see your answer. It stays a private match.' : undefined} list={facts} draft={item} onChange={changeItem} failed={factList.isError} onRetry={() => { void factList.refetch(); }} /></div> : null}

              {hidden ? <div data-part="min_net_cents floor_cents pickup_windows access_kind"><PrivateTermsFields terms={hiddenTerms} onChange={(part) => setHiddenTerms((now) => ({ ...now, ...part }))} priceCents={isFree ? null : centsOf(price)} sum={sums.read?.sums?.least?.line ?? null} settled={sums.settled} wrong={sums.settled ? sums.read?.problems.find((one) => one.field === 'min_net_cents')?.line : undefined} /></div> : null}

              {/* Meetup preference */}
              {template?.layer === 'goods' && !hidden && (
                <div>
                  <label className="block text-sm font-medium text-app-text-strong mb-2">Meetup Preference</label>
                  <div className="flex flex-wrap gap-2">
                    {MEETUP_OPTIONS.map((opt) => (
                      <button key={opt.key} type="button" onClick={() => setMeetupPreference(opt.key)}
                        className={`px-3 py-1.5 rounded-full text-sm font-medium transition ${meetupPreference === opt.key ? 'bg-primary-600 text-white' : 'bg-app-surface-sunken text-app-text-strong hover:bg-app-hover'}`}>
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Delivery toggle. "Open to trades / swaps" is hidden until trades have a
                  full flow: buyers can't propose one yet and sellers can't answer one. */}
              {hidden ? null : offersItem ? <HandoffFields draft={item} onChange={changeItem} big={!!facts?.needs_loading} free={isFree} shown={locationMode === 'exact'} /> : template?.layer === 'goods' && (
                <div className="space-y-2">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={deliveryAvailable} onChange={(e) => setDeliveryAvailable(e.target.checked)} className="rounded text-primary-600" />
                    <span className="text-sm text-app-text-strong">Delivery available</span>
                  </label>
                </div>
              )}

              {offersItem && !hidden && !replacing && sellsOn && template?.requiresPrice ? <InfoCard title="Sell with Pantopus" line="Set a private minimum and let me compare offers. You accept." onPress={() => setSelling(true)} testId="listing.sell" /> : null}

              {/* Address attachment toggle */}
              {userHomeId && !hidden && (
                <div className="flex items-center justify-between p-3 rounded-lg bg-green-50 border border-green-200">
                  <div>
                    <p className="text-sm font-medium text-green-800">Attach to My Address</p>
                    <p className="text-xs text-green-600">Exact address shared after an offer is accepted</p>
                  </div>
                  <button
                    onClick={() => setIsAddressAttached(!isAddressAttached)}
                    className={`w-10 h-6 rounded-full transition relative ${
                      isAddressAttached ? 'bg-green-600' : 'bg-gray-300'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 w-5 h-5 bg-app-surface rounded-full shadow transition ${
                        isAddressAttached ? 'left-[18px]' : 'left-0.5'
                      }`}
                    />
                  </button>
                </div>
              )}

              {/* Location sharing */}
              <div className={hidden ? 'hidden' : undefined}>
                <label className="block text-sm font-medium text-app-text-strong mb-2">Location Sharing</label>
                <div className="space-y-1.5">
                  {LOCATION_OPTIONS.filter(opt => opt.key !== 'exact' || isAddressAttached).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setLocationMode(opt.key)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg border text-left transition ${
                        locationMode === opt.key
                          ? 'border-primary-500 bg-primary-50 ring-1 ring-primary-500'
                          : 'border-app-border hover:bg-app-hover'
                      }`}
                    >
                      <opt.icon className={`w-4 h-4 flex-shrink-0 ${
                        opt.key === 'exact' ? 'text-amber-500' : 'text-app-text-muted'
                      }`} />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-app-text">{opt.label}</p>
                        <p className={`text-xs ${opt.key === 'exact' ? 'text-amber-600' : 'text-app-text-muted'}`}>
                          {opt.description}
                        </p>
                      </div>
                      <div className={`ml-auto w-4 h-4 rounded-full border-2 flex-shrink-0 ${
                        locationMode === opt.key
                          ? 'border-primary-600 bg-primary-600'
                          : 'border-gray-300'
                      }`}>
                        {locationMode === opt.key && (
                          <div className="w-full h-full flex items-center justify-center">
                            <div className="w-1.5 h-1.5 rounded-full bg-white" />
                          </div>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Media upload */}
              <div data-part="photo_file_ids">
                <label className="block text-sm font-medium text-app-text-strong mb-2">
                  {hidden ? `Photos (${photosOnly.length}/${MOST_PRIVATE_PHOTOS})` : `Photos / Videos (${files.length}/10)`}
                </label>
                {copying?.left ? <p role="status" className="mb-2 text-sm text-app-text-secondary">Adding your photos…</p> : null}
                {copying?.missing ? <p role="status" className="mb-2 text-sm font-semibold text-app-warning" data-testid="listing.photosMissing">{copying.missing === 1 ? 'One photo couldn’t be added. Add it here again.' : `${copying.missing} photos couldn’t be added. Add them here again.`}</p> : null}
                {hidden && files.length > photosOnly.length ? <p className="mb-2 text-sm text-app-text-secondary">A private match has up to {MOST_PRIVATE_PHOTOS} photos and no videos. The others are left out.</p> : null}
                <div className="flex flex-wrap gap-3">
                  {files.map((file, i) => (
                    <div key={i} className="relative w-20 h-20 rounded-lg overflow-hidden bg-app-surface-sunken border border-app-border">
                      {/* unoptimized: local blob URL */}
                      <Image src={URL.createObjectURL(file)} alt="" width={80} height={80} className="w-full h-full object-cover" unoptimized />
                      <button
                        onClick={() => setFiles(prev => prev.filter((_, idx) => idx !== i))}
                        className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/60 text-white text-xs flex items-center justify-center hover:bg-black/80"
                      >
                        x
                      </button>
                    </div>
                  ))}
                  {files.length < 10 && (
                    <label className="w-20 h-20 rounded-lg border-2 border-dashed border-app-border flex items-center justify-center cursor-pointer hover:border-gray-400 transition">
                      <svg className="w-6 h-6 text-app-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                      </svg>
                      <input
                        type="file"
                        multiple
                        accept="image/*,video/*"
                        className="hidden"
                        onChange={(e) => {
                          const newFiles = Array.from(e.target.files || []);
                          setFiles(prev => [...prev, ...newFiles].slice(0, 10));
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>
            </div>

            {hidden ? (
              <PrivateReview
                open={reviewing}
                form={{
                  title: title.trim(), description: description.trim(), category, condition: template?.requiresCondition ? condition : null, free: isFree, price_cents: isFree ? null : centsOf(price), min_net_cents: hiddenTerms.min.trim() ? centsOf(hiddenTerms.min) : null,
                  item: factsOf(item, facts), pickup_windows: hiddenTerms.windows, access_kind: hiddenTerms.access, replaces: replacing ? { listing_id: replacing.from.id, review_key: replacing.review_key } : null,
                }}
                files={photosOnly}
                begun={begun}
                onStale={readEndsAgain}
                onFix={goTo}
                onGone={() => { setReviewing(false); privateAgain(); }}
                onClose={() => setReviewing(false)}
                onUp={(id, postLeft) => { clearDraft(); if (postLeft) toast.warning('It’s a private match now, but a post where you shared it is still there. Delete it yourself.'); else toast.success(replacing ? 'It’s a private match now.' : 'It’s up. Pantopus tells you when someone wants it.'); onCreated(); onClose(); router.push(privatePath(id)); }}
              />
            ) : null}
            {offersItem && sellsOn && !hidden ? (
              <SellDraftSheet
                open={selling}
                listing={{ title: title.trim(), category, kind: facts?.kind ?? null, price: price ? parseFloat(price) : null, handoff: itemWrong ? null : handoffOf(item, { big: !!facts?.needs_loading, free: isFree }), location: userLocation }}
                photos={fromPhotos ? `${CONDITION_LABELS[condition] ?? condition} condition` : null}
                lines={listingLines({ price, condition: CONDITION_LABELS[condition] ?? condition, category: CATEGORIES.find((one) => one.key === category)?.label ?? category, draft: item, facts, photos: files.length })}
                description={description}
                posting={creating}
                blocked={title.trim().length < 3 ? 'The listing needs a title first.' : !price ? 'Name a price on the listing first.' : foodDetailsMissing ? 'Say what’s in it and by when it’s best.' : itemWrong}
                onClose={(saved) => {
                  setSelling(false);
                  if (!saved) return;
                  if (keepListing()) { toast.success('Draft saved on this device. Photos and your minimum aren’t kept with it.'); onClose(); } else toast.error('This browser doesn’t keep drafts. Nothing was saved.');
                }}
                onPost={(sell) => { void handleCreate(sell); }}
              />
            ) : null}

            {/* Footer */}
            <div ref={footer} className={`${pinned ? 'sticky' : 'relative'} bottom-0 bg-app-surface border-t border-app-border px-6 py-4 flex flex-wrap gap-3 rounded-b-2xl`}>
              {replacing?.to === 'public' && (changedLine || replacing.problems.length) ? <div className="basis-full"><InfoCard tone="warn" title={replacing.problems[0]?.line ?? changedLine ?? ''} status testId="listing.changed" /></div> : null}
              {replacing?.to === 'public' ? <div className="basis-full"><InfoCard tone="warn" title="What ends" testId="listing.ends"><ul className="mt-1 space-y-1 text-[14px] leading-5 text-app-text">{replacing.ends.map((line) => <li key={line}>{line}</li>)}</ul></InfoCard></div> : null}
              {stuck ? <button type="button" onClick={() => goTo('audience')} className="min-h-[44px] basis-full text-left text-[14px] font-semibold leading-5 text-app-warning" data-testid="listing.stuck">It can’t go up as a private match. Choose what to do under “Who can see it” ›</button> : null}
              {itemWrong ? <p role="status" className="basis-full text-[14px] font-semibold leading-5 text-app-warning" data-testid="listing.itemProblem">{itemWrong}</p> : null}
              <button
                onClick={onClose}
                className="flex-1 px-4 py-2.5 border border-app-border text-app-text-strong rounded-lg hover:bg-app-hover font-medium text-sm"
              >
                Cancel
              </button>
              <button
                onClick={() => { if (hidden) setReviewing(true); else void handleCreate(); }}
                data-testid="listing.create"
                disabled={!title.trim() || foodDetailsMissing || !!itemWrong || creating || stuck || heldForEnds || !!copying?.left || (replacing?.to === 'public' && replacing.problems.length > 0)}
                className="flex-1 px-4 py-2.5 bg-primary-600 text-white rounded-lg hover:bg-primary-700 font-medium text-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {creating ? 'Creating...' : hidden ? 'Review it' : replacing ? 'Make it a public listing' : 'Create Listing'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
  // While `deal_items` is on it is drawn on document.body, as the app's sheets are: inside the page the lower bar covered its last button. Below the upper bar,
  // over the lower one (z-40), and under the sheets it opens (z-50).
  return itemsOn ? createPortal(form, document.body) : form;
}
