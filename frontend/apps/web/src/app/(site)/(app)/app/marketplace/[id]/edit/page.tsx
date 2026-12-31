'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { Gift, Trash2, MapPin, Navigation, Globe, AlertTriangle } from 'lucide-react';
import Image from 'next/image';
import { CONDITIONS, CONDITION_LABELS } from '@pantopus/ui-utils';
import type { ListingDetail } from '@pantopus/types';
import LocationPicker, { type SelectedLocation } from '@/components/LocationPicker';
import { CategoryIcon } from '../../iconMap';
import { toast } from '@/components/ui/toast-store';
import { CATEGORIES } from '../../constants';
import { fetchMe } from '@/lib/me';
import { EMPTY_ITEM, itemChange, itemDraft, itemOf, itemProblem, type ItemDraft } from '@/components/deals/items/draft';
import FactFields from '@/components/deals/items/FactFields';
import HandoffFields from '@/components/deals/items/HandoffFields';
import { useFactList } from '@/components/deals/items/useItems';
import { dealItems } from '@pantopus/api';

// ── Location sharing options ────────────────────────────────
type LocationMode = 'meetup' | 'neighborhood' | 'none' | 'exact';

const LOCATION_OPTIONS: { key: LocationMode; label: string; description: string; icon: typeof MapPin; precision: string }[] = [
  { key: 'meetup', label: 'Meetup area', description: 'Buyers see a pin near it, not at it. Never your address.', icon: MapPin, precision: 'approx_area' },
  { key: 'neighborhood', label: 'Area only', description: 'Show your area name, no pin', icon: Navigation, precision: 'neighborhood_only' },
  { key: 'none', label: 'Remote / Ship only', description: 'No location shown', icon: Globe, precision: 'none' },
  { key: 'exact', label: 'Exact address', description: 'Buyers see a pin near it. You share the address yourself, after you say yes.', icon: AlertTriangle, precision: 'exact_place' },
];

function precisionToLocationMode(precision: string | undefined): LocationMode {
  switch (precision) {
    case 'exact_place': return 'exact';
    case 'approx_area': return 'meetup';
    case 'neighborhood_only': return 'neighborhood';
    case 'none': return 'none';
    default: return 'meetup';
  }
}

export default function EditListingPage() {
  const router = useRouter();
  const params = useParams();
  const listingId = params.id as string;

  // ── Page state ──────────────────────────────────────────────
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // ── Form fields ─────────────────────────────────────────────
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('other');
  const [categoryBefore, setCategoryBefore] = useState('other');
  const [price, setPrice] = useState('');
  const [isFree, setIsFree] = useState(false);
  const [condition, setCondition] = useState('good');
  // Food & Baked Goods: what buyers read about it. Someone looking for food (Wanted) gives neither.
  const [isWanted, setIsWanted] = useState(false);
  const [isNegotiable, setIsNegotiable] = useState(false);
  // "Open to trades" and what the seller would like.
  const [openToTrades, setOpenToTrades] = useState(false);
  const [tradePreferences, setTradePreferences] = useState('');
  /** What they would pay at most, for something wanted: it has no price. */
  const [budgetMax, setBudgetMax] = useState('');
  const [ingredients, setIngredients] = useState('');
  const [bestByDate, setBestByDate] = useState('');
  const needsFoodDetails = category === 'food_baked_goods' && !isWanted;
  const ingredientList = ingredients.split(/[,\n]/).map((item) => item.trim()).filter(Boolean);
  const foodDetailsMissing = needsFoodDetails && (ingredientList.length === 0 || !bestByDate);

  // ── Facts, pickup and delivery (only on a listing whose server has them) ──
  const [before, setBefore] = useState<dealItems.ItemBlock | null>(null);
  const [item, setItem] = useState<ItemDraft>(EMPTY_ITEM);
  const [isGoods, setIsGoods] = useState(false);
  const changeItem = (part: Partial<ItemDraft>) => setItem((now) => ({ ...now, ...part }));
  const offersItem = !!before && isGoods && !isWanted;
  const factList = useFactList({ category, kind: item.kind, text: `${title}\n${description}`, enabled: offersItem });
  const facts = offersItem && !factList.isError ? factList.data ?? null : null;
  const itemWrong = offersItem ? itemProblem(item, facts, isFree) : null;

  // ── Media ───────────────────────────────────────────────────
  const [existingMedia, setExistingMedia] = useState<string[]>([]);
  const [newFiles, setNewFiles] = useState<File[]>([]);

  // ── Location ────────────────────────────────────────────────
  const [location, setLocation] = useState<SelectedLocation | null>(null);
  /** The place as the form opened with it: left alone, it isn't sent back. */
  const [placeBefore, setPlaceBefore] = useState<{ location: SelectedLocation | null; mode: LocationMode } | null>(null);
  const [locationMode, setLocationMode] = useState<LocationMode>('meetup');

  // ── Load listing & guard owner ──────────────────────────────
  useEffect(() => {
    const token = getAuthToken();
    if (!token) { router.push('/login'); return; }

    (async () => {
      try {
        const [listingResult, userResult] = await Promise.all([
          api.listings.getListing(listingId),
          fetchMe(),
        ]);

        const listing = ((listingResult as Record<string, any>)?.listing ?? listingResult) as ListingDetail;
        const user = userResult as { id?: string | number };

        // Guard: redirect if not the owner
        if (!listing || !user?.id || String(user.id) !== String(listing.user_id)) {
          router.replace(`/app/marketplace/${listingId}`);
          return;
        }

        // Pre-fill form
        setTitle(listing.title || '');
        setDescription(listing.description || '');
        setCategory(listing.category || 'other');
        setCategoryBefore(listing.category || 'other');
        setCondition(listing.condition || 'good');
        setIsFree(!!listing.is_free);
        setPrice(listing.price != null && !listing.is_free ? String(listing.price) : '');
        setIsWanted(!!listing.is_wanted);
        setIsNegotiable(!!listing.is_negotiable);
        setOpenToTrades(!!listing.open_to_trades);
        setTradePreferences(listing.trade_preferences || '');
        setBudgetMax(Number(listing.budget_max) > 0 ? String(listing.budget_max) : '');
        setIngredients((listing.ingredients || []).join(', '));
        setBestByDate(listing.best_by_date || '');
        setExistingMedia(listing.media_urls || []);
        setBefore(itemOf(listing));
        setItem(itemDraft(itemOf(listing)));
        setIsGoods(!listing.layer || listing.layer === 'goods');

        // Pre-fill location mode from stored precision
        setLocationMode(precisionToLocationMode(listing.location_precision));

        // Pre-fill location if available
        let place: SelectedLocation | null = null;
        if (listing.latitude != null && listing.longitude != null) {
          place = {
            mode: 'address',
            latitude: listing.latitude,
            longitude: listing.longitude,
            address: (listing as { location_address?: string | null }).location_address || listing.location_name || '',
            city: null,
            state: null,
            zip: null,
            label: listing.location_name || listing.location_address || 'Listing location',
          };
          setLocation(place);
        }
        setPlaceBefore({ location: place, mode: precisionToLocationMode(listing.location_precision) });
      } catch (err) {
        console.error('Failed to load listing for editing:', err);
        router.replace('/app/marketplace');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listingId]);

  // "Add it" and "Say when" on the listing lead to their part of this form, once it is drawn.
  const partsReady = offersItem && (!!facts || factList.isError);
  useEffect(() => {
    const part = window.location.hash.slice(1);
    if (partsReady && ['facts', 'handoff'].includes(part)) document.getElementById(part)?.scrollIntoView({ block: 'start' });
  }, [partsReady]);

  // ── Save ────────────────────────────────────────────────────
  const handleSave = async () => {
    if (!title.trim() || foodDetailsMissing || itemWrong) return;
    setSaving(true);

    try {
      const data: Record<string, any> = {
        title: title.trim(),
        // Emptied is said too, or the old words would stay.
        description: description.trim(),
        category,
        condition,
        ...(isWanted ? {} : { isFree, isNegotiable: isNegotiable && !isFree }),
      };

      if (isWanted) {
        // Emptied, it is said as 0: a budget that is left out stays as it was.
        data.budgetMax = parseFloat(budgetMax) || 0;
      } else {
        // Without a price it says none: an emptied one doesn't stay behind either.
        data.price = isFree ? 0 : parseFloat(price) || null;
      }

      // Offers that were made already stay when trades are switched off.
      if (!isWanted && !isFree) {
        data.openToTrades = openToTrades;
        data.tradePreferences = tradePreferences.trim();
      }

      if (needsFoodDetails) {
        data.ingredients = ingredientList;
        data.bestByDate = bestByDate;
      }

      // Only what was changed here goes out, and only over the facts this form was opened with: a correction made elsewhere
      // meanwhile is never undone without a word.
      if (offersItem && before) {
        const change = itemChange(item, facts, before, isFree);
        if (change && category === categoryBefore) {
          const after = await dealItems.saveItem(listingId, { ...change.item, ...(change.handoff === undefined ? {} : { handoff: change.handoff }), facts_version: before.facts_version });
          setBefore(after);
        } else if (change) {
          // Another kind of thing: its facts can only be saved together with the category.
          if ((await dealItems.getItem(listingId)).facts_version !== before.facts_version) throw Object.assign(new Error('The listing changed. Look at it before you go on.'), { code: 'LISTING_CHANGED' });
          if (change.item) data.item = change.item;
          if (change.handoff !== undefined) data.handoff = change.handoff;
        }
      }

      // Existing media that wasn't removed
      data.mediaUrls = existingMedia;

      // Location — respect the user's location mode choice
      const locOption = LOCATION_OPTIONS.find(o => o.key === locationMode);
      const samePlace = placeBefore?.location === location && placeBefore?.mode === locationMode;
      if (!samePlace) data.locationPrecision = locOption?.precision || 'approx_area';

      const town = [location?.city, location?.state].filter(Boolean).join(', ') || null;
      if (samePlace) {
        // Nothing about the place was touched: it stays as it is.
      } else if (locationMode !== 'none' && location) {
        // "Area only" has its place too, which only the server knows: people around find it, and read the town.
        data.latitude = location.latitude;
        data.longitude = location.longitude;
        // The name is public. An address goes into it only when the seller chose to show the exact one.
        const before = location === placeBefore?.location && !/\d/.test(location.label ?? '') && location.label !== 'Listing location' ? location.label : null;
        data.locationName = locationMode === 'exact' ? location.label || location.address : town ?? before;
        data.locationAddress = location.address;
      } else {
        data.latitude = null;
        data.longitude = null;
        // Nothing of a place stays behind on one that has none.
        data.locationName = null;
      }

      await api.listings.updateListing(listingId, data);

      // Upload new media if any
      if (newFiles.length > 0) {
        await api.upload.uploadListingMedia(listingId, newFiles);
      }

      router.push(`/app/marketplace/${listingId}`);
    } catch (err: unknown) {
      const changedElsewhere = (err as { code?: string; data?: { code?: string } } | null)?.code === 'LISTING_CHANGED' || (err as { data?: { code?: string } } | null)?.data?.code === 'LISTING_CHANGED';
      if (changedElsewhere) {
        const now = await dealItems.getItem(listingId).catch(() => null);
        if (now) { setBefore(now); setItem(itemDraft(now)); }
        toast.error('The facts or hours were changed somewhere else. They show as they are now: make your change again.');
        document.getElementById('facts')?.scrollIntoView({ block: 'start' });
      } else toast.error(err instanceof Error ? err.message : 'Failed to update listing');
    } finally {
      setSaving(false);
    }
  };

  // ── Delete ──────────────────────────────────────────────────
  const handleDelete = async () => {
    setDeleting(true);
    try {
      await api.listings.deleteListing(listingId);
      router.push('/app/marketplace');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete listing');
    } finally {
      setDeleting(false);
      setShowDeleteConfirm(false);
    }
  };

  // ── Remove existing media thumbnail ─────────────────────────
  const removeExistingMedia = (idx: number) => {
    setExistingMedia(prev => prev.filter((_, i) => i !== idx));
  };

  // ── Remove new file thumbnail ───────────────────────────────
  const removeNewFile = (idx: number) => {
    setNewFiles(prev => prev.filter((_, i) => i !== idx));
  };

  const totalMedia = existingMedia.length + newFiles.length;

  // ── Loading state ───────────────────────────────────────────
  if (loading) {
    return (
      <div className="min-h-[calc(100vh-64px)] flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600 mx-auto" />
          <p className="mt-4 text-app-text-secondary">Loading listing...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-64px)]">
      <main className="max-w-2xl mx-auto px-4 sm:px-6 py-6">
        {/* ── Header ──────────────────────────────────────────── */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <button
              onClick={() => router.back()}
              className="flex items-center gap-1.5 text-sm text-app-text-secondary hover:text-app-text"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
              Back
            </button>
            <h1 className="text-xl font-semibold text-app-text">Edit Listing</h1>
          </div>
        </div>

        {/* ── Form ────────────────────────────────────────────── */}
        <div className="bg-app-surface rounded-xl border border-app-border overflow-hidden">
          <div className="p-6 space-y-5">
            {/* Title */}
            <div>
              <label className="block text-sm font-medium text-app-text-strong mb-1">Title *</label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="What are you listing?"
                className="w-full px-3 py-2.5 rounded-lg border border-app-border text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
              />
            </div>

            {/* Description */}
            <div>
              <label className="block text-sm font-medium text-app-text-strong mb-1">Description</label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Add details about your item..."
                rows={4}
                className="w-full px-3 py-2.5 rounded-lg border border-app-border text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 resize-none"
              />
            </div>

            {/* Category chips */}
            <div>
              <label className="block text-sm font-medium text-app-text-strong mb-2">Category</label>
              <div className="flex flex-wrap gap-2">
                {/* The first one is "All", which is a filter and no category */}
                {CATEGORIES.slice(1).map((c) => (
                  <button
                    key={c.key}
                    type="button"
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

            {/* What buyers of food need to know */}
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

            {/* Max budget (for wanted), as on the form it was posted with */}
            {isWanted ? (
              <div>
                <label htmlFor="listing-budget-max" className="block text-sm font-medium text-app-text-strong mb-1">Max Budget (optional)</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-app-text-muted text-sm">$</span>
                  <input
                    id="listing-budget-max"
                    value={budgetMax}
                    onChange={(e) => setBudgetMax(e.target.value.replace(/[^0-9.]/g, ''))}
                    placeholder="0.00"
                    inputMode="decimal"
                    className="w-full pl-7 pr-3 py-2.5 rounded-lg border border-app-border text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                  />
                </div>
              </div>
            ) : null}

            {/* Price + Free toggle */}
            {isWanted ? null : <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-sm font-medium text-app-text-strong">Price</label>
                <button
                  type="button"
                  onClick={() => setIsFree(!isFree)}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-medium transition ${
                    isFree
                      ? 'bg-green-700 text-white'
                      : 'bg-green-50 text-green-700 border border-green-200'
                  }`}
                >
                  <Gift className="w-4 h-4 inline-block" /> Free
                </button>
              </div>
              {!isFree && (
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
              )}
              {isFree ? null : (
                <label className="flex items-center gap-2 mt-2">
                  <input type="checkbox" checked={isNegotiable} onChange={(e) => setIsNegotiable(e.target.checked)} className="rounded text-primary-600" />
                  <span className="text-sm text-app-text-strong">Price is negotiable</span>
                </label>
              )}
            </div>}

            {isWanted || isFree ? null : (
              <div className="rounded-xl border border-app-border p-3">
                <label className="flex items-start gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-app-text-strong">Open to trades</span>
                    <span className="block text-sm text-app-text-secondary">People can offer you something of theirs instead of money. You always choose.</span>
                  </span>
                  <input type="checkbox" role="switch" checked={openToTrades} onChange={(e) => setOpenToTrades(e.target.checked)} className="mt-1 h-5 w-5 rounded text-primary-600" data-testid="edit.openToTrades" />
                </label>
                {openToTrades ? (
                  <label className="mt-3 block text-sm font-medium text-app-text-strong">What would you like? (optional)
                    <textarea value={tradePreferences} onChange={(e) => setTradePreferences(e.target.value)} maxLength={500} rows={2} placeholder="A sturdy stool, plants, kitchen things"
                      className="mt-1 w-full resize-none rounded-lg border border-app-border px-3 py-2.5 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500" data-testid="edit.tradePreferences" />
                  </label>
                ) : null}
              </div>
            )}

            {/* Condition chips */}
            <div>
              <label className="block text-sm font-medium text-app-text-strong mb-2">Condition</label>
              <div className="flex flex-wrap gap-2">
                {CONDITIONS.map((key) => (
                  <button
                    key={key}
                    type="button"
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

            {offersItem ? (
              <>
                <div id="facts" className="scroll-mt-20"><FactFields list={facts} draft={item} onChange={changeItem} failed={factList.isError} onRetry={() => { void factList.refetch(); }} /></div>
                <div id="handoff" className="scroll-mt-20"><HandoffFields draft={item} onChange={changeItem} big={!!facts?.needs_loading} free={isFree} shown={locationMode === 'exact'} /></div>
              </>
            ) : null}

            {/* Location sharing mode */}
            <div>
              <label className="block text-sm font-medium text-app-text-strong mb-2">Location Sharing</label>
              <div className="space-y-1.5">
                {LOCATION_OPTIONS.map((opt) => (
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

              {/* Every place but none: "Area only" needs to know the area */}
              {locationMode !== 'none' && (
                <div className="mt-3">
                  <LocationPicker value={location} onChange={setLocation} />
                </div>
              )}
            </div>

            {/* Media ──────────────────────────────────────────── */}
            <div>
              <label className="block text-sm font-medium text-app-text-strong mb-2">
                Photos / Videos ({totalMedia}/10)
              </label>
              <div className="flex flex-wrap gap-3">
                {/* Existing media thumbnails */}
                {existingMedia.map((url, i) => (
                  <div key={`existing-${i}`} className="relative w-20 h-20 rounded-lg overflow-hidden bg-app-surface-sunken border border-app-border">
                    <Image src={url} alt="" width={80} height={80} sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw" quality={80} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => removeExistingMedia(i)}
                      className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/60 text-white text-xs flex items-center justify-center hover:bg-black/80"
                    >
                      ×
                    </button>
                  </div>
                ))}

                {/* New file thumbnails */}
                {newFiles.map((file, i) => (
                  <div key={`new-${i}`} className="relative w-20 h-20 rounded-lg overflow-hidden bg-app-surface-sunken border border-app-border">
                    {/* unoptimized: local blob URL */}
                    <Image src={URL.createObjectURL(file)} alt="" width={80} height={80} className="w-full h-full object-cover" unoptimized />
                    <button
                      type="button"
                      onClick={() => removeNewFile(i)}
                      className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/60 text-white text-xs flex items-center justify-center hover:bg-black/80"
                    >
                      ×
                    </button>
                    {/* New badge */}
                    <span className="absolute bottom-0.5 left-0.5 px-1 py-0.5 bg-primary-600 text-white text-[9px] font-bold rounded">
                      NEW
                    </span>
                  </div>
                ))}

                {/* Add button */}
                {totalMedia < 10 && (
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
                        const files = Array.from(e.target.files || []);
                        const maxNew = 10 - totalMedia;
                        setNewFiles(prev => [...prev, ...files.slice(0, maxNew)]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                )}
              </div>
            </div>
          </div>

          {/* ── Footer actions ─────────────────────────────────── */}
          {itemWrong ? <p role="status" className="px-6 pb-3 text-[14px] font-semibold leading-5 text-app-warning" data-testid="listing.itemProblem">{itemWrong}</p> : null}
          <div className="border-t border-app-border px-6 py-4 flex items-center justify-between">
            {/* Delete button */}
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              className="px-4 py-2 text-red-600 border border-red-200 rounded-lg text-sm font-medium hover:bg-red-50 transition"
            >
              Delete Listing
            </button>

            {/* Save / Cancel */}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => router.back()}
                className="px-4 py-2.5 border border-app-border text-app-text-strong rounded-lg hover:bg-app-hover font-medium text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={!title.trim() || foodDetailsMissing || !!itemWrong || saving}
                className="px-6 py-2.5 bg-primary-600 text-white rounded-lg hover:bg-primary-700 font-medium text-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      </main>

      {/* ── Delete Confirmation Dialog ──────────────────────────── */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 bg-black/30 z-50 flex items-center justify-center p-4" onClick={() => setShowDeleteConfirm(false)}>
          <div className="bg-app-surface rounded-2xl w-full max-w-sm" onClick={e => e.stopPropagation()}>
            <div className="p-6 text-center">
              <div className="mb-3 flex justify-center"><Trash2 className="w-10 h-10 text-red-500" /></div>
              <h3 className="text-lg font-semibold text-app-text mb-2">Delete this listing?</h3>
              <p className="text-sm text-app-text-secondary">
                This action cannot be undone. The listing and all its data will be permanently removed.
              </p>
            </div>
            <div className="px-6 py-4 border-t border-app-border flex gap-3">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                className="flex-1 px-4 py-2 border border-app-border text-app-text-strong rounded-lg font-medium text-sm hover:bg-app-hover"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="flex-1 px-4 py-2 bg-red-600 text-white rounded-lg font-medium text-sm hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
