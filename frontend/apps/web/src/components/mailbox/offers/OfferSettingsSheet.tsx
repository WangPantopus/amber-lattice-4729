'use client';

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { mailCampaigns, type HomeMailPreferences, type HomeMailPreferencesPatch } from '@pantopus/api';

type CategoryOption = mailCampaigns.HomeOfferCategoryOption;
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { apiError } from '@/components/money/money';
import { mailboxKeys } from '@/lib/mailbox-queries';
import { BusinessMark } from './CouponTicket';

interface Props {
  open: boolean;
  onClose: () => void;
  /** The Homes whose offers are shown; the sheet is for one at a time. */
  homes: Array<{ home_id: string; label?: string | null }>;
  initialHomeId?: string | null;
}

/**
 * Household offer settings (Wave E): the Home's own switch for local offers, how many a week, the kinds of business,
 * and the businesses it stopped. Everyone in the household reads them; the Home's owner or an admin changes them.
 * Every change is saved as it is made.
 */
export default function OfferSettingsSheet({ open, onClose, homes, initialHomeId }: Props) {
  const queryClient = useQueryClient();
  const [homeId, setHomeId] = useState<string | null>(initialHomeId || homes[0]?.home_id || null);
  const [prefs, setPrefs] = useState<HomeMailPreferences | null>(null);
  // The kinds of business to choose from are the server's own list (the business map's groups).
  const [options, setOptions] = useState<CategoryOption[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [weekly, setWeekly] = useState(5);
  const loadedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setHomeId((current) => (current && homes.some((h) => h.home_id === current) ? current : initialHomeId || homes[0]?.home_id || null));
  }, [open, homes, initialHomeId]);

  useEffect(() => {
    if (!open || !homeId) return;
    let cancelled = false;
    loadedFor.current = homeId;
    setPrefs(null);
    setError('');
    mailCampaigns.getHomeMailPreferences(homeId)
      .then((answer) => {
        if (cancelled) return;
        setPrefs(answer.preferences);
        setOptions(answer.category_options ?? []);
        setWeekly(answer.preferences.max_offers_per_week);
        setCanEdit(answer.can_edit);
      })
      .catch((e) => { if (!cancelled) setError(apiError(e).message); });
    return () => { cancelled = true; };
  }, [open, homeId]);

  const save = async (changes: HomeMailPreferencesPatch, done?: string) => {
    if (!homeId || !canEdit) return;
    setSaving(true);
    setError('');
    try {
      const answer = await mailCampaigns.updateHomeMailPreferences(homeId, changes);
      if (loadedFor.current !== homeId) return;
      setPrefs(answer.preferences);
      if (answer.category_options) setOptions(answer.category_options);
      setWeekly(answer.preferences.max_offers_per_week);
      // The shelf is part of the Home drawer's list: read it again.
      void queryClient.invalidateQueries({ queryKey: [...mailboxKeys.all, 'drawer', 'home'] });
      if (done) toast.success(done);
    } catch (e) {
      setError(apiError(e).message);
      if (prefs) setWeekly(prefs.max_offers_per_week);
    } finally {
      setSaving(false);
    }
  };

  const off = prefs ? !prefs.allow_local_offers : false;
  const chosen = new Set(prefs?.preferred_categories ?? []);
  const known = new Set<string>(options.map((option) => option.key));

  return (
    <BottomSheet open={open} onClose={onClose} title="Household offer settings" subhead="For everyone at this home. Offers are never mixed with bills or personal mail.">
      <div className="space-y-5 px-1 pb-2" data-testid="offer-settings">
        {homes.length > 1 ? (
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-app-text-secondary">Home</span>
            <select
              value={homeId ?? ''}
              onChange={(e) => setHomeId(e.target.value)}
              className="h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-sm text-app-text"
            >
              {homes.map((home) => <option key={home.home_id} value={home.home_id}>{home.label || 'Home'}</option>)}
            </select>
          </label>
        ) : null}

        {error ? <p role="alert" className="rounded-xl border border-app-border bg-app-surface-sunken px-3 py-2 text-sm text-app-text">{error}</p> : null}

        {!prefs && !error ? (
          <div className="space-y-3" role="status" aria-label="Loading the settings">
            {[1, 2, 3].map((i) => <div key={i} className="h-10 animate-pulse rounded-xl bg-app-surface-sunken" />)}
          </div>
        ) : null}

        {prefs ? (
          <>
            {!canEdit ? (
              <p className="rounded-xl border border-app-border bg-app-surface-sunken px-3 py-2 text-sm text-app-text-secondary">
                Only this home&apos;s owner or an admin can change these.
              </p>
            ) : null}

            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p id="allow-offers-label" className="text-sm font-semibold text-app-text">Allow local offers</p>
                <p className="text-xs text-app-text-secondary">From verified businesses nearby, with the morning mail.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.allow_local_offers}
                aria-labelledby="allow-offers-label"
                disabled={!canEdit || saving}
                onClick={() => void save({ allow_local_offers: !prefs.allow_local_offers }, prefs.allow_local_offers ? 'Local offers are off for this home.' : 'Local offers are on for this home.')}
                className={`relative h-6 w-10 flex-shrink-0 rounded-full transition disabled:opacity-50 ${prefs.allow_local_offers ? 'bg-primary-600' : 'bg-gray-300 dark:bg-gray-600'}`}
              >
                <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${prefs.allow_local_offers ? 'left-[18px]' : 'left-0.5'}`} />
              </button>
            </div>

            <div className={off ? 'opacity-50' : ''}>
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="offers-per-week" className="font-semibold text-app-text">Most offers in a week</label>
                <span className="font-bold tabular-nums text-app-text">{weekly === 0 ? 'None' : `${weekly} a week`}</span>
              </div>
              <input
                id="offers-per-week"
                type="range"
                min={0}
                max={10}
                step={1}
                value={Math.min(weekly, 10)}
                disabled={!canEdit || off || saving}
                onChange={(e) => setWeekly(Number(e.target.value))}
                onMouseUp={() => { if (weekly !== prefs.max_offers_per_week) void save({ max_offers_per_week: weekly }); }}
                onTouchEnd={() => { if (weekly !== prefs.max_offers_per_week) void save({ max_offers_per_week: weekly }); }}
                onKeyUp={() => { if (weekly !== prefs.max_offers_per_week) void save({ max_offers_per_week: weekly }); }}
                onBlur={() => { if (weekly !== prefs.max_offers_per_week) void save({ max_offers_per_week: weekly }); }}
                className="mt-2 w-full accent-primary-600"
              />
              <div className="flex justify-between text-[11px] text-app-text-secondary"><span>0</span><span>5</span><span>10</span></div>
            </div>

            {options.length > 0 ? (
              <div className={off ? 'opacity-50' : ''} data-testid="offer-categories">
                <p className="text-sm font-semibold text-app-text">Kinds of business</p>
                <p className="text-xs text-app-text-secondary">{chosen.size ? 'Only the kinds you chose.' : 'Any kind. Choose some to narrow it.'}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {options.map((option) => {
                    const on = chosen.has(option.key);
                    // Only listed keys are sent: an older free-text choice is dropped by the first change.
                    const kept = [...chosen].filter((key) => known.has(key));
                    return (
                      <button
                        key={option.key}
                        type="button"
                        aria-pressed={on}
                        disabled={!canEdit || off || saving}
                        onClick={() => void save({ preferred_categories: on ? kept.filter((key) => key !== option.key) : [...kept, option.key] })}
                        className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition disabled:cursor-not-allowed ${on
                          ? 'border-primary-600 bg-primary-600 text-white'
                          : 'border-app-border bg-app-surface text-app-text-strong hover:bg-app-hover'}`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div>
              <p className="text-sm font-semibold text-app-text">Stopped businesses</p>
              {prefs.blocked_businesses.length === 0 ? (
                <p className="text-xs text-app-text-secondary">None. &ldquo;Stop offers from…&rdquo; on any offer adds one here.</p>
              ) : (
                <ul className="mt-2 divide-y divide-app-border-subtle overflow-hidden rounded-xl border border-app-border">
                  {prefs.blocked_businesses.map((business) => (
                    <li key={business.id} className="flex items-center gap-3 bg-app-surface px-3 py-2">
                      <BusinessMark name={business.name} logoUrl={business.logo_url} size={30} />
                      <span className="min-w-0 flex-1 truncate text-sm text-app-text">{business.name}</span>
                      {canEdit ? (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void save({ blocked_business_ids: prefs.blocked_business_ids.filter((id) => id !== business.id) }, `${business.name} can send offers again.`)}
                          className="min-h-[36px] rounded-lg px-2 text-xs font-semibold text-primary-600 hover:bg-app-hover disabled:opacity-50"
                        >
                          Allow again
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : null}
      </div>
    </BottomSheet>
  );
}
