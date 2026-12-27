'use client';

import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import BusinessAddressFlow from '@/components/business/BusinessAddressFlow';
import {
  BUSINESS_CATEGORY_CHOICES,
  BUSINESS_TYPE_CHOICES,
  businessTypeLabel,
  savedCategoryName,
} from '@/components/business/businessCategories';
import type { EntityType } from '@pantopus/types';
import ClaimFlow from '@/components/business/claim/ClaimFlow';
import { websiteUrl } from '@/components/business/claim/parts';
import { PageNameField, pageNameFrom } from '@/components/business/PageNameField';
import { useFeatureFlagState } from '@/hooks/useFeatureFlag';

const STEPS = ['Type', 'Basic Info', 'Location', 'Hours', 'Media', 'Review'] as const;
const STEP_WORDS: Record<(typeof STEPS)[number], string> = {
  Type: 'What you do, so the right customers find you.',
  'Basic Info': 'What people see on your page. You can change most of it later.',
  Location: 'Where customers come, or where you work from.',
  Hours: 'When you are open. You can add holidays later.',
  Media: 'A logo and a wide picture for the top of your page.',
  Review: 'Check it, then publish. A draft stays hidden until you do.',
};
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

type HoursEntry = { day_of_week: number; open_time: string; close_time: string; is_closed: boolean };

const DEFAULT_HOURS: HoursEntry[] = DAY_NAMES.map((_, i) => ({
  day_of_week: i,
  open_time: i >= 1 && i <= 5 ? '09:00' : '',
  close_time: i >= 1 && i <= 5 ? '17:00' : '',
  is_closed: i === 0 || i === 6,
}));

// With `business_claim` on, the wizard opens on "Find your business" (K1–K6); "My business isn't listed — enter
// manually" opens the wizard below, as it is with the switch off.
export default function BusinessOnboardingPage() {
  const router = useRouter();
  // The business map's "Claim it" (`?claim_candidate_id=cat:<pantopus_id>`, and `name` to type in if it can't be found).
  const params = useSearchParams();
  const candidateId = params.get('claim_candidate_id')?.trim() || null;
  const prefillCategory = params.get('category')?.trim() || '';
  const prefillCity = params.get('city')?.trim() || '';
  const prefillState = params.get('state')?.trim() || '';
  const prefillZip = params.get('zipcode')?.trim() || '';
  const claim = useFeatureFlagState('business_claim');
  const [manualName, setManualName] = useState<string | null>(null);

  if (manualName !== null || claim.error || (claim.isFetched && !claim.enabled)) {
    return (
      <ManualBusinessWizard
        initialName={manualName || params.get('name')?.trim() || ''}
        initialCategory={prefillCategory}
        initialArea={[prefillCity, prefillState].filter(Boolean).join(', ') || prefillZip}
      />
    );
  }
  if (!claim.isFetched) return <div className="min-h-screen bg-app-surface-raised" data-testid="business-onboarding" />;
  return (
    <ClaimFlow
      mode="create"
      initialCandidateId={candidateId}
      initialQuery={params.get('name')?.trim() || ''}
      onManual={(query) => setManualName(query.trim())}
      onExit={() => router.push('/app/businesses')}
      onDone={(businessId) => router.push(`/app/businesses/${businessId}/dashboard`)}
    />
  );
}

function ManualBusinessWizard({
  initialName,
  initialCategory = '',
  initialArea = '',
}: {
  initialName: string;
  initialCategory?: string;
  initialArea?: string;
}) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [createdBusinessId, setCreatedBusinessId] = useState<string | null>(null);
  const [createdLocationId, setCreatedLocationId] = useState<string | null>(null);

  // What the business does (saved as its first category) and its legal entity type. Picking what it does sets the
  // type it starts with until the owner picks a type themselves.
  const matchedChoice = useMemo(() => {
    if (!initialCategory) return null;
    const lc = initialCategory.toLowerCase();
    return BUSINESS_CATEGORY_CHOICES.find(
      (c) => c.key.toLowerCase() === lc || c.label.toLowerCase() === lc || c.label.toLowerCase().includes(lc),
    ) || null;
  }, [initialCategory]);
  const [categoryKey, setCategoryKey] = useState<string | null>(matchedChoice?.key ?? null);
  const [entityType, setEntityType] = useState<EntityType>('for_profit');
  const [entityTypeChosen, setEntityTypeChosen] = useState(false);
  const [name, setName] = useState(initialName);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [description, setDescription] = useState(
    initialCategory && initialArea ? `${initialCategory} serving ${initialArea}.` : '',
  );
  const [categories, setCategories] = useState(matchedChoice ? '' : initialCategory);
  const [phone, setPhone] = useState('');
  const [website, setWebsite] = useState('');

  const [locationSkipped, setLocationSkipped] = useState(false);

  const [skipHours, setSkipHours] = useState(false);
  const [hours, setHours] = useState<HoursEntry[]>(DEFAULT_HOURS);

  const [skipMedia, setSkipMedia] = useState(false);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [bannerFile, setBannerFile] = useState<File | null>(null);

  const progressPct = useMemo(() => ((step + 1) / STEPS.length) * 100, [step]);
  const canBack = step > 0;
  const currentStep = STEPS[step];

  const next = () => { setError(''); setStep((s) => Math.min(STEPS.length - 1, s + 1)); };
  const back = () => { setError(''); if (canBack) setStep((s) => s - 1); else router.push('/app/businesses'); };

  const updateHour = (index: number, patch: Partial<HoursEntry>) => {
    setHours((prev) => prev.map((h, i) => (i === index ? { ...h, ...patch } : h)));
  };

  const ensureAuthed = () => {
    if (!getAuthToken()) {
      router.push('/login');
      return false;
    }
    return true;
  };

  const handleBasicInfoStep = async () => {
    if (!ensureAuthed()) return;
    if (!name.trim() || !username.trim() || !email.trim()) {
      setError('Your business needs a name, a page address and an email.');
      return;
    }

    if (!/^[a-z0-9_]{3,30}$/.test(username.trim())) {
      setError('A page address is 3 to 30 lowercase letters, numbers or underscores.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      // The chosen tile is the first category; `business_type` is the legal entity picked beside it.
      const typedCategories = categories
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const chosenCategory = savedCategoryName(BUSINESS_CATEGORY_CHOICES.find((c) => c.key === categoryKey));
      const profile = {
        name: name.trim(),
        business_type: entityType,
        description: description.trim(),
        categories: !chosenCategory || typedCategories.includes(chosenCategory)
          ? typedCategories
          : [chosenCategory, ...typedCategories],
        public_phone: phone.trim(),
        // "joes.com" is a website too: the server takes a whole web address.
        website: website.trim() ? websiteUrl(website) : '',
      };
      let businessId = createdBusinessId;
      if (!businessId) {
        // It takes shorter texts than the update below, which saves them whole.
        const result = await api.businesses.createBusinessFull({
          ...profile,
          name: profile.name.slice(0, 100),
          description: profile.description.slice(0, 2000),
          website: profile.website.length > 200 ? undefined : profile.website,
          username: username.trim(),
          email: email.trim(),
        });
        businessId = result.business?.id || null;
        if (!businessId) throw new Error('Business ID missing after creation');
        setCreatedBusinessId(businessId);
      }
      // Back/Next edits update the same draft. A recovered create can also
      // return an earlier draft, so confirm its editable fields before advancing.
      await api.businesses.updateBusiness(businessId, profile);
      next();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to create business');
    } finally {
      setSaving(false);
    }
  };

  const handleLocationComplete = (locationId: string) => {
    setCreatedLocationId(locationId);
    setLocationSkipped(false);
    next();
  };

  const handleLocationSkip = () => {
    setLocationSkipped(true);
    next();
  };

  const handleHoursStep = async () => {
    if (skipHours || !createdLocationId) {
      next();
      return;
    }
    if (!createdBusinessId) {
      setError('Business was not created yet.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.businesses.setLocationHours(createdBusinessId, createdLocationId, {
        hours: hours.map((h) => ({
          day_of_week: h.day_of_week,
          open_time: h.is_closed ? undefined : h.open_time || undefined,
          close_time: h.is_closed ? undefined : h.close_time || undefined,
          is_closed: h.is_closed,
        })),
      });
      next();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to save hours');
    } finally {
      setSaving(false);
    }
  };

  const handleMediaStep = async () => {
    if (!createdBusinessId) {
      setError('Business was not created yet.');
      return;
    }
    if (skipMedia || (!logoFile && !bannerFile)) {
      next();
      return;
    }

    setSaving(true);
    setError('');
    try {
      if (logoFile) {
        await api.upload.uploadBusinessMedia(createdBusinessId, logoFile, 'logo');
      }
      if (bannerFile) {
        await api.upload.uploadBusinessMedia(createdBusinessId, bannerFile, 'banner');
      }
      next();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to upload media');
    } finally {
      setSaving(false);
    }
  };

  const handlePublishStep = async () => {
    if (!createdBusinessId) {
      setError('Business was not created yet.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.businesses.publishBusiness(createdBusinessId);
      router.push(`/app/businesses/${createdBusinessId}/dashboard`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to publish business profile');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDraft = () => {
    if (!createdBusinessId) return;
    router.push(`/app/businesses/${createdBusinessId}/dashboard`);
  };

  const onNext = () => {
    if (currentStep === 'Type') {
      if (!name.trim()) { setError('Business name is required.'); return; }
      // A page address to start from, until they type their own.
      if (!username.trim() && !createdBusinessId) setUsername(pageNameFrom(name));
      return next();
    }
    if (currentStep === 'Basic Info') return void handleBasicInfoStep();
    // Location step is driven by BusinessAddressFlow callbacks, not the Next button
    if (currentStep === 'Location') return;
    if (currentStep === 'Hours') return void handleHoursStep();
    if (currentStep === 'Media') return void handleMediaStep();
    if (currentStep === 'Review') return void handlePublishStep();
  };

  return (
    <div className="min-h-screen bg-app-surface-raised" data-testid="business-onboarding">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8">
        <div className="flex items-center justify-between mb-5">
          <button data-testid="business-onboarding-back" onClick={back} className="text-sm text-app-text-secondary hover:text-app-text-strong">← Back</button>
          <div className="text-xs text-app-text-secondary" data-testid="business-onboarding-step">Step {step + 1} of {STEPS.length}</div>
        </div>

        <div className="h-2 bg-app-surface-sunken rounded-full overflow-hidden mb-6">
          <div className="h-2 bg-violet-600 transition-all" style={{ width: `${progressPct}%` }} />
        </div>

        <div className="bg-app-surface rounded-xl border border-app-border p-5 sm:p-6">
          <h1 className="text-xl font-semibold text-app-text" data-testid="business-onboarding-heading">{currentStep}</h1>
          <p className="text-sm text-app-text-secondary mt-1 mb-5">{STEP_WORDS[currentStep]}</p>

          {currentStep === 'Type' && (
            <div className="space-y-4">
              <label id="business-category-label" className="block text-sm font-medium text-app-text-strong">What does your business do?</label>
              <div className="flex flex-wrap gap-2" role="group" aria-labelledby="business-category-label">
                {BUSINESS_CATEGORY_CHOICES.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => {
                      setCategoryKey(c.key);
                      if (!entityTypeChosen) setEntityType(c.entityType);
                    }}
                    aria-pressed={categoryKey === c.key}
                    className={`px-3 py-1.5 rounded-full text-sm border transition ${
                      categoryKey === c.key
                        ? 'bg-violet-600 text-white border-violet-600'
                        : 'bg-app-surface text-app-text-strong border-app-border hover:border-gray-400'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              {categoryKey && (
                <p className="text-xs text-app-text-secondary" data-testid="business-category-subline">
                  {BUSINESS_CATEGORY_CHOICES.find((c) => c.key === categoryKey)?.subline}
                  {categoryKey === 'other' ? ' in Categories on the next step.' : ''}
                </p>
              )}
              <label className="block">
                <span className="block text-sm font-medium text-app-text-strong mb-1">Business type</span>
                <select
                  value={entityType}
                  data-testid="business-entity-type"
                  onChange={(e) => {
                    setEntityType(e.target.value as EntityType);
                    setEntityTypeChosen(true);
                  }}
                  className="w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500"
                >
                  {BUSINESS_TYPE_CHOICES.map((t) => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>
                <span className="mt-1 block text-xs text-app-text-secondary">
                  {BUSINESS_TYPE_CHOICES.find((t) => t.value === entityType)?.description}
                </span>
              </label>
              <Field label="Business Name *" value={name} onChange={setName} placeholder="My Business" />
            </div>
          )}

          {currentStep === 'Basic Info' && (
            <div className="space-y-4">
              <PageNameField disabled={!!createdBusinessId} value={username} onChange={setUsername} />
              <Field label="Email *" disabled={!!createdBusinessId} value={email} onChange={setEmail} type="email" placeholder="business@email.com" hint="Customers can write to you here. Your own email is fine." />
              {createdBusinessId && <p className="text-xs text-app-text-secondary">The page address and email are set for this draft. You can still change the rest.</p>}
              <Field label="Description" value={description} onChange={setDescription} placeholder="What you do, who you do it for, and what makes you different" multiline />
              <Field label="More categories" value={categories} onChange={setCategories} placeholder="Plumber, Emergency repair" hint="What else people might look for. Separate them with commas." />
              <Field label="Phone" value={phone} onChange={setPhone} type="tel" placeholder="(555) 123-4567" hint="Shown on your page, so customers can call." />
              <Field label="Website" value={website} onChange={setWebsite} placeholder="example.com" />
            </div>
          )}

          {currentStep === 'Location' && createdBusinessId && (
            <BusinessAddressFlow
              businessId={createdBusinessId}
              onComplete={handleLocationComplete}
              onSkip={handleLocationSkip}
            />
          )}

          {currentStep === 'Location' && !createdBusinessId && (
            <div className="text-sm text-red-600">Business must be created first. Go back and complete Basic Info.</div>
          )}

          {currentStep === 'Hours' && !createdLocationId && <p className="text-sm text-app-text-secondary">Add a location before setting its hours. You can do this later from Locations & Hours.</p>}
          {currentStep === 'Hours' && createdLocationId && (
            <div className="space-y-3">
              <label className="inline-flex items-center gap-2 text-sm text-app-text-strong">
                <input type="checkbox" checked={skipHours} onChange={(e) => setSkipHours(e.target.checked)} />
                Skip for now
              </label>
              {!skipHours && (
                <div className="space-y-2">
                  {hours.map((h, idx) => (
                    <div key={h.day_of_week} className="grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-2 text-sm text-app-text-strong">{DAY_NAMES[h.day_of_week]}</div>
                      <label className="col-span-3 text-sm inline-flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={h.is_closed}
                          onChange={(e) => updateHour(idx, { is_closed: e.target.checked })}
                        />
                        Closed
                      </label>
                      <input
                        className="col-span-3 rounded border border-app-border px-2 py-1 text-sm"
                        type="time"
                        aria-label={`${DAY_NAMES[h.day_of_week]} opening time`}
                        value={h.open_time}
                        disabled={h.is_closed}
                        onChange={(e) => updateHour(idx, { open_time: e.target.value })}
                      />
                      <input
                        className="col-span-3 rounded border border-app-border px-2 py-1 text-sm"
                        type="time"
                        aria-label={`${DAY_NAMES[h.day_of_week]} closing time`}
                        value={h.close_time}
                        disabled={h.is_closed}
                        onChange={(e) => updateHour(idx, { close_time: e.target.value })}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {currentStep === 'Media' && (
            <div className="space-y-4">
              <label className="inline-flex items-center gap-2 text-sm text-app-text-strong">
                <input type="checkbox" checked={skipMedia} onChange={(e) => setSkipMedia(e.target.checked)} />
                Skip for now
              </label>
              {!skipMedia && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-app-text-strong mb-1">Logo (square)</label>
                    <input type="file" accept="image/*" onChange={(e) => setLogoFile(e.target.files?.[0] || null)} />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-app-text-strong mb-1">Banner (16:9)</label>
                    <input type="file" accept="image/*" onChange={(e) => setBannerFile(e.target.files?.[0] || null)} />
                  </div>
                </>
              )}
            </div>
          )}

          {currentStep === 'Review' && (
            <div className="space-y-3 text-sm">
              <ReviewRow label="What it does" value={BUSINESS_CATEGORY_CHOICES.find((c) => c.key === categoryKey && c.key !== 'other')?.label || 'Not set'} />
              <ReviewRow label="Business Type" value={businessTypeLabel(entityType)} />
              <ReviewRow label="Business Name" value={name} />
              <ReviewRow label="Page address" value={`@${username}`} />
              <ReviewRow label="Email" value={email} />
              <ReviewRow label="Description" value={description || 'Not set'} />
              <ReviewRow
                label="Location"
                value={locationSkipped ? 'Skipped' : createdLocationId ? 'Configured' : 'Not set'}
              />
              <ReviewRow label="Hours" value={!createdLocationId ? 'Not configured — no location' : skipHours ? 'Skipped' : 'Configured'} />
              <ReviewRow label="Media" value={skipMedia ? 'Skipped' : [logoFile ? 'Logo' : '', bannerFile ? 'Banner' : ''].filter(Boolean).join(' + ') || 'Not set'} />
            </div>
          )}

          {error && (
            <div className="mt-5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}

          {/* Location step has its own flow controls — hide the shared Next button */}
          {currentStep !== 'Location' && (
            <div className="mt-6 flex items-center gap-2">
              {currentStep === 'Review' && (
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  className="px-4 py-2 rounded-lg border border-app-border text-sm font-medium text-app-text-strong hover:bg-app-hover"
                >
                  Save Draft
                </button>
              )}
              <button
                type="button"
                onClick={onNext}
                disabled={saving}
                data-testid={currentStep === 'Review' ? 'business-onboarding-publish' : 'business-onboarding-next'}
                className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50"
              >
                {saving ? 'Saving…' : currentStep === 'Review' ? 'Publish' : 'Next'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
  disabled = false,
  hint,
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  disabled?: boolean;
  hint?: string;
  multiline?: boolean;
}) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-app-text-strong mb-1">{label}</span>
      {multiline ? <textarea rows={4} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="w-full rounded-lg border border-app-border px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500" />
        : <input
        type={type}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-lg border border-app-border px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500"
      />}
      {hint && <span className="mt-1 block text-xs text-app-text-secondary">{hint}</span>}
    </label>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-12 gap-3">
      <div className="col-span-4 text-app-text-secondary">{label}</div>
      <div className="col-span-8 text-app-text">{value}</div>
    </div>
  );
}
