'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, Check, ChevronLeft, Home as HomeIcon, Info, Lock } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import type {
  AddressCheckResult,
  NormalizedAddress as VerifiedNormalizedAddress,
  PropertySuggestionsResponse,
  ValidateAddressResponse,
} from '@pantopus/api';
import AddressAutocomplete from '@/components/AddressAutocomplete';
import MailVerificationFlow from '@/components/address/MailVerificationFlow';
import PrivacyPromise from '@/components/place/PrivacyPromise';
import { useHomeCreation } from '@/components/homes/creation/useHomeCreation';
import { CountyCheckNote, CountyPageLink, FloorPlanNote, QuickQuestion } from '@/components/homes/HouseholdFacts';
import { validHomeCreationInput, type HomeCreationInput } from '@/components/homes/creation/homeCreationModel';
import HomeCreationRecoveryView from '@/components/homes/creation/HomeCreationRecoveryView';
import { validHomeResidencyInput, type HomeResidencyInput } from '@/components/homes/creation/homeResidencySubmissionModel';
import { useFeatureFlagState } from '@/hooks/useFeatureFlag';
import { useMyHomeCenter } from '@/lib/myHomes';

type NormalizedAddress = {
  address: string;
  city: string;
  state: string;
  zipcode: string;
  zip_code?: string;
  // None until the address check answers, for an address typed by hand; some addresses have no point at all.
  latitude?: number | null;
  longitude?: number | null;
  label?: string;
};

type AutocompleteNormalizedAddress = {
  address: string;
  city: string;
  state: string;
  zipcode: string;
  zip_code?: string;
  latitude?: number | null;
  longitude?: number | null;
  label?: string;
  verified: boolean;
  source: string;
};

type AddressStepUpRequirement = {
  addressId: string;
  reason: string | null;
};

function buildAddressLabel(address: string, city: string, state: string, zipcode: string, unit?: string) {
  const cityStateZip = [city, [state, zipcode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [address, unit, cityStateZip].filter(Boolean).join(', ');
}

function getApiErrorCode(error: unknown): string | null {
  const err = error as { code?: unknown; data?: { code?: unknown } };
  if (typeof err?.code === 'string') return err.code;
  if (typeof err?.data?.code === 'string') return err.data.code;
  return null;
}

function getApiErrorMessage(error: unknown, fallback: string): string {
  const err = error as {
    message?: unknown;
    data?: { message?: unknown; error?: unknown };
  };

  if (typeof err?.data?.message === 'string' && err.data.message.trim()) return err.data.message;
  if (typeof err?.data?.error === 'string' && err.data.error.trim()) return err.data.error;
  if (typeof err?.message === 'string' && err.message.trim()) return err.message;
  return fallback;
}

const HOME_TYPES = [
  { value: 'house', label: 'House', icon: '🏠' },
  { value: 'apartment', label: 'Apartment', icon: '🏢' },
  { value: 'condo', label: 'Condo', icon: '🏬' },
  { value: 'townhouse', label: 'Townhouse', icon: '🏘️' },
  { value: 'studio', label: 'Studio', icon: '🛏️' },
  { value: 'rv', label: 'RV', icon: '🚐' },
  { value: 'mobile_home', label: 'Mobile Home', icon: '🏡' },
  { value: 'trailer', label: 'Trailer', icon: '🏕️' },
  { value: 'multi_unit', label: 'Multi-Unit', icon: '🏗️' },
  { value: 'other', label: 'Other', icon: '📍' },
];

const AMENITIES_OPTIONS = [
  { key: 'washer_dryer', label: 'Washer / Dryer', icon: '🧺' },
  { key: 'dishwasher', label: 'Dishwasher', icon: '🍽️' },
  { key: 'garage', label: 'Garage', icon: '🚗' },
  { key: 'pool', label: 'Pool', icon: '🏊' },
  { key: 'yard', label: 'Yard', icon: '🌳' },
  { key: 'ac', label: 'A/C', icon: '❄️' },
  { key: 'fireplace', label: 'Fireplace', icon: '🔥' },
  { key: 'ev_charger', label: 'EV Charger', icon: '⚡' },
  { key: 'security_system', label: 'Security System', icon: '🔒' },
  { key: 'pet_friendly', label: 'Pet Friendly', icon: '🐾' },
  { key: 'basement', label: 'Basement', icon: '🏚️' },
  { key: 'attic', label: 'Attic', icon: '🏠' },
];

const STEPS = [
  { id: 1, label: 'Location', icon: '📍' },
  { id: 2, label: 'Details', icon: '🏠' },
  { id: 3, label: 'Setup', icon: '⚙️' },
  { id: 4, label: 'Review', icon: '✅' },
];

// While the county record can't be read yet, Add Home asks again after 2 s, then twice as long each time up to
// 15 s, for half an hour. Each ask waits up to 8 s on the server, so a long outage costs one ask about every 23 s.
const LOOKUP_RETRY_FIRST_MS = 2_000;
const LOOKUP_RETRY_MOST_MS = 15_000;
const LOOKUP_RETRY_FOR_MS = 30 * 60_000;

export default function NewHomePage() {
  const recovery = useHomeCreation();
  const [lastActor, setLastActor] = useState<string | null>(null);
  useEffect(() => { if (recovery.actorId) setLastActor(recovery.actorId); }, [recovery.actorId]);
  // A changed account gets a fresh ordinary form. Backgrounding hides recovery
  // details while retaining this account's unsubmitted form only in memory.
  return <NewHomeWizard key={recovery.actorId || lastActor || 'opening'} recovery={recovery} />;
}

function NewHomeWizard({ recovery }: { recovery: ReturnType<typeof useHomeCreation> }) {
  const router = useRouter();
  const [rental, setRental] = useState(false);
  useEffect(() => { setRental(new URLSearchParams(window.location.search).get('rental') === '1'); }, []);
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [validatingAddress, setValidatingAddress] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // "My home doesn't have a unit number" — survives the revalidate it triggers,
  // resets with the address. Sent to the server as no_unit_attestation.
  const [noUnitAttested, setNoUnitAttested] = useState(false);
  // USPS couldn't confirm the unit or hasn't answered. The person has seen why; the next press
  // continues on this same answer, and any change to the address clears it.
  const [postalNotice, setPostalNotice] = useState<{ text: string; validation: ValidateAddressResponse } | null>(null);

  // Step 1 — Location
  const [addressText, setAddressText] = useState('');
  useEffect(() => {
    const savedId = new URLSearchParams(window.location.search).get('savedPlace');
    if (!savedId) return;
    let cancelled = false;
    api.savedPlaces.getSavedPlaces().then(({ savedPlaces }) => {
      const place = savedPlaces.find((p) => p.id === savedId);
      if (!cancelled && place) setAddressText((current) => current || place.label);
    }).catch(() => { if (!cancelled) setError('Could not load your saved address. Reload to try again, or enter it below.'); });
    return () => { cancelled = true; };
  }, []);
  const [normalized, setNormalized] = useState<NormalizedAddress | null>(null);
  const [unit, setUnit] = useState('');
  // The units the address check found here, to pick from.
  const [unitChoices, setUnitChoices] = useState<string[]>([]);
  // Rural routes, military mail and Puerto Rico's urbanizaciones often aren't in the suggestions, so they can be typed.
  const [manualEntry, setManualEntry] = useState(false);
  const [manualAddress, setManualAddress] = useState({ line: '', city: '', state: '', zip: '' });
  const [validatedAddressId, setValidatedAddressId] = useState<string | null>(null);
  const [addressCheckResult, setAddressCheckResult] = useState<AddressCheckResult | null>(null);
  const [existingHomeId, setExistingHomeId] = useState<string | null>(null);
  const [isClaimingExistingHome, setIsClaimingExistingHome] = useState(false);
  const [addressStepUpRequirement, setAddressStepUpRequirement] = useState<AddressStepUpRequirement | null>(null);

  // Step 2 — Home Details
  const [homeType, setHomeType] = useState<NonNullable<Parameters<typeof api.homes.createHome>[0]['home_type']>>('house');
  const [name, setName] = useState('');
  const [bedrooms, setBedrooms] = useState('');
  const [bathrooms, setBathrooms] = useState('');
  const [sqft, setSqft] = useState('');
  const [lotSqft, setLotSqft] = useState('');
  const [yearBuilt, setYearBuilt] = useState('');
  const [description, setDescription] = useState('');
  const [amenities, setAmenities] = useState<Record<string, boolean>>({});
  const [propertySuggestionNote, setPropertySuggestionNote] = useState('');
  // Once the record names its source: what it said and how to tag it, for the tag under each field.
  const [namedRecord, setNamedRecord] = useState<PropertySuggestionsResponse | null>(null);
  // One-tap answers for what the record lacks, and the county's own page, when the server sends them.
  const [factQuestions, setFactQuestions] = useState<NonNullable<PropertySuggestionsResponse['questions']>>([]);
  const [countyPage, setCountyPage] = useState<PropertySuggestionsResponse['county_page'] | null>(null);
  // Link and confirm, with no county record: "Is this right?" once the person is back from the county's page.
  const [countyCheck, setCountyCheck] = useState<PropertySuggestionsResponse['county_check'] | null>(null);
  const [countyOpened, setCountyOpened] = useState(false);
  const [countyChecked, setCountyChecked] = useState(false);
  const [floorPlan, setFloorPlan] = useState<PropertySuggestionsResponse['floor_plan'] | null>(null);
  const [floorPlanAnswer, setFloorPlanAnswer] = useState<'yes' | 'no' | null>(null);
  // The county record is looked up while the person is already on this step ('pending': the fields say
  // "Looking up…"); it fills only what is still empty. Details that land after the person moved on say
  // so on the later steps, with a way back to check them.
  const [propertyLookup, setPropertyLookup] = useState<'idle' | 'pending' | 'done'>('idle');
  const lookingUpPlaceholder = propertyLookup === 'pending' ? 'Looking up…' : '—';
  const [lateDetails, setLateDetails] = useState(false);
  const homeTypeChosen = useRef(false);
  const stepNow = useRef(step);
  stepNow.current = step;
  const detailsNow = useRef({ bedrooms, bathrooms, sqft, lotSqft, yearBuilt, description });
  detailsNow.current = { bedrooms, bathrooms, sqft, lotSqft, yearBuilt, description };
  useEffect(() => { if (step === 2) setLateDetails(false); }, [step]);

  // The browser's Back goes to the step before, with what was filled in: each step on is an entry of its own in the
  // history, and a step back by the page's own buttons takes its entry with it.
  const entries = useRef(1);
  const leaving = useRef(false);
  useEffect(() => {
    if (step > entries.current) {
      for (let at = entries.current + 1; at <= step; at += 1) window.history.pushState({ ...window.history.state, addHomeStep: at }, '');
      entries.current = step;
    } else if (step < entries.current) {
      const by = step - entries.current;
      entries.current = step;
      window.history.go(by);
    }
  }, [step]);
  useEffect(() => {
    const moved = (event: PopStateEvent) => {
      const at = (event.state as { addHomeStep?: number } | null)?.addHomeStep ?? 1;
      entries.current = Math.min(at, stepNow.current);
      // Only ever back: what a later step needs is checked by the button that leads there.
      if (!leaving.current && at < stepNow.current) { setError(''); setStep(at); }
    };
    window.addEventListener('popstate', moved);
    return () => window.removeEventListener('popstate', moved);
  }, []);
  /** Done: the steps' entries go first, so that Back afterwards doesn't open the form again. */
  const leaveTo = (href: string) => {
    const extra = entries.current - 1;
    if (extra <= 0) { router.replace(href); return; }
    leaving.current = true;
    window.addEventListener('popstate', () => router.replace(href), { once: true });
    window.history.go(-extra);
  };

  // Add Home in two steps (home_short_add, FASTVERIFY): decided once, while still on the first step, so the
  // form never changes under someone. Off, unread or failed: today's four steps.
  const shortFlag = useFeatureFlagState('home_short_add');
  const [shortAdd, setShortAdd] = useState(false);
  const shortDecided = useRef(false);
  useEffect(() => {
    if (shortDecided.current || !shortFlag.isFetched) return;
    shortDecided.current = true;
    if (shortFlag.enabled && stepNow.current === 1) setShortAdd(true);
  }, [shortFlag.isFetched, shortFlag.enabled]);
  // A picked suggestion is checked at once in the two-step form ("Checked address").
  const checkPicked = useRef(false);
  // Someone adding another home sees addresses near the one they have first (SPEC 11).
  const homeCenter = useMyHomeCenter();

  // Step 3 — Your Setup
  const [isOwner, setIsOwner] = useState(true);
  // The two-step form: nothing is chosen for "How do you live here?" until the person chooses it.
  const [rolePicked, setRolePicked] = useState(false);
  const [residencyRole, setResidencyRole] = useState<'renter' | 'household'>('renter');
  const [moveInDate, setMoveInDate] = useState('');
  const [wifiName, setWifiName] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [showWifiPassword, setShowWifiPassword] = useState(false);
  const [entryInstructions, setEntryInstructions] = useState('');
  const [parkingInstructions, setParkingInstructions] = useState('');

  // Parsers
  const parsedBedrooms = useMemo(() => {
    const n = parseInt(bedrooms, 10);
    return Number.isFinite(n) ? n : undefined;
  }, [bedrooms]);

  const parsedBathrooms = useMemo(() => {
    const n = parseFloat(bathrooms);
    return Number.isFinite(n) ? n : undefined;
  }, [bathrooms]);

  const parsedSqft = useMemo(() => {
    const n = parseInt(sqft, 10);
    return Number.isFinite(n) ? n : undefined;
  }, [sqft]);

  const parsedYearBuilt = useMemo(() => {
    const n = parseInt(yearBuilt, 10);
    return Number.isFinite(n) && n >= 1600 && n <= 2100 ? n : undefined;
  }, [yearBuilt]);

  const parsedLotSqft = useMemo(() => {
    const n = parseInt(lotSqft, 10);
    return Number.isFinite(n) ? n : undefined;
  }, [lotSqft]);

  const addressRevision = useRef(0);
  const addressSelectionRevision = useRef(0);
  const addressLifetime = useRef(true);
  useEffect(() => {
    addressLifetime.current = true;
    const invalidate = () => { addressRevision.current++; addressSelectionRevision.current++; };
    const retire = () => {
      invalidate();
      setValidatingAddress(false); setValidatedAddressId(null); setAddressCheckResult(null);
      setExistingHomeId(null); setIsClaimingExistingHome(false); setStep(1);
    };
    // An account change or leaving the page starts the address over; switching to another tab or app
    // and back keeps the step and the checked address.
    const storage = (event: StorageEvent) => { if (event.key === null || event.key === api.AUTH_SESSION_CHANGE_KEY) retire(); };
    const unsubscribe = api.onTokenChange(retire);
    window.addEventListener('storage', storage); window.addEventListener('pagehide', retire);
    return () => { addressLifetime.current = false; invalidate(); unsubscribe();
      window.removeEventListener('storage', storage); window.removeEventListener('pagehide', retire); };
  }, []);
  const beginAddressOperation = (selection = false) => {
    const revision = ++addressRevision.current;
    const selectionRevision = ++addressSelectionRevision.current;
    try {
      const token = getAuthToken(), origin = api.getApiBaseUrl(), marker = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
      return () => {
        try { return addressLifetime.current && (selection ? selectionRevision === addressSelectionRevision.current : revision === addressRevision.current)
          && !!token && getAuthToken() === token && api.getApiBaseUrl() === origin
          && localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY) === marker; } catch { return false; }
      };
    } catch { return () => false; }
  };

  const resetAddressValidation = (invalidateSelection = true) => {
    addressRevision.current++;
    if (invalidateSelection) {
      addressSelectionRevision.current++;
      setUnitChoices([]);
    }
    setValidatingAddress(false);
    setValidatedAddressId(null);
    setNoUnitAttested(false);
    setPostalNotice(null);
    setAddressCheckResult(null);
    setExistingHomeId(null);
    setIsClaimingExistingHome(false);
    setAddressStepUpRequirement(null);
    setLotSqft('');
    setPropertyLookup('idle');
    setLateDetails(false);
    setNamedRecord(null);
    setFactQuestions([]);
    setCountyPage(null);
    setCountyCheck(null);
    setCountyOpened(false);
    setCountyChecked(false);
    setFloorPlan(null);
    setFloorPlanAnswer(null);
  };

  // The first answer fills the new step's fields; a county record that lands later fills only what is
  // still empty (and keeps a home type the person picked). True when it filled something.
  const applySuggestions = (s: PropertySuggestionsResponse['suggestions'] | undefined, onlyEmpty: boolean) => {
    if (!s) return false;
    const current = detailsNow.current;
    let filled = false;
    const fill = (key: keyof typeof current, value: number | string | null | undefined, set: (value: string) => void) => {
      if (value == null || value === '' || (onlyEmpty && current[key])) return;
      set(String(value));
      filled = true;
    };
    if (s.home_type && !(onlyEmpty && homeTypeChosen.current)) {
      setHomeType(s.home_type as NonNullable<Parameters<typeof api.homes.createHome>[0]['home_type']>);
    }
    fill('bedrooms', s.bedrooms, setBedrooms);
    fill('bathrooms', s.bathrooms, setBathrooms);
    fill('sqft', s.sq_ft, setSqft);
    fill('lotSqft', s.lot_sq_ft, setLotSqft);
    fill('yearBuilt', s.year_built, setYearBuilt);
    fill('description', s.description, setDescription);
    return filled;
  };
  const suggestionNote = (res: PropertySuggestionsResponse | undefined) => {
    setNamedRecord(res?.provenance || res?.floor_plan ? res : null);
    setFactQuestions(res?.questions ?? []);
    setCountyPage(res?.county_page ?? null);
    setCountyCheck(res?.county_check ?? null);
    setFloorPlan(res?.floor_plan ?? null);
    setFloorPlanAnswer(null);
    if (res?.provenance) return res.provenance.label;
    // No record behind the prefill: the server's words, not "public records".
    const lookup = res?.record_lookup ?? res?.attom_lookup;
    if ((res?.floor_plan?.match === 'exact' || lookup === 'unavailable' || lookup === 'none') && res?.lookup_message) return res.lookup_message;
    return res?.tiers_used?.filter(Boolean).length ? 'Prefilled using public records and address hints where available — please verify.' : '';
  };
  // Under a field once the record names its source: the record's tag, or that this is the person's own entry.
  const sourceTag = (field: 'bedrooms' | 'bathrooms' | 'sq_ft' | 'lot_sq_ft' | 'year_built', value: string) => {
    if (!namedRecord || !value) return null;
    const recorded = namedRecord.suggestions?.[field];
    const tag = recorded != null && String(recorded) === value ? namedRecord.field_tags?.[field] : 'Your entry';
    return tag ? <p className="mt-1 text-xs text-app-text-muted">{tag}</p> : null;
  };
  const RECORDS_UNAVAILABLE = 'Public property records are unavailable right now. Confirm the details below.';

  // Add Home's follow-up while the county record is looked up: the server answers when it lands, or after a few
  // seconds says it's still looking (the records' storage can't be read). Then the step says records are unavailable
  // and keeps asking, less and less often, so the fields fill in by themselves once storage answers.
  const finishPropertyLookup = async (request: Parameters<typeof api.homes.getPropertySuggestions>[0], current: () => boolean) => {
    const until = Date.now() + LOOKUP_RETRY_FOR_MS;
    for (let gap = LOOKUP_RETRY_FIRST_MS; ; gap = Math.min(gap * 2, LOOKUP_RETRY_MOST_MS)) {
      let res: PropertySuggestionsResponse | undefined;
      let retry = true;
      try {
        res = await api.homes.getPropertySuggestions(request, { lookup: 'check' });
      } catch (e) {
        // A refusal stays one; a network error or the server's own trouble may pass.
        const status = (e as { statusCode?: number } | null)?.statusCode;
        retry = status === undefined || status >= 500;
      }
      if (!current()) return;
      const lookup = res?.record_lookup ?? res?.attom_lookup;
      if (res && lookup !== 'pending') {
        const filled = applySuggestions(res.suggestions, true);
        setPropertyLookup('done');
        setPropertySuggestionNote(lookup === 'found' || lookup === 'none' ? suggestionNote(res) : RECORDS_UNAVAILABLE);
        if (filled && stepNow.current > 2) setLateDetails(true);
        return;
      }
      setPropertyLookup('done');
      setPropertySuggestionNote(RECORDS_UNAVAILABLE);
      if (!retry || Date.now() + gap > until) return;
      await new Promise((resolve) => { setTimeout(resolve, gap); });
      if (!current()) return;
    }
  };

  // Geolocation
  const useCurrent = async () => {
    if (!navigator.geolocation) { setError('Geolocation is not supported in this browser.'); return; }
    const current = beginAddressOperation();
    if (!current()) return;
    setValidatingAddress(false); setValidatedAddressId(null); setAddressCheckResult(null); setExistingHomeId(null); setIsClaimingExistingHome(false);
    navigator.geolocation.getCurrentPosition(async (pos) => {
      if (!current()) return;
      try {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        const response = await api.apiClient.get(`/api/geo/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`);
        if (!current()) return;
        const data = response.data;
        const n = data?.normalized;
        if (!n?.address) throw new Error('Could not resolve address');
        resetAddressValidation();
        setNormalized({ address: n.address, city: n.city, state: n.state, zipcode: n.zipcode || n.zip_code, latitude: n.latitude, longitude: n.longitude, label: n.label });
        setAddressText(n.label || n.address);
        setFieldErrors((prev) => {
          if (!prev.location) return prev;
          const next = { ...prev };
          delete next.location;
          return next;
        });
      } catch (e: unknown) { if (current()) setError(e instanceof Error ? e.message : 'Failed to reverse geocode current location.'); }
    }, (err) => { if (current()) setError(err?.message || 'Failed to get location.'); }, { enableHighAccuracy: true, timeout: 12000 });
  };

  const onSelectNormalized = (n: AutocompleteNormalizedAddress | null) => {
    resetAddressValidation();
    const zipcode = n?.zipcode || n?.zip_code;
    if (!n?.address || !zipcode || n?.latitude == null || n?.longitude == null) { setNormalized(null); return; }
    setNormalized({ address: n.address, city: n.city, state: n.state, zipcode, latitude: n.latitude, longitude: n.longitude, label: n.label || n.address });
    checkPicked.current = shortAdd;
    setFieldErrors((prev) => {
      if (!prev.location) return prev;
      const next = { ...prev };
      delete next.location;
      return next;
    });
  };

  const toggleAmenity = (key: string) => {
    setAmenities(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const getVerifiedNormalizedAddress = (): (Omit<VerifiedNormalizedAddress, 'lat' | 'lng'> & { lat?: number; lng?: number }) | undefined => {
    if (!normalized) return undefined;

    return {
      line1: normalized.address,
      line2: unit.trim() || undefined,
      city: normalized.city,
      state: normalized.state,
      zip: normalized.zipcode,
      lat: normalized.latitude ?? undefined,
      lng: normalized.longitude ?? undefined,
    };
  };

  const buildCreateHomePayload = (): Parameters<typeof api.homes.createHome>[0] | null => {
    if (!normalized || !validatedAddressId) return null;

    return {
      address_id: validatedAddressId || undefined,
      address: normalized.address,
      unit_number: unit.trim() || undefined,
      no_unit_attestation: noUnitAttested || undefined,
      city: normalized.city,
      state: normalized.state,
      zip_code: normalized.zipcode,
      country: 'US',
      latitude: normalized.latitude ?? undefined,
      longitude: normalized.longitude ?? undefined,
      name: name.trim() || undefined,
      // Two steps: the type and details come from the county record after the Home is saved (server, home_short_add).
      home_type: shortAdd ? undefined : homeType,
      bedrooms: parsedBedrooms,
      bathrooms: parsedBathrooms,
      sq_ft: parsedSqft,
      lot_sq_ft: parsedLotSqft,
      year_built: parsedYearBuilt,
      ...(floorPlanAnswer ? { floor_plan_answer: floorPlanAnswer } : {}),
      ...(countyCheck && countyChecked ? { county_checked: true } : {}),
      description: description.trim() || undefined,
      amenities: shortAdd ? undefined : Object.fromEntries(Object.entries(amenities).filter(([, v]) => v)),
      is_owner: !rental && isOwner,
      role: rental ? 'property_manager' : isOwner ? 'owner' : shortAdd ? residencyRole : 'renter',
      move_in_date: moveInDate || undefined,
      entry_instructions: entryInstructions.trim() || undefined,
      parking_instructions: parkingInstructions.trim() || undefined,
      wifi_name: wifiName.trim() || undefined,
      wifi_password: wifiPassword.trim() ? wifiPassword : undefined,
    };
  };

  const handleCreateHomeError = (errorValue: unknown, options?: { fromStepUpFlow?: boolean }) => {
    const err = errorValue as {
      validationDetails?: Array<Record<string, string>>;
      data?: {
        address_id?: unknown;
        step_up_reason?: unknown;
      };
    };
    const code = getApiErrorCode(errorValue);

    if (code === 'ADDRESS_STEP_UP_REQUIRED') {
      const nextAddressId =
        typeof err?.data?.address_id === 'string'
          ? err.data.address_id
          : validatedAddressId;

      if (nextAddressId) {
        setAddressStepUpRequirement({
          addressId: nextAddressId,
          reason: typeof err?.data?.step_up_reason === 'string' ? err.data.step_up_reason : null,
        });
        setError('');
        return;
      }
    }

    if (options?.fromStepUpFlow) {
      setAddressStepUpRequirement(null);
    }

    const details = Array.isArray(err?.validationDetails) ? err.validationDetails : [];
    if (details.length > 0) {
      const nextFieldErrors: Record<string, string> = {};
      for (const d of details) {
        const raw = d?.field || '';
        const mapped = raw === 'zip_code' ? 'zipcode' : raw;
        if (mapped && d?.message && !nextFieldErrors[mapped]) {
          nextFieldErrors[mapped] = d.message;
        }
      }
      setFieldErrors(nextFieldErrors);
      setError('Please fix the highlighted fields.');
      if (nextFieldErrors.address || nextFieldErrors.city || nextFieldErrors.state || nextFieldErrors.zipcode || nextFieldErrors.location) {
        setStep(1);
      }
      return;
    }

    setError(getApiErrorMessage(errorValue, 'Failed to create home'));
  };

  const createHomeWithCurrentState = async () => {
    const payload = buildCreateHomePayload();
    if (!payload) {
      setFieldErrors({ address: 'Verify this address to continue.' });
      setError('Please fix the highlighted fields.');
      setStep(1);
      return;
    }

    if (!validateSetup()) return;
    if (!validHomeCreationInput(payload)) {
      setError('Check the address, Home details and optional setup before saving.');
      return;
    }
    await recovery.submit(payload);
  };

  const handleAddressStepUpVerified = async () => {
    setLoading(true);
    try {
      await createHomeWithCurrentState();
    } catch (e: unknown) {
      handleCreateHomeError(e, { fromStepUpFlow: true });
    } finally {
      setLoading(false);
    }
  };

  const handleAddressStepUpBack = () => {
    setAddressStepUpRequirement(null);
    setError('');
    setStep(1);
  };

  const validateSetup = () => {
    if (!isClaimingExistingHome && (!!wifiName.trim() !== !!wifiPassword.trim())) {
      setFieldErrors({ wifi: 'Enter both a network name and password, or leave both blank.' });
      setError('Check the optional Wi-Fi details.'); setStep(3); return false;
    }
    return true;
  };

  const continueOriginal = async () => {
    const original = await recovery.acknowledge();
    if (!original) return;
    if (original.outcome?.state === 'completed') { router.push('/app/homes'); router.refresh(); return; }
    if (original.version === 2) {
      const input = JSON.parse(original.request_json) as HomeResidencyInput;
      setAddressText(buildAddressLabel(input.address.line1, input.address.city, input.address.state, input.address.postal_code));
      setUnit(input.address.line2); setNormalized(null); resetAddressValidation(); setIsOwner(false); setResidencyRole(input.claimed_role); setRolePicked(true);
      setError('Check and select the original address again before continuing.'); setFieldErrors({}); setStep(1); return;
    }
    const input = JSON.parse(original.request_json) as HomeCreationInput;
    setNormalized({ address: input.address, city: input.city, state: input.state,
      zipcode: input.zip_code, latitude: input.latitude, longitude: input.longitude });
    setAddressText(buildAddressLabel(input.address, input.city, input.state, input.zip_code));
    setUnit(input.unit_number || ''); resetAddressValidation(); setNoUnitAttested(!!input.no_unit_attestation);
    setHomeType(input.home_type || 'house'); setName(input.name || ''); setBedrooms(input.bedrooms?.toString() || '');
    setBathrooms(input.bathrooms?.toString() || ''); setSqft(input.sq_ft?.toString() || '');
    setLotSqft(input.lot_sq_ft?.toString() || ''); setYearBuilt(input.year_built?.toString() || '');
    setDescription(input.description || ''); setAmenities(input.amenities || {});
    setIsOwner(input.role === 'owner'); setRolePicked(true);
    setMoveInDate(input.move_in_date || ''); setWifiName(input.wifi_name || ''); setWifiPassword(input.wifi_password || '');
    setShowWifiPassword(false); setEntryInstructions(input.entry_instructions || ''); setParkingInstructions(input.parking_instructions || '');
    setError(''); setFieldErrors({}); setStep(1);
    if (original.outcome?.code === 'ADDRESS_STEP_UP_REQUIRED' && input.address_id) {
      setValidatedAddressId(input.address_id);
      setAddressStepUpRequirement({ addressId: input.address_id, reason: null });
    }
  };

  // County details that landed after the person left the details step, with a way back to check them.
  const lateDetailsLine = lateDetails && !isClaimingExistingHome ? (
    <p className="text-xs text-emerald-700 mt-2">
      We added your home&apos;s details from public records.{' '}
      <button type="button" onClick={() => setStep(2)} className="font-semibold underline underline-offset-2">Review</button>
    </p>
  ) : null;
  const canProceedStep1 = !!normalized;
  const visibleSteps = isClaimingExistingHome ? STEPS.filter((s) => s.id !== 2) : STEPS;
  const totalSteps = visibleSteps.length;
  const displayStep = Math.max(1, visibleSteps.findIndex((s) => s.id === step) + 1);

  // The two-step form says what is wrong right under the address; nothing there is highlighted.
  const refusedLine = shortAdd || rental ? '' : 'Please fix the highlighted fields.';
  const verifyAddress = async (opts?: { attestNoUnit?: boolean }) => {
    if (!normalized) return false;
    const current = beginAddressOperation();
    if (!current()) return false;
    const attestedNoUnit = opts?.attestNoUnit || noUnitAttested;
    if (opts?.attestNoUnit) setNoUnitAttested(true);

    setError('');
    setFieldErrors({});
    setValidatingAddress(true);

    try {
      let conflictFallbackResult: AddressCheckResult | null = null;
      const seenPostalNotice = postalNotice;
      const validation = seenPostalNotice?.validation ?? await api.addressValidation.validateAddress({
        line1: normalized.address,
        line2: unit.trim() || undefined,
        city: normalized.city,
        state: normalized.state.trim().toUpperCase(),
        zip: normalized.zipcode,
      }, { postal: 2 });

      if (!current()) return false;
      const verdict = validation?.verdict;
      const resolved = verdict?.normalized;
      const resolvedUnit = resolved?.line2 || unit.trim();

      if (resolved) {
        const nextNormalized: NormalizedAddress = {
          address: resolved.line1,
          city: resolved.city,
          state: resolved.state,
          zipcode: resolved.zip,
          // Google unreachable: the map pin may have to stay the one the person picked.
          latitude: resolved.lat ?? normalized.latitude,
          longitude: resolved.lng ?? normalized.longitude,
          label: buildAddressLabel(resolved.line1, resolved.city, resolved.state, resolved.zip, resolved.line2),
        };
        setNormalized(nextNormalized);
        // Two steps: the "Checked address" card shows the checked address; rewriting the field would search again.
        if (!shortAdd) setAddressText(nextNormalized.label || nextNormalized.address);
        setUnit(resolved.line2 || '');
      }

      setUnitChoices(verdict?.unit_choices ?? []);
      switch (verdict?.status) {
        case 'MISSING_UNIT':
          // USPS expects a secondary here — which is also what a basement,
          // rear, ADU or split-duplex address looks like. With the user's
          // explicit attestation the server accepts the base address, so fall
          // through to the success path instead of looping them forever.
          if (attestedNoUnit) break;
          setValidatedAddressId(null);
          setFieldErrors({
            unit_number: verdict.reasons?.includes('USPS_UNIT_REQUIRED')
              ? 'This building needs a unit number. Which one is yours?'
              : 'This address needs a unit or apartment number.',
          });
          setError('Please fix the highlighted fields.');
          return false;
        case 'UNIT_NOT_CONFIRMED':
        case 'POSTAL_PENDING':
          if (seenPostalNotice) break;
          setValidatedAddressId(null);
          setPostalNotice({
            validation,
            text: verdict.status === 'UNIT_NOT_CONFIRMED'
              ? `We couldn’t confirm unit ${resolvedUnit} with USPS. Check the number, or continue and we’ll confirm it by mail.`
              : 'We couldn’t check this address with USPS yet. We’ll try again shortly. You can finish now; your postcard waits for the check.',
          });
          return false;
        case 'BUSINESS':
          setValidatedAddressId(null);
          setFieldErrors({ address: 'This looks like a business or office address, not a home.' });
          setError(refusedLine);
          return false;
        case 'UNDELIVERABLE':
          setValidatedAddressId(null);
          setFieldErrors({ address: 'This address could not be verified as deliverable.' });
          setError(refusedLine);
          return false;
        case 'LOW_CONFIDENCE':
          setValidatedAddressId(null);
          setFieldErrors({ address: 'We could not verify this address with enough confidence.' });
          setError(refusedLine);
          return false;
        case 'MULTIPLE_MATCHES':
          setValidatedAddressId(null);
          setFieldErrors({ address: 'This address matched multiple locations. Please be more specific.' });
          setError(refusedLine);
          return false;
        case 'CONFLICT': {
          const resolvedLine1 = resolved?.line1 || normalized.address;
          const resolvedLine2 = resolved?.line2 || unit.trim();
          const resolvedCity = resolved?.city || normalized.city;
          const resolvedState = resolved?.state || normalized.state.trim().toUpperCase();
          const resolvedZip = resolved?.zip || normalized.zipcode;

          conflictFallbackResult = {
            status: 'HOME_FOUND_CLAIMED',
            is_multi_unit:
              verdict.classification?.building_type === 'multi_unit' ||
              !!resolvedLine2,
            formatted_address: buildAddressLabel(
              resolvedLine1,
              resolvedCity,
              resolvedState,
              resolvedZip,
              resolvedLine2,
            ),
          };
          break;
        }
        case 'SERVICE_ERROR':
          setValidatedAddressId(null);
          setError('We can’t check addresses right now. This is on our side, not your address. Please try again later.');
          return false;
        case 'PO_BOX':
          setValidatedAddressId(null);
          setFieldErrors({
            address: 'A PO Box can’t be used as a home address. Please enter the street address where you live.',
          });
          setError(refusedLine);
          return false;
        case 'MISSING_STREET_NUMBER':
          setValidatedAddressId(null);
          setFieldErrors({ address: 'This address is missing a street number.' });
          setError(refusedLine);
          return false;
        case 'UNVERIFIED_STREET_NUMBER':
          setValidatedAddressId(null);
          setFieldErrors({
            address: 'We couldn’t confirm that street number on this street. Please double-check it.',
          });
          setError(refusedLine);
          return false;
        case 'MIXED_USE':
          // Deliberately NOT refused here. The server allows MIXED_USE
          // (ALLOWED_HOME_VERDICT_STATUSES in routes/home.js) and, when
          // enforceMixedUseStepUp is on, answers createHome with
          // ADDRESS_STEP_UP_REQUIRED — which handleCreateHomeError already
          // routes into MailVerificationFlow below. Blocking it at step 1
          // made both outcomes unreachable and left every resident of a
          // flat-over-a-shop with an error naming a step the UI never offered.
          // The server is the authority on this verdict.
          break;
        case 'OK':
          break;
        default:
          // SCN-12: previously `default: break`, so any status the client did
          // not recognise — PO_BOX, MISSING_STREET_NUMBER,
          // UNVERIFIED_STREET_NUMBER and MIXED_USE among them — fell through
          // and the home was created as though the address had passed. An
          // unrecognised verdict is a refusal, not a pass: the server knows
          // something the client does not.
          setValidatedAddressId(null);
          setError('We couldn’t verify this address. Please check it and try again.');
          return false;
      }

      if (!validation?.address_id) {
        setValidatedAddressId(null);
        setError('We could not save the verified address. Please try again.');
        return false;
      }

      setValidatedAddressId(validation.address_id);
      const resolvedLine1 = resolved?.line1 || normalized.address;
      const resolvedCity = resolved?.city || normalized.city;
      const resolvedState = resolved?.state || normalized.state.trim().toUpperCase();
      const resolvedZip = resolved?.zip || normalized.zipcode;

      if (resolvedUnit && fieldErrors.unit_number) {
        setFieldErrors((prev) => {
          const next = { ...prev };
          delete next.unit_number;
          return next;
        });
      }

      const result = await api.homes.checkAddress({
        address_id: validation.address_id || undefined,
        address: resolvedLine1,
        unit_number: resolvedUnit || undefined,
        city: resolvedCity,
        state: resolvedState,
        zip_code: resolvedZip,
      });
      if (!current()) return false;
      // An "Invite only" Home isn't named to people outside it, and a household
      // the address check can't name has nothing to join or claim from here.
      if (result.status === 'HOME_FOUND_PRIVATE' || (conflictFallbackResult && !result.home_id)) {
        resetAddressValidation();
        setError(result.status === 'HOME_FOUND_PRIVATE'
          ? 'This address has a private Home on Pantopus. Ask someone in that household to send you an invitation.'
          : 'This address already has a household on Pantopus. Ask someone in that household to send you an invitation.');
        return false;
      }
      const resolvedResult =
        result.status === 'HOME_FOUND_CLAIMED' || !conflictFallbackResult
          ? result
          : { ...conflictFallbackResult, home_id: result.home_id, residency_address: result.residency_address };

      const requestedHome = new URLSearchParams(window.location.search).get('joinHome');
      if (requestedHome && resolvedResult.home_id !== requestedHome) {
        resetAddressValidation();
        setError('This address does not match the Home you opened. Check its street and apartment, or return to My Homes to choose a different Home.');
        return false;
      }
      setAddressCheckResult(resolvedResult);
      setExistingHomeId(resolvedResult.home_id || null);

      if (resolvedResult.is_multi_unit && !resolvedUnit && !attestedNoUnit) {
        setFieldErrors({ unit_number: 'This address needs a unit or apartment number.' });
        setError('Please fix the highlighted fields.');
        return false;
      }

      if (resolvedResult.status === 'HOME_FOUND_CLAIMED' || resolvedResult.status === 'HOME_FOUND_UNCLAIMED') {
        setIsClaimingExistingHome(true);
        return { type: 'existing' as const, current };
      }

      setIsClaimingExistingHome(false);
      return { type: 'new' as const, validation: validation as ValidateAddressResponse, current };
    } catch (e: unknown) {
      if (!current()) return false;
      setValidatedAddressId(null);
      setAddressCheckResult(null);
      setExistingHomeId(null);
      setIsClaimingExistingHome(false);
      setError(e instanceof Error ? e.message : 'Could not verify this address. Please check your connection and try again.');
      return false;
    } finally {
      if (current()) setValidatingAddress(false);
    }
  };

  // ── Add Home in two steps (FASTVERIFY) ──────────────────────
  // A picked suggestion is checked with USPS right away, so the card says "Confirmed with USPS".
  useEffect(() => {
    if (!shortAdd || step !== 1 || !normalized || !checkPicked.current) return;
    checkPicked.current = false;
    void verifyAddress();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [normalized, shortAdd, step]);
  // "This is my home": the checked address goes on to "How do you live here?"; anything changed is checked again.
  const continueShort = async () => {
    if (!normalized) {
      setFieldErrors({ location: 'Please select an address.' });
      setError('Please fix the highlighted fields.');
      return;
    }
    if (validatingAddress) return;
    if (!validatedAddressId) {
      const ok = await verifyAddress();
      if (!ok || typeof ok !== 'object' || !ok.current()) return;
    }
    setError('');
    setFieldErrors({});
    setStep(2);
  };
  // The Home is saved: Place opens with the verify sheet (the instant claim made it yours already).
  const leftForPlace = useRef(false);
  useEffect(() => {
    if ((!shortAdd && !rental && !(recovery.pending?.version === 1 && recovery.pending.outcome?.role === 'property_manager')) || leftForPlace.current) return;
    if (recovery.pending?.outcome?.state !== 'completed' || !recovery.canAcknowledge || recovery.busy) return;
    leftForPlace.current = true;
    void (async () => {
      const original = await recovery.acknowledge();
      if (!original) { leftForPlace.current = false; return; }
      const homeId = original.version === 1 ? original.outcome?.home?.id : null;
      const claimId = original.version === 1 ? original.outcome?.ownership_claim_id : null;
      if (homeId && original.version === 1 && original.outcome?.role === 'property_manager') {
        leaveTo(`/app/landlord/properties?home=${homeId}`);
      } else if (homeId && claimId) leaveTo(`/app/homes/${homeId}/claim-owner/evidence?claimId=${encodeURIComponent(claimId)}`);
      else if (homeId) leaveTo(`/app/place?home=${encodeURIComponent(homeId)}&verify=1`);
      else { router.push('/app/homes'); router.refresh(); }
    })();
  }, [shortAdd, rental, recovery, router]);

  const submit = async () => {
    setError('');
    setFieldErrors({});
    const token = getAuthToken();
    if (!token) { router.push('/login'); return; }
    if (!normalized) {
      setFieldErrors({ location: 'Please select an address.' });
      setError('Please fix the highlighted fields.');
      setStep(1);
      return;
    }
    if (!validatedAddressId) {
      setFieldErrors({ address: 'Verify this address to continue.' });
      setError('Please fix the highlighted fields.');
      setStep(1);
      return;
    }

    setLoading(true);
    try {
      const targetHomeId = existingHomeId || addressCheckResult?.home_id || null;
      if (isClaimingExistingHome && targetHomeId) {
        if (rental) { router.push(`/app/landlord/properties?home=${targetHomeId}`); return; }
        if (isOwner) {
          router.push(`/app/homes/${targetHomeId}/claim-owner/evidence`);
          return;
        }

        const input = { claimed_role: residencyRole, address: addressCheckResult?.residency_address };
        if (!validHomeResidencyInput(input)) {
          setError('Check this address again to confirm the existing Home and apartment.'); resetAddressValidation(); setStep(1); return;
        }
        await recovery.submitResidency(targetHomeId, input);
        return;
      }

      if (isClaimingExistingHome && !targetHomeId) {
        setError('We could not find the existing home record. Please try that address again.');
        setStep(1);
        return;
      }

      await createHomeWithCurrentState();
    } catch (e: unknown) {
      handleCreateHomeError(e);
    } finally {
      setLoading(false);
    }
  };

  const inputClass = (field: string) =>
    `w-full px-4 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-black/20 ${
      fieldErrors[field] ? 'border-red-300 bg-red-50/40' : 'border-app-border'
    }`;

  /**
   * Spread onto an input so an invalid field is conveyed to assistive tech,
   * not only by a red border.
   *
   * UX-05: error state was signalled with colour alone (WCAG 1.4.1) and no
   * aria-invalid, so a screen reader user was never told which field was
   * rejected — or that one had been.
   */
  const fieldA11y = (field: string) =>
    (fieldErrors[field]
      ? { 'aria-invalid': true as const, 'aria-describedby': `err-${field}` }
      : {});

  // --- Derived display helpers ---
  const homeTypeLabel = HOME_TYPES.find(t => t.value === homeType)?.label || homeType;
  const homeTypeIcon = HOME_TYPES.find(t => t.value === homeType)?.icon || '🏠';
  const activeAmenities = AMENITIES_OPTIONS.filter(a => amenities[a.key]);

  if ((shortAdd || rental) && recovery.pending?.outcome?.state === 'completed' && !recovery.error) {
    return <main className="mx-auto max-w-xl px-4 py-10"><p role="status" className="text-app-text-secondary">Opening your Place…</p></main>;
  }
  if (!recovery.ready || recovery.pending || recovery.busy || recovery.blocked) {
    return <HomeCreationRecoveryView recovery={recovery} onContinue={() => void continueOriginal()} />;
  }

  if (addressStepUpRequirement) {
    return (
      <div className="bg-app-surface-raised">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 flex items-center justify-between">
          <h1 className="text-xl font-semibold text-app-text">Verify Address</h1>
          <div className="text-sm text-app-text-muted">Step {displayStep}/{totalSteps}</div>
        </div>

        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <div className="flex items-center gap-1">
            {visibleSteps.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                  s.id <= step ? 'bg-black text-white' : 'bg-app-surface-sunken text-app-text-muted'
                }`}
              >
                <span>{s.icon}</span>
                <span className="hidden sm:inline">{s.label}</span>
              </button>
            ))}
          </div>
        </div>

        <main className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="bg-app-surface rounded-xl border border-app-border p-6">
            <MailVerificationFlow
              addressId={addressStepUpRequirement.addressId}
              unit={unit.trim() || undefined}
              // It only prints the address's text, so a typed address with no point is fine here.
              normalized={getVerifiedNormalizedAddress() as VerifiedNormalizedAddress | undefined}
              onVerified={() => {
                void handleAddressStepUpVerified();
              }}
              onBack={handleAddressStepUpBack}
            />
          </div>
        </main>
      </div>
    );
  }

  // "Enter it yourself": suggestions on the street line (picking one fills the rest), and a rural route,
  // military or Puerto Rico address can still be typed in full (SPEC 11).
  const setManual = (next: typeof manualAddress, point?: { lat?: number | null; lng?: number | null }) => {
    setManualAddress(next);
    resetAddressValidation();
    // The search box above keeps its own text: mirroring the street line into it would search there too.
    const complete = next.line.trim() && next.city.trim() && next.state.trim().length === 2 && /^\d{5}(-\d{4})?$/.test(next.zip.trim());
    setNormalized(complete ? {
      address: next.line.trim(),
      city: next.city.trim(),
      state: next.state.trim(),
      zipcode: next.zip.trim(),
      ...(point?.lat != null && point?.lng != null ? { latitude: point.lat, longitude: point.lng } : {}),
      label: buildAddressLabel(next.line.trim(), next.city.trim(), next.state.trim(), next.zip.trim()),
    } : null);
  };
  const manualGrid = (
    <div className="grid grid-cols-6 gap-2">
      <div className="col-span-6">
        <AddressAutocomplete
          value={manualAddress.line}
          onChange={(value) => setManual({ ...manualAddress, line: value })}
          onSelectNormalized={(n) => setManual(
            { line: n.address, city: n.city || '', state: (n.state || '').toUpperCase().slice(0, 2), zip: n.zipcode || '' },
            { lat: n.latitude, lng: n.longitude },
          )}
          ariaLabel="Street address"
          placeholder="Street, or RR 2 Box 152, PSC 3 Box 1234"
          hintText={null}
          streetOnly
          near={homeCenter}
          inputClassName={`${inputClass('address')} bg-app-surface text-app-text`}
        />
      </div>
      {([
        ['city', 'City', 'col-span-3', 'City', 100],
        ['state', 'State', 'col-span-1', 'ST', 2],
        ['zip', 'ZIP', 'col-span-2', 'ZIP', 10],
      ] as const).map(([field, label, span, placeholder, maxLength]) => (
        <input
          autoCorrect="off"
          key={field}
          aria-label={label}
          placeholder={placeholder}
          maxLength={maxLength}
          value={manualAddress[field]}
          onChange={(e) => setManual({ ...manualAddress, [field]: field === 'state' ? e.target.value.toUpperCase() : e.target.value })}
          className={`${span} ${inputClass('address')} bg-app-surface text-app-text`}
        />
      ))}
    </div>
  );

  if (shortAdd || rental) {
    const addressConfirmed = !!validatedAddressId && !postalNotice && !noUnitAttested;
    const cityLine = normalized ? [normalized.city, [normalized.state, normalized.zipcode].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';
    const ROLES = [
      { id: 'owner', label: 'I own it', sub: 'You can confirm ownership with a document later.' },
      { id: 'renter', label: 'I rent it', sub: "The lease is in your name or a housemate's." },
      { id: 'household', label: 'I live here with family or friends', sub: 'Someone else owns or rents it.' },
    ] as const;
    const roleNow = !rolePicked ? null : isOwner ? 'owner' : residencyRole;
    // The address was refused: another one is needed, and the words beside it say why.
    const addressRefused = !!fieldErrors.address;
    const pickRole = (id: (typeof ROLES)[number]['id']) => {
      setRolePicked(true);
      if (id === 'owner') setIsOwner(true);
      else { setIsOwner(false); setResidencyRole(id); }
    };
    const primaryButton = 'w-full min-h-[52px] rounded-xl bg-primary-600 hover:bg-primary-700 text-white font-semibold text-base disabled:opacity-40 disabled:cursor-not-allowed transition-colors';
    return (
      <div className="bg-app-surface-raised min-h-full">
        <div className="max-w-xl mx-auto px-4 pt-4">
          <div className="grid grid-cols-[minmax(44px,auto)_1fr_minmax(44px,auto)] items-center gap-2">
            <button
              type="button"
              aria-label="Back"
              onClick={() => { if (step === 2) { setError(''); setStep(1); } else router.back(); }}
              className="w-11 h-11 -ml-2 flex items-center justify-center rounded-full text-app-text hover:bg-app-hover"
            >
              <ChevronLeft size={22} strokeWidth={2.25} />
            </button>
            <h1 className="text-center text-[17px] font-semibold text-app-text">{rental ? 'Add a rental property' : 'Add your home'}</h1>
            <div className="text-right text-sm text-app-text-secondary whitespace-nowrap">{step === 2 ? '2 of 2' : '1 of 2'}</div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-1.5" aria-hidden>
            <span className="h-1 rounded-full bg-primary-600" />
            <span className={`h-1 rounded-full ${step === 2 ? 'bg-primary-600' : 'bg-app-surface-sunken'}`} />
          </div>
        </div>

        <main className="max-w-xl mx-auto px-4 py-6 space-y-5">
          {error ? (
            <div role="alert" className="rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-4 py-3 text-sm text-red-700 dark:text-red-300">{error}</div>
          ) : null}

          {step === 1 ? (
            <>
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-app-home-bg text-app-home px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.08em]">
                  <HomeIcon size={13} strokeWidth={2.25} aria-hidden /> Your home
                </span>
                <h2 id="short-home-title" className="mt-3 text-[26px] font-bold -tracking-[0.02em] text-app-text">{rental ? 'Find the rental address' : 'Find your home'}</h2>
                <p id="short-home-address-label" className="mt-1 text-[15px] text-app-text-secondary">Type your street address and pick it from the list.</p>
              </div>

              <AddressAutocomplete
                value={addressText}
                onChange={(value) => {
                  resetAddressValidation();
                  setAddressText(value);
                  setNormalized(null);
                }}
                onResolveStart={() => { resetAddressValidation(); setNormalized(null); return beginAddressOperation(true); }}
                onSelectNormalized={onSelectNormalized}
                quietUntilTyped={Boolean(normalized)}
                placeholder="Search address…"
                labelId="short-home-address-label"
                hintText={null}
                near={homeCenter}
                streetOnly
              />
              <button
                type="button"
                onClick={() => setManualEntry((open) => !open)}
                aria-expanded={manualEntry}
                className="text-xs text-app-text-secondary underline underline-offset-2 hover:text-app-text"
              >
                {manualEntry ? 'Search for my address instead' : 'Can’t find your address? Enter it yourself'}
              </button>
              {manualEntry ? manualGrid : null}
              {fieldErrors.location ? <p id="err-location" role="alert" className="text-xs text-red-600">{fieldErrors.location}</p> : null}
              {fieldErrors.address ? <p id="err-address" role="alert" className="text-xs text-red-600">{fieldErrors.address}</p> : null}

              {normalized ? (
                <section aria-label={addressConfirmed ? 'Checked address' : 'Your address'} className="rounded-2xl border border-app-border bg-app-surface p-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-app-text-muted">{addressConfirmed ? 'Checked address' : 'Your address'}</span>
                    {validatingAddress ? (
                      <span role="status" className="text-xs text-app-text-secondary">Checking…</span>
                    ) : addressConfirmed ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-app-success-light text-app-success px-2.5 py-0.5 text-xs font-semibold">
                        <Check size={13} strokeWidth={2.5} aria-hidden /> Confirmed with USPS
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-2 text-[18px] font-semibold text-app-text break-words">{normalized.address}</p>
                  {cityLine ? <p className="text-[14px] text-app-text-secondary">{cityLine}</p> : null}
                  <label htmlFor="home-unit" className="mt-4 block text-sm font-medium text-app-text-strong">Apartment or unit</label>
                  <input
                    id="home-unit"
                    maxLength={50}
                    value={unit}
                    onChange={(e) => { resetAddressValidation(false); setUnit(e.target.value); }}
                    placeholder="None for this home"
                    className={`mt-1.5 ${inputClass('unit_number')} min-h-11 bg-app-surface text-app-text`}
                    aria-invalid={fieldErrors.unit_number ? true : undefined}
                    aria-describedby={fieldErrors.unit_number ? 'err-unit_number home-unit-hint' : 'home-unit-hint'}
                  />
                  <p id="home-unit-hint" className="mt-1 text-xs text-app-text-secondary">Leave empty if your home has none.</p>
                  {unitChoices.length > 0 ? (
                    <div className="mt-2" role="group" aria-label="Units at this address">
                      <p className="text-xs font-medium text-app-text-strong">Which one is yours?</p>
                      <div className="mt-1 flex flex-wrap gap-2">
                        {unitChoices.map((choice) => (
                          <button
                            key={choice}
                            type="button"
                            aria-pressed={unit.trim() === choice}
                            onClick={() => {
                              resetAddressValidation(false);
                              setUnit(choice);
                              setFieldErrors((prev) => { const next = { ...prev }; delete next.unit_number; return next; });
                              setError('');
                            }}
                            className={`px-3 py-1 text-sm rounded-full border transition-colors ${
                              unit.trim() === choice ? 'border-primary-500 bg-primary-50 text-app-text-strong' : 'border-app-border text-app-text-secondary hover:border-primary-300'
                            }`}
                          >
                            {choice}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {fieldErrors.unit_number ? (
                    <>
                      <p id="err-unit_number" role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.unit_number}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setFieldErrors((prev) => { const next = { ...prev }; delete next.unit_number; return next; });
                          setError('');
                          void verifyAddress({ attestNoUnit: true });
                        }}
                        className="mt-1 text-xs text-app-text-secondary underline underline-offset-2 hover:text-app-text-strong"
                      >
                        My home doesn&apos;t have a unit number
                      </button>
                    </>
                  ) : null}
                </section>
              ) : null}

              {postalNotice ? (
                <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-900 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">{postalNotice.text}</div>
              ) : null}

              <p className="flex items-start gap-2 text-[13px] text-app-text-secondary">
                <Lock size={15} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />
                <span>Only you see the address you type, others see your first name and last initial, never your address</span>
              </p>

              <button type="button" onClick={() => void continueShort()} disabled={!normalized || validatingAddress || addressRefused} className={primaryButton}>
                {validatingAddress ? 'Checking…' : rental ? 'Use this property' : 'This is my home'}
              </button>
            </>
          ) : rental ? (
            <div className="space-y-4">
              <h2 className="text-xl font-bold">Set up rental verification</h2>
              <p>{normalized?.label || normalized?.address}</p>
              <p className="text-sm text-app-text-secondary">Verify ownership or request permission from the property owner to manage tenants and leases.</p>
              <button type="button" className={primaryButton} disabled={loading || !normalized} onClick={() => void submit()}>
                {loading ? 'Opening…' : 'Continue to rental verification'}
              </button>
            </div>
          ) : (
            <>
              <div>
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-app-home-bg text-app-home px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.08em]">
                  <HomeIcon size={13} strokeWidth={2.25} aria-hidden className="shrink-0" />
                  <span className="truncate">{normalized?.address || ''}</span>
                </span>
                <h2 className="mt-3 text-[26px] font-bold -tracking-[0.02em] text-app-text">How do you live here?</h2>
                <p className="mt-1 text-[15px] text-app-text-secondary">Pick the one that fits. It sets which tools you get.</p>
              </div>
              <div role="radiogroup" aria-label="How do you live here?" className="space-y-2.5">
                {ROLES.map((role) => {
                  const selected = roleNow === role.id;
                  return (
                    <button
                      key={role.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => pickRole(role.id)}
                      className={`w-full flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-left transition-colors ${
                        selected ? 'border-primary-600 bg-primary-50 dark:bg-primary-950/30' : 'border-app-border bg-app-surface hover:bg-app-hover'
                      }`}
                    >
                      <span aria-hidden className={`mt-0.5 w-[22px] h-[22px] rounded-full shrink-0 box-border ${
                        selected ? 'border-[6.5px] border-primary-600' : 'border-2 border-app-border-strong'
                      }`} />
                      <span className="min-w-0">
                        <span className="block text-[16px] font-semibold text-app-text">{role.label}</span>
                        <span className="block mt-0.5 text-[13.5px] text-app-text-secondary">{role.sub}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {isClaimingExistingHome ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-900 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
                  Somebody already added {addressCheckResult?.formatted_address || normalized?.label || normalized?.address}. If you own it, you show that next. Otherwise somebody there lets you in, or you show that you live there.
                </div>
              ) : (
                <p className="flex items-start gap-2 rounded-xl bg-app-surface-sunken px-3.5 py-3 text-[13.5px] text-app-text-secondary">
                  <Info size={16} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />
                  <span>We fill in your home&apos;s type, size and year built from the county record. Check them anytime in Place.</span>
                </p>
              )}
              <button type="button" onClick={() => void submit()} disabled={loading || !normalized || !rolePicked} className={primaryButton}>
                {isClaimingExistingHome ? loading ? 'Sending…' : isOwner ? 'Continue' : 'Send request' : loading ? 'Adding…' : 'Add home'}
              </button>
            </>
          )}
        </main>
      </div>
    );
  }

  return (
    <div className="bg-app-surface-raised">
      {/* Title */}
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold text-app-text">Add Home</h1>
        <div className="text-sm text-app-text-muted">Step {displayStep}/{totalSteps}</div>
      </div>

      {/* Progress */}
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 pt-4">
        <div className="flex items-center gap-1">
          {visibleSteps.map((s) => (
            <button
              key={s.id}
              onClick={() => { if (s.id < step) setStep(s.id); }}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                s.id === step
                  ? 'bg-black text-white'
                  : s.id < step
                  ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200 dark:hover:bg-emerald-900'
                  : 'bg-app-surface-sunken text-app-text-muted'
              }`}
            >
              <span>{s.icon}</span>
              <span className="hidden sm:inline">{s.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Main Content */}
      <main className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="bg-app-surface rounded-xl border border-app-border p-6">
          {/*
            UX-05: async verdicts and submit failures were rendered purely
            visually, so a screen reader user got no indication that anything
            had gone wrong — the form simply did not advance. role="alert"
            makes the failure interrupt and be read.
          */}
          {error ? (
            <div
              role="alert"
              className="mb-4 rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700"
            >
              {error}
            </div>
          ) : null}
          {step === 1 && postalNotice ? (
            <div role="status" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              {postalNotice.text}
            </div>
          ) : null}

          {/* ============ STEP 1: LOCATION ============ */}
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-semibold text-app-text mb-1">Where is your home?</h2>
                <p className="text-sm text-app-text-secondary">
                  Your exact address is only shown to people in your household. Others and
                  tasks see an approximate area, never the street address.
                </p>
              </div>

              <div className="flex items-center justify-between">
                <div id="home-address-label" className="text-sm font-semibold text-app-text-strong">
                  Home location
                </div>
                <button
                  type="button"
                  onClick={useCurrent}
                  className={`px-3 py-2 rounded-lg border text-sm font-semibold text-app-text hover:bg-app-hover ${
                    fieldErrors.location ? 'border-red-300 bg-red-50/40' : 'border-app-border'
                  }`}
                >
                  📍 Use current location
                </button>
              </div>

              <AddressAutocomplete
                value={addressText}
                onChange={(value) => {
                  resetAddressValidation();
                  setAddressText(value);
                  setNormalized(null);
                }}
                onResolveStart={() => { resetAddressValidation(); setNormalized(null); return beginAddressOperation(true); }}
                onSelectNormalized={onSelectNormalized}
                quietUntilTyped={Boolean(normalized)}
                placeholder="Search address…"
                labelId="home-address-label"
                near={homeCenter}
                streetOnly
              />
              <button
                type="button"
                onClick={() => setManualEntry((open) => !open)}
                aria-expanded={manualEntry}
                className="text-xs text-app-text-secondary underline underline-offset-2 hover:text-app-text"
              >
                {manualEntry ? 'Search for my address instead' : 'Can’t find your address? Enter it yourself'}
              </button>
              {manualEntry ? manualGrid : null}

              {normalized ? (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm">
                  <span className="text-emerald-600 font-medium">✓ Selected: </span>
                  <span className="text-emerald-900 font-semibold">{normalized.label || normalized.address}</span>
                </div>
              ) : null}
              {fieldErrors.location ? <p id="err-location" role="alert" className="text-xs text-red-600">{fieldErrors.location}</p> : null}
              {fieldErrors.address ? <p id="err-address" role="alert" className="text-xs text-red-600">{fieldErrors.address}</p> : null}
              {fieldErrors.city ? <p id="err-city" role="alert" className="text-xs text-red-600">{fieldErrors.city}</p> : null}
              {fieldErrors.state ? <p id="err-state" role="alert" className="text-xs text-red-600">{fieldErrors.state}</p> : null}
              {fieldErrors.zipcode ? <p id="err-zipcode" role="alert" className="text-xs text-red-600">{fieldErrors.zipcode}</p> : null}

              <div>
                <label htmlFor="home-unit" className="block text-sm font-medium text-app-text-strong mb-2">
                  Unit / Apt # (optional)
                </label>
                <input
                  id="home-unit"
                  aria-label="Unit or apartment"
                  maxLength={50}
                  value={unit}
                  onChange={e => {
                    resetAddressValidation(false);
                    setUnit(e.target.value);
                  }}
                  placeholder="e.g. Apt 12B"
                  className={inputClass('unit_number')}
                  aria-invalid={fieldErrors.unit_number ? true : undefined}
                  aria-describedby={
                    fieldErrors.unit_number ? 'err-unit_number home-unit-hint' : 'home-unit-hint'
                  }
                />
                {/*
                  UX-04: the prompt used to say only "this address needs a unit
                  number", with no indication of the accepted format and no way
                  forward for someone whose home genuinely has none — which is
                  an unbreakable loop for basement, rear, ADU and duplex
                  "Unit 1" addresses that USPS does not list.
                */}
                <p id="home-unit-hint" className="mt-1 text-xs text-app-text-secondary">
                  Apt 12B, Unit 4, Ste 200, #3 — whichever appears on your mail.
                </p>
                {unitChoices.length > 0 ? (
                  <div className="mt-2" role="group" aria-label="Units at this address">
                    <p className="text-xs font-medium text-app-text-strong">Which one is yours?</p>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {unitChoices.map((choice) => (
                        <button
                          key={choice}
                          type="button"
                          aria-pressed={unit.trim() === choice}
                          onClick={() => {
                            resetAddressValidation(false);
                            setUnit(choice);
                            setFieldErrors((prev) => {
                              const next = { ...prev };
                              delete next.unit_number;
                              return next;
                            });
                            setError('');
                          }}
                          className={`px-3 py-1 text-sm rounded-full border transition-colors ${
                            unit.trim() === choice
                              ? 'border-primary-500 bg-primary-50 text-app-text-strong'
                              : 'border-app-border text-app-text-secondary hover:border-primary-300'
                          }`}
                        >
                          {choice}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
                {fieldErrors.unit_number ? (
                  <>
                    <p id="err-unit_number" role="alert" className="mt-1 text-xs text-red-600">
                      {fieldErrors.unit_number}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setFieldErrors((prev) => {
                          const next = { ...prev };
                          delete next.unit_number;
                          return next;
                        });
                        setError('');
                        void verifyAddress({ attestNoUnit: true });
                      }}
                      className="mt-1 text-xs text-app-text-secondary underline underline-offset-2 hover:text-app-text-strong"
                    >
                      My home doesn&apos;t have a unit number
                    </button>
                  </>
                ) : null}
              </div>

              <div className="flex justify-end gap-3 pt-4">
                <button
                  onClick={async () => {
                    const step1Errors: Record<string, string> = {};
                    if (!normalized) step1Errors.location = 'Please select a verified address.';
                    if (!normalized?.address) step1Errors.address = 'Address is required.';
                    if (!normalized?.city) step1Errors.city = 'City is required.';
                    if (!normalized?.state) step1Errors.state = 'State is required.';
                    if (!normalized?.zipcode) step1Errors.zipcode = 'ZIP code is required.';
	                    if (Object.keys(step1Errors).length > 0) {
	                      setFieldErrors((prev) => ({ ...prev, ...step1Errors }));
	                      setError('Please fix the highlighted fields.');
	                      return;
	                    }
	                    const selectedAddress = normalized;
	                    if (!selectedAddress) return;
	                    const ok = await verifyAddress();
                    if (!ok || typeof ok !== 'object' || !ok.current()) return;
                    if (ok && typeof ok === 'object' && ok.type === 'existing') {
                      setError('');
                      setPropertySuggestionNote('');
                      setStep(3);
                    } else if (ok && typeof ok === 'object' && ok.type === 'new') {
                      setError('');
                      setPropertySuggestionNote('');
                      setPropertyLookup('idle');
                      setLateDetails(false);
                      try {
                        const v = ok.validation;
                        const verdict = v?.verdict;
                        const rn = verdict?.normalized;
                        const request = {
	                          address: rn?.line1 || selectedAddress.address,
	                          unit_number: (rn?.line2 || unit).trim() || undefined,
	                          city: rn?.city || selectedAddress.city,
	                          state: rn?.state || selectedAddress.state.trim().toUpperCase(),
	                          zip_code: rn?.zip || selectedAddress.zipcode,
                          address_id: v?.address_id || null,
                          classification: verdict?.classification,
                        };
                        // Answered at once from what Pantopus has; a county record it doesn't have yet is
                        // looked up meanwhile and fills the fields in when it lands.
                        const res = await api.homes.getPropertySuggestions(request, { lookup: 'background' });
                        if (!ok.current()) return;
                        applySuggestions(res?.suggestions, false);
                        if ((res?.record_lookup ?? res?.attom_lookup) === 'pending') {
                          setPropertyLookup('pending');
                          setPropertySuggestionNote('Looking up public records for this address. The details below fill in by themselves.');
                          void finishPropertyLookup(request, ok.current);
                        } else {
                          setPropertyLookup('done');
                          setPropertySuggestionNote(suggestionNote(res));
                        }
                      } catch {
                        if (!ok.current()) return;
                        setPropertySuggestionNote(RECORDS_UNAVAILABLE);
                      }
                      if (ok.current()) setStep(2);
                    }
                  }}
                  disabled={!canProceedStep1 || validatingAddress}
                  className="px-6 py-3 bg-black text-white rounded-lg hover:bg-gray-900 font-semibold disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  {validatingAddress ? 'Verifying…' : postalNotice ? 'Continue →' : 'Next →'}
                </button>
              </div>
            </div>
          )}

          {/* ============ STEP 2: HOME DETAILS ============ */}
          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-semibold text-app-text mb-1">Tell us about your home</h2>
                <p className="text-sm text-app-text-secondary">All optional — you can always add these later.</p>
                {propertySuggestionNote ? (
                  <p className="text-xs text-emerald-700 mt-2">{propertySuggestionNote}</p>
                ) : null}
              </div>

              {/* Home nickname */}
              <div>
                <label className="block text-sm font-medium text-app-text-strong mb-2">Home nickname (optional)</label>
                <input
                  aria-label="Home nickname"
                  maxLength={120}
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="e.g. The Camas House, My First Apartment"
                  className="w-full px-4 py-2 border border-app-border rounded-lg focus:outline-none focus:ring-2 focus:ring-black/20"
                />
                <p className="mt-1 text-xs text-app-text-muted">Makes it easy to identify if you manage multiple homes.</p>
              </div>

              {/* Home type grid */}
              <div>
                <label className="block text-sm font-medium text-app-text-strong mb-2">Home type</label>
                <div className="grid grid-cols-5 gap-2">
                  {HOME_TYPES.map(t => (
                    <button
                      key={t.value}
                      type="button"
                      onClick={() => { homeTypeChosen.current = true; setHomeType(t.value as typeof homeType); }}
                      className={`flex flex-col items-center gap-1 p-3 rounded-lg border-2 text-sm transition-colors ${
                        homeType === t.value
                          ? 'border-black bg-app-surface-raised font-semibold'
                          : 'border-app-border hover:border-app-border'
                      }`}
                    >
                      <span className="text-lg">{t.icon}</span>
                      <span className="text-xs">{t.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {floorPlan ? <FloorPlanNote part={floorPlan} answer={floorPlanAnswer} onAnswer={setFloorPlanAnswer} /> : null}

              {countyCheck && countyPage ? (
                <CountyCheckNote page={countyPage} check={countyCheck} opened={countyOpened} checked={countyChecked}
                  onOpen={() => setCountyOpened(true)} onChecked={setCountyChecked}
                  onFix={() => { setCountyChecked(true); document.getElementById('add-home-year_built')?.focus(); }} />
              ) : null}

              {/* What the record lacks: a tap fills the same field below. */}
              {factQuestions.length ? (
                <div className="space-y-3">
                  {factQuestions.map((question) => (
                    <QuickQuestion key={question.key} question={question}
                      value={question.key === 'bedrooms' ? bedrooms : bathrooms}
                      onAnswer={(value) => (question.key === 'bedrooms' ? setBedrooms : setBathrooms)(value)}
                      onOther={() => document.getElementById(`add-home-${question.key}`)?.focus()} />
                  ))}
                  {countyPage && !countyCheck ? <CountyPageLink page={countyPage} /> : null}
                </div>
              ) : null}

              {/* Bedrooms / Bathrooms / SqFt / Year */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block text-sm font-medium text-app-text-strong mb-2">Bedrooms</label>
                  <input id="add-home-bedrooms" type="number" min="0" value={bedrooms} onChange={e => setBedrooms(e.target.value)} placeholder={lookingUpPlaceholder}
                    className={inputClass('bedrooms')}
                  {...fieldA11y('bedrooms')} />
                  {fieldErrors.bedrooms ? <p id="err-bedrooms" role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.bedrooms}</p> : null}
                  {sourceTag('bedrooms', bedrooms)}
                </div>
                <div>
                  <label className="block text-sm font-medium text-app-text-strong mb-2">Bathrooms</label>
                  <input id="add-home-bathrooms" type="number" min="0" step="0.5" value={bathrooms} onChange={e => setBathrooms(e.target.value)} placeholder={lookingUpPlaceholder}
                    className={inputClass('bathrooms')}
                  {...fieldA11y('bathrooms')} />
                  {fieldErrors.bathrooms ? <p id="err-bathrooms" role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.bathrooms}</p> : null}
                  {sourceTag('bathrooms', bathrooms)}
                </div>
                <div>
                  <label className="block text-sm font-medium text-app-text-strong mb-2">Sq ft</label>
                  <input id="add-home-sq_ft" type="number" min="0" value={sqft} onChange={e => setSqft(e.target.value)} placeholder={lookingUpPlaceholder}
                    className={inputClass('sq_ft')}
                  {...fieldA11y('sq_ft')} />
                  {fieldErrors.sq_ft ? <p id="err-sq_ft" role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.sq_ft}</p> : null}
                  {sourceTag('sq_ft', sqft)}
                </div>
                <div>
                  <label className="block text-sm font-medium text-app-text-strong mb-2">Year built</label>
                  <input id="add-home-year_built" type="number" min="1600" max="2100" value={yearBuilt} onChange={e => setYearBuilt(e.target.value)} placeholder={lookingUpPlaceholder}
                    className={inputClass('year_built')}
                  {...fieldA11y('year_built')} />
                  {fieldErrors.year_built ? <p id="err-year_built" role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.year_built}</p> : null}
                  {sourceTag('year_built', yearBuilt)}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-app-text-strong mb-2">Lot size (sq ft, optional)</label>
                <input
                  type="number"
                  min="0"
                  value={lotSqft}
                  onChange={e => setLotSqft(e.target.value)}
                  placeholder={lookingUpPlaceholder}
                  className={inputClass('lot_sq_ft')}
                  {...fieldA11y('lot_sq_ft')}
                />
                {fieldErrors.lot_sq_ft ? <p id="err-lot_sq_ft" role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.lot_sq_ft}</p> : null}
                {sourceTag('lot_sq_ft', lotSqft)}
              </div>

              {/* Description */}
              <div>
                <label className="block text-sm font-medium text-app-text-strong mb-2">Description (optional)</label>
                <textarea
                  aria-label="Description"
                  maxLength={2000}
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  rows={3}
                  placeholder="Corner lot, ranch-style, recently renovated kitchen…"
                  className="w-full px-4 py-2 border border-app-border rounded-lg focus:outline-none focus:ring-2 focus:ring-black/20 resize-none"
                />
              </div>

              {/* The county record itself is for a verified owner (Property details), not this form:
                  only its basics above are filled in for the person to check. */}

              {/* Amenities grid */}
              <div>
                <label className="block text-sm font-medium text-app-text-strong mb-2">Amenities</label>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {AMENITIES_OPTIONS.map(a => (
                    <button
                      key={a.key}
                      type="button"
                      onClick={() => toggleAmenity(a.key)}
                      className={`flex items-center gap-2 p-2.5 rounded-lg border text-sm transition-colors ${
                        amenities[a.key]
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-700 font-medium'
                          : 'border-app-border text-app-text-secondary hover:border-app-border'
                      }`}
                    >
                      <span>{a.icon}</span>
                      <span className="text-xs">{a.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex justify-between gap-3 pt-4">
                <button onClick={() => setStep(1)} className="px-6 py-3 border border-app-border rounded-lg hover:bg-app-hover font-medium text-app-text-strong">
                  ← Back
                </button>
                <div className="flex gap-3">
                  <button onClick={() => { if (validateSetup()) setStep(4); }} className="px-4 py-3 text-app-text-secondary hover:text-app-text-strong text-sm font-medium">
                    Skip to review
                  </button>
                  <button onClick={() => setStep(3)} className="px-6 py-3 bg-black text-white rounded-lg hover:bg-gray-900 font-semibold">
                    Next →
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ============ STEP 3: YOUR SETUP ============ */}
          {step === 3 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-semibold text-app-text mb-1">
                  {isClaimingExistingHome ? 'Ask to join this home' : 'Your setup'}
                </h2>
                <p className="text-sm text-app-text-secondary">
                  {isClaimingExistingHome
                    ? 'Say how you live there.'
                    : 'Quick-start info for your household. Everything is optional and private.'}
                </p>
                {lateDetailsLine}
              </div>

              {isClaimingExistingHome ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  Somebody already added {addressCheckResult?.formatted_address || normalized?.label || normalized?.address}. If you own it, you show that next. Otherwise somebody there lets you in, or you show that you live there.
                </div>
              ) : null}

              {/* Ownership / Move-in */}
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-app-text-strong mb-2">Your relationship</label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      aria-pressed={isOwner}
                      onClick={() => setIsOwner(true)}
                      className={`flex-1 py-2.5 rounded-lg border-2 text-sm font-medium transition-colors ${
                        isOwner ? 'border-black bg-app-surface-raised' : 'border-app-border hover:border-app-border'
                      }`}
                    >
                      🏠 Owner
                    </button>
                    <button
                      type="button"
                      aria-pressed={!isOwner && residencyRole === 'renter'}
                      onClick={() => { setIsOwner(false); setResidencyRole('renter'); }}
                      className={`flex-1 py-2.5 rounded-lg border-2 text-sm font-medium transition-colors ${
                        !isOwner && residencyRole === 'renter' ? 'border-black bg-app-surface-raised' : 'border-app-border hover:border-app-border'
                      }`}
                    >
                      🔑 Renter / Tenant
                    </button>
                    {isClaimingExistingHome && <button type="button" aria-pressed={!isOwner && residencyRole === 'household'}
                      onClick={() => { setIsOwner(false); setResidencyRole('household'); }}
                      className={`flex-1 py-2.5 rounded-lg border-2 text-sm font-medium ${!isOwner && residencyRole === 'household' ? 'border-black bg-app-surface-raised' : 'border-app-border'}`}>
                      Household member
                    </button>}
                  </div>
                </div>
                {!isClaimingExistingHome && <div>
                  <label className="block text-sm font-medium text-app-text-strong mb-2">Move-in date</label>
                  <div className="flex gap-2">
                    <input
                      type="date"
                      aria-label="Move-in date"
                      value={moveInDate}
                      onChange={e => setMoveInDate(e.target.value)}
                      className="flex-1 px-4 py-2 border border-app-border rounded-lg focus:outline-none focus:ring-2 focus:ring-black/20"
                    />
                    {/* Movers first (Wedge v2 D5): one tap says "this is new", and the
                        place page opens with the first-week checklist. */}
                    <button
                      type="button"
                      onClick={() => setMoveInDate(new Date().toISOString().slice(0, 10))}
                      className="shrink-0 px-3 py-2 rounded-lg border border-app-border text-sm font-semibold text-app-text hover:border-primary-500"
                    >
                      Just moved here
                    </button>
                  </div>
                  <p className="text-xs text-app-text-secondary mt-1.5">Just moved? Your place page starts with the first-week checklist: pickup day, the previous resident&apos;s mail, utilities, schools.</p>
                </div>}
              </div>

              {!isClaimingExistingHome && <>
              {/* WiFi */}
              <div className="p-4 bg-app-surface-raised rounded-lg border border-app-border">
                <div className="flex items-center gap-2 mb-3">
                  <span className="text-lg">📶</span>
                  <span className="text-sm font-semibold text-app-text">WiFi credentials</span>
                  <span className="text-xs bg-app-surface-sunken text-app-text-secondary px-2 py-0.5 rounded-full">Protected household access</span>
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <input
                    aria-label="Network name (SSID)"
                    maxLength={200}
                    {...fieldA11y('wifi')}
                    value={wifiName}
                    onChange={e => setWifiName(e.target.value)}
                    placeholder="Network name (SSID)"
                    className="px-4 py-2 border border-app-border rounded-lg focus:outline-none focus:ring-2 focus:ring-black/20"
                  />
                  <div className="relative">
                    <input
                      aria-label="Wi-Fi password"
                      maxLength={200}
                      {...fieldA11y('wifi')}
                      value={wifiPassword}
                      onChange={e => setWifiPassword(e.target.value)}
                      placeholder="Password"
                      type={showWifiPassword ? 'text' : 'password'}
                      className="w-full px-4 py-2 pr-12 sm:pr-11 border border-app-border rounded-lg focus:outline-none focus:ring-2 focus:ring-black/20 text-base"
                    />
                    <button
                      type="button"
                      onClick={() => setShowWifiPassword(v => !v)}
                      className="absolute right-0 top-0 bottom-0 flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:right-2 sm:top-1/2 sm:-translate-y-1/2 sm:bottom-auto p-2 sm:p-1 rounded-r-lg sm:rounded text-app-text-secondary hover:text-app-text hover:bg-app-surface-sunken active:bg-app-surface-sunken touch-manipulation"
                      aria-label={showWifiPassword ? 'Hide password' : 'Show password'}
                    >
                      {showWifiPassword ? <EyeOff className="w-5 h-5 sm:w-4 sm:h-4" /> : <Eye className="w-5 h-5 sm:w-4 sm:h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              {fieldErrors.wifi && <p id="err-wifi" role="alert" className="text-sm text-red-700">{fieldErrors.wifi}</p>}

              {/* Entry & Parking Instructions */}
              <div>
                <label className="block text-sm font-medium text-app-text-strong mb-2">Entry instructions (optional)</label>
                <textarea
                  aria-label="Entry instructions"
                  maxLength={2000}
                  value={entryInstructions}
                  onChange={e => setEntryInstructions(e.target.value)}
                  rows={2}
                  placeholder="e.g. Use the side gate, code is 1234. Ring doorbell twice."
                  className="w-full px-4 py-2 border border-app-border rounded-lg focus:outline-none focus:ring-2 focus:ring-black/20 resize-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-app-text-strong mb-2">Parking instructions (optional)</label>
                <textarea
                  aria-label="Parking instructions"
                  maxLength={2000}
                  value={parkingInstructions}
                  onChange={e => setParkingInstructions(e.target.value)}
                  rows={2}
                  placeholder="e.g. Driveway on left, or street parking on NE Tacoma Ct."
                  className="w-full px-4 py-2 border border-app-border rounded-lg focus:outline-none focus:ring-2 focus:ring-black/20 resize-none"
                />
              </div>

              </>}

              <div className="flex justify-between gap-3 pt-4">
                <button onClick={() => setStep(isClaimingExistingHome ? 1 : 2)} className="px-6 py-3 border border-app-border rounded-lg hover:bg-app-hover font-medium text-app-text-strong">
                  ← Back
                </button>
                <button onClick={() => { if (validateSetup()) setStep(4); }} className="px-6 py-3 bg-black text-white rounded-lg hover:bg-gray-900 font-semibold">
                  Review →
                </button>
              </div>
            </div>
          )}

          {/* ============ STEP 4: REVIEW & CREATE ============ */}
          {step === 4 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-semibold text-app-text mb-1">
                  {isClaimingExistingHome ? 'Check your request' : 'Review your home'}
                </h2>
                <p className="text-sm text-app-text-secondary">
                  {isClaimingExistingHome
                    ? isOwner ? 'Next you show that you own it.' : 'We tell the people there who can let you in. Until then you see nothing of the home.'
                    : 'This saves your Home and optional setup together. Ownership and residency still need verification.'}
                </p>
                {lateDetailsLine}
              </div>

              {/* The privacy promise, again, on the last screen before the
                  address is committed (Wedge v2 §2). */}
              <PrivacyPromise />

              {/* Location summary */}
              <div className="p-4 bg-app-surface-raised rounded-lg border border-app-border space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-app-text">📍 Location</span>
                  <button onClick={() => setStep(1)} className="text-xs text-blue-600 hover:text-blue-800 font-medium">Edit</button>
                </div>
                <div className="text-sm text-app-text-strong">
                  {normalized?.label || normalized?.address || '—'}
                  {unit && <span className="text-app-text-muted ml-1">• {unit}</span>}
                </div>
              </div>

              {!isClaimingExistingHome ? (
                <div className="p-4 bg-app-surface-raised rounded-lg border border-app-border space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-app-text">🏠 Details</span>
                    <button onClick={() => setStep(2)} className="text-xs text-blue-600 hover:text-blue-800 font-medium">Edit</button>
                  </div>
                  <div className="text-sm text-app-text-strong flex flex-wrap gap-x-4 gap-y-1">
                    <span>{homeTypeIcon} {homeTypeLabel}</span>
                    {parsedBedrooms != null && <span>{parsedBedrooms} bed</span>}
                    {parsedBathrooms != null && <span>{parsedBathrooms} bath</span>}
                    {parsedSqft != null && <span>{parsedSqft.toLocaleString()} sq ft</span>}
                    {parsedLotSqft != null && <span>{parsedLotSqft.toLocaleString()} lot sq ft</span>}
                    {parsedYearBuilt != null && <span>Built {parsedYearBuilt}</span>}
                  </div>
                  {name && <div className="text-sm text-app-text-secondary">&quot;{name}&quot;</div>}
                  {description && <div className="text-sm text-app-text-secondary line-clamp-2">{description}</div>}
                  {activeAmenities.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {activeAmenities.map(a => (
                        <span key={a.key} className="text-xs bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full">
                          {a.icon} {a.label}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              {/* Setup summary */}
              <div className="p-4 bg-app-surface-raised rounded-lg border border-app-border space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-app-text">
                    {isClaimingExistingHome ? '🙋 Your request' : '⚙️ Setup'}
                  </span>
                  <button onClick={() => setStep(3)} className="text-xs text-blue-600 hover:text-blue-800 font-medium">Edit</button>
                </div>
                <div className="text-sm text-app-text-strong flex flex-wrap gap-x-4 gap-y-1">
                  <span>{isOwner ? '🏠 Owner' : isClaimingExistingHome && residencyRole === 'household' ? 'Household member' : '🔑 Renter'}</span>
                  {!isClaimingExistingHome && moveInDate && <span>Move-in: {moveInDate}</span>}
                  {!isClaimingExistingHome && wifiName && <span>📶 WiFi: {wifiName}</span>}
                  {!isClaimingExistingHome && entryInstructions && <span>🚪 Entry instructions set</span>}
                  {!isClaimingExistingHome && parkingInstructions && <span>🅿️ Parking instructions set</span>}
                </div>
              </div>

              <div className="flex justify-between gap-3 pt-4">
                <button onClick={() => setStep(3)} className="px-6 py-3 border border-app-border rounded-lg hover:bg-app-hover font-medium text-app-text-strong">
                  ← Back
                </button>
                <button
                  onClick={submit}
                  disabled={loading || !normalized}
                  className="px-8 py-3 bg-black text-white rounded-lg hover:bg-gray-900 font-semibold disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  {loading ? (isClaimingExistingHome ? 'Sending…' : 'Creating…') : isClaimingExistingHome ? (isOwner ? 'Continue' : 'Send request') : '✅ Create Home'}
                </button>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
