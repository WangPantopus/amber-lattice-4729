'use client';

import { useState, useEffect, useRef } from 'react';
import * as api from '@pantopus/api';
import { Wallet, Gift, Search, Home, Car, Wrench, MapPin, Globe, Navigation, AlertTriangle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import Image from 'next/image';
import { CATEGORIES, CONDITIONS, CONDITION_LABELS, LISTING_TYPE_TEMPLATES, type ListingTypeKey } from './constants';
import type { ListingCategory, ListingCondition, ListingLocationPrecision, ListingLayer, ListingType } from '@pantopus/types';
import { CategoryIcon } from './iconMap';
import { toast } from '@/components/ui/toast-store';
import { InlineDraftHelper } from '@/components/ai-assistant';
import { useListingDraft } from '@/hooks/useListingDraft';
import { getErrorMessage } from '@pantopus/utils';
import { EMPTY_ITEM, factsOf, handoffOf, itemProblem, type ItemDraft } from '@/components/deals/items/draft';
import FactFields from '@/components/deals/items/FactFields';
import HandoffFields from '@/components/deals/items/HandoffFields';
import { useFactList } from '@/components/deals/items/useItems';
import SellDraftSheet, { type Selling } from '@/components/deals/items/SellDraftSheet';
import { handSelling, startSelling } from '@/components/deals/items/sell';
import { listingLines } from '@/components/deals/items/draft';
import { listingPath } from '@/components/deals/items/paths';
import { dropDraft, readDraft, saveDraft as keepDraft } from '@/components/deals/drafts';
import { InfoCard } from '@/components/deals/parts';
import { useCoversFab } from '@/components/fabCover';
import { isRefusal } from '@/components/deals/words';
import { useMe } from '@/lib/me';
import { useDealItems, useItemDeals } from '@/lib/takenCareOf';
import { useRouter } from 'next/navigation';
import type { SnapSellListingBootstrap } from './snapSellTypes';

export type { SnapSellListingBootstrap };

interface CreateListingModalProps {
  onClose: () => void;
  onCreated: () => void;
  userLocation: { latitude: number; longitude: number } | null;
  userHomeId?: string | null;
  snapSellBootstrap?: SnapSellListingBootstrap | null;
  onSnapSellBootstrapConsumed?: () => void;
}

// ── Location sharing options ────────────────────────────────
type LocationMode = 'meetup' | 'neighborhood' | 'none' | 'exact';
/** What "Save draft" keeps. */
interface KeptListing { type: ListingTypeKey; title: string; description: string; price: string; category: string; condition: string; meetup: string; negotiable: boolean; location: LocationMode; item: ItemDraft }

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
  { key: 'meetup', label: 'Meetup area', description: 'Show an approximate pickup area', icon: MapPin, precision: 'approx_area' },
  { key: 'neighborhood', label: 'Area only', description: 'Show your area name, no pin', icon: Navigation, precision: 'neighborhood_only' },
  { key: 'none', label: 'Remote / Ship only', description: 'No location shown', icon: Globe, precision: 'none' },
  { key: 'exact', label: 'Exact address', description: 'Your exact location will be visible', icon: AlertTriangle, precision: 'exact_place' },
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
  const [openToTrades, setOpenToTrades] = useState(false);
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
  const [fromPhotos, setFromPhotos] = useState(false);

  // Draft auto-save
  const { saveDraft, clearDraft, draft: existingDraft, hasDraft } = useListingDraft();

  const template = selectedType ? LISTING_TYPE_TEMPLATES[selectedType] : null;
  const isFood = category === 'food_baked_goods';
  const ingredientList = ingredients.split(/[,\n]/).map((item) => item.trim()).filter(Boolean);
  // Asked of whoever offers food, not of someone looking for it
  const needsFoodDetails = isFood && selectedType !== 'wanted_request';
  const foodDetailsMissing = needsFoodDetails && (ingredientList.length === 0 || !bestByDate);
  const isFree = selectedType === 'free_item';
  const offersItem = itemsOn && template?.layer === 'goods' && selectedType !== 'wanted_request';
  const factList = useFactList({ category, kind: item.kind, text: `${title}\n${description}`, enabled: offersItem });
  const facts = offersItem && !factList.isError ? factList.data ?? null : null;
  const itemWrong = offersItem ? itemProblem(item, facts, isFree) : null;

  // "Save draft" on "Sell with Pantopus": the whole form but its photos, for this account on this device. It opens with it
  // once, and it goes when the listing is posted and on signing out.
  const account = useMe({ enabled: itemsOn }).data?.id ?? null;
  const [fromDraft, setFromDraft] = useState(false);
  const draftRead = useRef(false);
  const nothingTyped = !title && !description && !snapSellBootstrap;
  useEffect(() => {
    if (!account || draftRead.current) return;
    draftRead.current = true;
    const kept = nothingTyped ? readDraft<KeptListing>('listing', String(account))?.data : null;
    if (!kept) return;
    setSelectedType(kept.type); setTitle(kept.title); setDescription(kept.description); setPrice(kept.price); setCategory(kept.category); setCondition(kept.condition);
    setMeetupPreference(kept.meetup); setIsNegotiable(kept.negotiable); setLocationMode(kept.location); setItem({ ...EMPTY_ITEM, ...kept.item }); setFromDraft(true); setStep('form');
  }, [account, nothingTyped]);
  const keepListing = (): boolean => !!account && !!selectedType && keepDraft('listing', String(account), { type: selectedType, title, description, price, category, condition, meetup: meetupPreference, negotiable: isNegotiable, location: locationMode, item } satisfies KeptListing);
  const startOver = () => { dropDraft('listing'); setFromDraft(false); setTitle(''); setDescription(''); setPrice(''); setCategory('other'); setItem(EMPTY_ITEM); setStep('type'); };

  // Auto-save draft on field changes
  useEffect(() => {
    if (!title && !description) return;
    saveDraft({
      title, description, price, category, condition,
      meetupPreference, deliveryAvailable, openToTrades,
      isNegotiable, isAddressAttached, ingredients, bestByDate,
    });
  }, [title, description, price, category, condition, meetupPreference, deliveryAvailable, openToTrades, isNegotiable, isAddressAttached, ingredients, bestByDate, saveDraft]);

  // Restore draft on mount
  useEffect(() => {
    if (!hasDraft || !existingDraft) return;
    if (existingDraft.title) setTitle(existingDraft.title);
    if (existingDraft.description) setDescription(existingDraft.description);
    if (existingDraft.price) setPrice(existingDraft.price);
    if (existingDraft.category) setCategory(existingDraft.category);
    if (existingDraft.condition) setCondition(existingDraft.condition);
    if (existingDraft.meetupPreference) setMeetupPreference(existingDraft.meetupPreference);
    if (existingDraft.deliveryAvailable != null) setDeliveryAvailable(existingDraft.deliveryAvailable);
    if (existingDraft.openToTrades != null) setOpenToTrades(existingDraft.openToTrades);
    if (existingDraft.isNegotiable != null) setIsNegotiable(existingDraft.isNegotiable);
    if (existingDraft.ingredients) setIngredients(existingDraft.ingredients);
    if (existingDraft.bestByDate) setBestByDate(existingDraft.bestByDate);
    if (existingDraft.title || existingDraft.description) setStep('form');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Prefill from AI draft (via sessionStorage bridge) ────
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('ai_listing_draft');
      if (!raw) return;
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

  const handleSelectType = (key: ListingTypeKey) => {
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

  const handleCreate = async (sell: Selling | null = null) => {
    if (!title.trim() || !selectedType || foodDetailsMissing || itemWrong) return;
    setCreating(true);
    try {
      const locOption = LOCATION_OPTIONS.find(o => o.key === locationMode);
      const locPrecision = (locOption?.precision || 'approx_area') as ListingLocationPrecision;

      // Build location fields based on mode
      let latitude: number | undefined;
      let longitude: number | undefined;
      if ((locationMode === 'exact' || locationMode === 'meetup') && userLocation) {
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
        price: template?.requiresPrice && price ? parseFloat(price) : undefined,
        budgetMax: selectedType === 'wanted_request' && budgetMax ? parseFloat(budgetMax) : undefined,
        meetupPreference,
        deliveryAvailable,
        openToTrades,
        isNegotiable,
        ...(needsFoodDetails ? { ingredients: ingredientList, bestByDate } : {}),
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
      dropDraft('listing');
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
      toast.error(getErrorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/30 z-[1000] flex items-center justify-center p-4">
      <div className="bg-app-surface rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-app-surface border-b border-app-border px-6 py-4 flex items-center justify-between rounded-t-2xl z-10">
          <div className="flex items-center gap-3">
            {step === 'form' && (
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
              <div>
                <label className="block text-sm font-medium text-app-text-strong mb-1">Title *</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={selectedType === 'wanted_request' ? 'What are you looking for?' : 'What are you listing?'}
                  className="w-full px-3 py-2.5 rounded-lg border border-app-border text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                />
              </div>

              {/* Description */}
              <div>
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
                <div>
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
                <div>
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
                  {priceSuggestion && (
                    <p className="text-xs text-app-text-muted mt-1">
                      Suggested: ${priceSuggestion.low}&ndash;${priceSuggestion.high}
                      {priceSuggestion.basis && <span className="block">{priceSuggestion.basis}</span>}
                    </p>
                  )}
                  <label className="flex items-center gap-2 mt-2">
                    <input type="checkbox" checked={isNegotiable} onChange={(e) => setIsNegotiable(e.target.checked)} className="rounded text-primary-600" />
                    <span className="text-sm text-app-text-strong">Price is negotiable</span>
                  </label>
                </div>
              )}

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
                <div>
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

              {offersItem ? <div id="facts"><FactFields list={facts} draft={item} onChange={changeItem} failed={factList.isError} onRetry={() => { void factList.refetch(); }} /></div> : null}

              {/* Meetup preference */}
              {template?.layer === 'goods' && (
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
              {offersItem ? <HandoffFields draft={item} onChange={changeItem} big={!!facts?.needs_loading} free={isFree} shown={locationMode === 'exact'} /> : template?.layer === 'goods' && (
                <div className="space-y-2">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={deliveryAvailable} onChange={(e) => setDeliveryAvailable(e.target.checked)} className="rounded text-primary-600" />
                    <span className="text-sm text-app-text-strong">Delivery available</span>
                  </label>
                </div>
              )}

              {offersItem && sellsOn && template?.requiresPrice ? <InfoCard title="Sell with Pantopus" line="Set a private minimum and let me compare offers. You accept." onPress={() => setSelling(true)} testId="listing.sell" /> : null}

              {/* Address attachment toggle */}
              {userHomeId && (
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
              <div>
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
              <div>
                <label className="block text-sm font-medium text-app-text-strong mb-2">
                  Photos / Videos ({files.length}/10)
                </label>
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

            {offersItem && sellsOn ? (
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
            <div className="sticky bottom-0 bg-app-surface border-t border-app-border px-6 py-4 flex flex-wrap gap-3 rounded-b-2xl">
              {itemWrong ? <p role="status" className="basis-full text-[14px] font-semibold leading-5 text-app-warning" data-testid="listing.itemProblem">{itemWrong}</p> : null}
              <button
                onClick={onClose}
                className="flex-1 px-4 py-2.5 border border-app-border text-app-text-strong rounded-lg hover:bg-app-hover font-medium text-sm"
              >
                Cancel
              </button>
              <button
                onClick={() => { void handleCreate(); }}
                disabled={!title.trim() || foodDetailsMissing || !!itemWrong || creating}
                className="flex-1 px-4 py-2.5 bg-primary-600 text-white rounded-lg hover:bg-primary-700 font-medium text-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {creating ? 'Creating...' : 'Create Listing'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
