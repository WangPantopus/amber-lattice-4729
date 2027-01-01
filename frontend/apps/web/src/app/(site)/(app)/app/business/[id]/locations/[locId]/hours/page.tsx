'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { X } from 'lucide-react';
import { useParams } from 'next/navigation';
import * as api from '@pantopus/api';
import { businessAccessQuery } from '@/components/business/useBusinessData';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { clock } from '@/components/businessMap/format';
import OtherLocations, { saveAtEach, savedAtEach, useOtherLocations } from '@/components/business/shared/OtherLocations';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
type WeeklyHour = {
  day_of_week: number;
  open_time: string;
  close_time: string;
  is_closed: boolean;
  notes?: string;
  present: boolean;
};
/** Open times a day can have (the server's limit): breakfast, lunch and dinner. */
const MAX_TIMES = 3;

/** "Fri, Dec 25, 2026" for a saved day; it is a calendar day, not a moment, so no time zone moves it. */
const dayText = (date: string) => new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const timeText = (time?: string | null) => (time?.startsWith('24:00') ? 'midnight' : clock(time) || time || '');
/** A close before the open is after midnight, the next day. */
const pastMidnight = (open?: string | null, close?: string | null) => Boolean(open && close && !close.startsWith('24:00') && close.slice(0, 5) < open.slice(0, 5));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const SPECIAL_INPUT = 'mt-1 w-full min-w-0 rounded border border-app-border bg-app-surface px-2 py-1.5 text-sm text-app-text disabled:bg-app-surface-sunken';
const emptySpecial = { date: '', end_date: '', open_time: '', close_time: '', is_closed: false, label: '' };

// A time input can't hold a saved 24:00 or a mistyped value; those stay text so the owner sees them.
const timeInputType = (value: string) => (!value || /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?$/.test(value) ? 'time' : 'text');

function editableHours(saved: api.businesses.BusinessHours[]): WeeklyHour[] {
  return DAY_NAMES.flatMap((_, day) => {
    const intervals = saved.filter((h) => h.day_of_week === day);
    if (intervals.length) {
      // A closed row beside open ones says nothing: the day is open.
      const open = intervals.filter((h) => !h.is_closed);
      return (open.length ? open : intervals.slice(0, 1)).map((h) => ({
        day_of_week: day,
        // A closed row has no times saved; unchecking Closed starts from the usual draft again.
        open_time: h.open_time || (h.is_closed ? '09:00' : ''),
        close_time: h.close_time || (h.is_closed ? '17:00' : ''),
        is_closed: h.is_closed,
        notes: h.notes ?? undefined,
        present: true,
      }));
    }
    // Keep the initial seven-day draft for a new schedule. Missing days in an
    // existing schedule stay unset until the owner explicitly adds them.
    return [{ day_of_week: day, open_time: '09:00', close_time: '17:00', is_closed: day === 0, present: saved.length === 0 }];
  });
}

export default function BusinessLocationHoursPage() {
  const params = useParams();
  const businessId = String(params.id || '');
  const locationId = String(params.locId || '');
  return <BusinessLocationHoursEditor key={`${businessId}:${locationId}`} businessId={businessId} locationId={locationId} />;
}

function BusinessLocationHoursEditor({ businessId, locationId }: { businessId: string; locationId: string }) {
  const [loading, setLoading] = useState(true);
  const [weeklyReady, setWeeklyReady] = useState(false);
  const [specialLoading, setSpecialLoading] = useState(true);
  const [specialError, setSpecialError] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [hours, setHours] = useState<WeeklyHour[]>([]);
  const [specialHours, setSpecialHours] = useState<api.businesses.BusinessSpecialHours[]>([]);
  const weeklyRequest = useRef(0);
  const specialRequest = useRef(0);
  const mutationPending = useRef(false);
  const access = useQuery({ ...businessAccessQuery(businessId), retry: false });
  // A background refresh (tabbing back to the window) keeps the last answer, so it can't interrupt typing.
  // The server checks every write, and a refresh that fails or loses access turns editing off.
  const canEdit = !access.isError && !!access.data?.hasAccess
    && (access.data.isOwner || access.data.permissions.includes('hours.edit'));
  const [specialForm, setSpecialForm] = useState(emptySpecial);
  // A business with several places sets the same hours, or the same holiday, at all of them in one go.
  const others = useOtherLocations(businessId, locationId, canEdit);
  const [weeklyAlso, setWeeklyAlso] = useState<Set<string>>(new Set());
  const [specialAlso, setSpecialAlso] = useState<Set<string>>(new Set());
  // The saved special day being changed; null while the form adds one.
  const [editingSpecial, setEditingSpecial] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);

  const loadWeekly = useCallback(async () => {
    const request = ++weeklyRequest.current;
    setLoading(true);
    setError('');
    try {
      const res = await api.businesses.getLocationHours(businessId, locationId);
      if (request !== weeklyRequest.current) return;
      setHours(editableHours(res.hours));
      setWeeklyReady(true);
    } catch (e: unknown) {
      if (request !== weeklyRequest.current) return;
      setWeeklyReady(false);
      setError(e instanceof Error ? e.message : 'Failed to load hours');
    } finally {
      if (request === weeklyRequest.current) setLoading(false);
    }
  }, [businessId, locationId]);

  const loadSpecial = useCallback(async () => {
    const request = ++specialRequest.current;
    setSpecialLoading(true);
    setSpecialError('');
    try {
      const res = await api.businesses.getSpecialHours(businessId, locationId);
      if (request === specialRequest.current) setSpecialHours(res.specialHours);
    } catch (e: unknown) {
      if (request === specialRequest.current) setSpecialError(e instanceof Error ? e.message : 'Failed to load special hours');
    } finally {
      if (request === specialRequest.current) setSpecialLoading(false);
    }
  }, [businessId, locationId]);

  useEffect(() => {
    void loadWeekly();
    void loadSpecial();
    return () => { weeklyRequest.current += 1; specialRequest.current += 1; };
  }, [loadWeekly, loadSpecial]);

  const updateHour = (idx: number, patch: Partial<WeeklyHour>) => {
    setHours((prev) => prev.map((h, i) => (i === idx ? { ...h, ...patch } : h)));
  };

  /** Closed is said of a whole day: its other open times go, and come back as one when it is open again. */
  const setClosed = (day: number, closed: boolean) => setHours((prev) => {
    const first = prev.findIndex((h) => h.day_of_week === day);
    return prev.filter((h, i) => h.day_of_week !== day || i === first)
      .map((h) => (h.day_of_week === day ? { ...h, is_closed: closed } : h));
  });
  const addTime = (day: number) => setHours((prev) => {
    const last = prev.map((h) => h.day_of_week).lastIndexOf(day);
    return [...prev.slice(0, last + 1), { day_of_week: day, open_time: '', close_time: '', is_closed: false, present: true }, ...prev.slice(last + 1)];
  });
  const removeTime = (idx: number) => setHours((prev) => prev.filter((_, i) => i !== idx));

  const saveWeekly = async () => {
    if (mutationPending.current || !weeklyReady || !canEdit) return;
    if (hours.some((h) => h.present && !h.is_closed && (!h.open_time || !h.close_time))) {
      setError('Enter an opening and a closing time for each open day, or mark it closed.');
      return;
    }
    mutationPending.current = true;
    setNotice('');
    setSaving(true);
    setError('');
    try {
      const week = {
        hours: hours.filter((h) => h.present).map((h) => ({
          day_of_week: h.day_of_week,
          open_time: h.is_closed ? undefined : h.open_time || undefined,
          close_time: h.is_closed ? undefined : h.close_time || undefined,
          is_closed: h.is_closed,
          notes: h.notes,
        })),
      };
      const res = await api.businesses.setLocationHours(businessId, locationId, week);
      setHours(editableHours(res.hours));
      const also = others.filter((place) => weeklyAlso.has(place.id));
      const failed = await saveAtEach(also, (id) => api.businesses.setLocationHours(businessId, id, week));
      const said = savedAtEach(also.length, failed);
      setWeeklyAlso(new Set(failed.map((place) => place.id)));
      setNotice(also.length ? said.notice : 'Weekly hours saved.');
      setError(said.error);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to save weekly hours');
    } finally {
      mutationPending.current = false;
      setSaving(false);
    }
  };

  const saveSpecial = async () => {
    if (mutationPending.current || !canEdit || specialLoading || specialError) return;
    setNotice('');
    const { date, end_date: endDate, is_closed: closed } = specialForm;
    const open = closed ? null : specialForm.open_time || null;
    const close = closed ? null : specialForm.close_time || null;
    const label = specialForm.label.trim();
    if (!date) { setError('Choose a date for the special hours.'); return; }
    if (!editingSpecial && endDate && endDate < date) { setError('The last day must be on or after the first.'); return; }
    // A day saved without times keeps its weekly hours and is only named. Never made here, where it would read as a
    // holiday someone forgot to mark closed; one the apps made can still be renamed.
    const saved = specialHours.find((h) => h.id === editingSpecial);
    const onlyNamed = Boolean(saved && !saved.is_closed && !saved.open_time && !open && !close && label);
    if (!closed && !onlyNamed && (!open || !close)) {
      setError('Enter opening and closing times, or mark the date as closed.');
      return;
    }
    setSaving(true);
    mutationPending.current = true;
    setError('');
    try {
      if (editingSpecial) {
        const { specialHour } = await api.businesses.updateSpecialHours(businessId, locationId, editingSpecial, {
          date, label: label || null, open_time: open, close_time: close, is_closed: closed,
        });
        setSpecialHours((prev) => prev.map((h) => (h.id === editingSpecial ? specialHour : h)).sort((a, b) => a.date.localeCompare(b.date)));
        setNotice('Special hours saved.');
      } else {
        const day = {
          date,
          ...(endDate && endDate !== date ? { end_date: endDate } : {}),
          label: label || undefined,
          open_time: open || undefined,
          close_time: close || undefined,
          is_closed: closed,
        };
        const res = await api.businesses.addSpecialHours(businessId, locationId, day);
        setSpecialHours((prev) => [...prev, ...(res.specialHours || [res.specialHour])].sort((a, b) => a.date.localeCompare(b.date)));
        const also = others.filter((place) => specialAlso.has(place.id));
        if (also.length) {
          const failed = await saveAtEach(also, (id) => api.businesses.addSpecialHours(businessId, id, day));
          setNotice(savedAtEach(also.length, failed).notice);
          // This day is saved here now, so saving it again would be refused: the others are named instead.
          setError(failed.length ? `Not added at ${failed.map((place) => place.label || place.city).join('; ')}: open that location to add it, or to change the special hours it already has.` : '');
          setSpecialAlso(new Set());
        }
      }
      setEditingSpecial(null);
      setSpecialForm(emptySpecial);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to save special hours');
    } finally {
      mutationPending.current = false;
      setSaving(false);
    }
  };

  const startSpecialEdit = (sh: api.businesses.BusinessSpecialHours) => {
    setError('');
    setNotice('');
    setEditingSpecial(sh.id);
    setSpecialForm({ date: sh.date.slice(0, 10), end_date: '', open_time: sh.open_time || '', close_time: sh.close_time || '', is_closed: sh.is_closed, label: sh.label || '' });
  };

  const removeSpecial = async (id: string) => {
    if (mutationPending.current || !canEdit || specialLoading || specialError) return;
    mutationPending.current = true;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api.businesses.deleteSpecialHours(businessId, locationId, id);
      setSpecialHours((prev) => prev.filter((h) => h.id !== id));
      if (editingSpecial === id) { setEditingSpecial(null); setSpecialForm(emptySpecial); }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to remove special hours');
    } finally {
      mutationPending.current = false;
      setSaving(false);
    }
  };

  const now = today();
  const past = specialHours.filter((sh) => sh.date.slice(0, 10) < now);
  const coming = specialHours.filter((sh) => sh.date.slice(0, 10) >= now);
  const specialOff = saving || !canEdit || specialLoading || !!specialError;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold text-app-text">Location Hours</h1>
          <p className="text-sm text-app-text-secondary mt-1">Weekly schedule and special date overrides</p>
        </div>
        <Link href={businessTabHref(businessId, 'locations')} className="px-3 py-1.5 rounded-lg border border-app-border text-sm text-app-text-strong hover:bg-app-hover">
          Back to Locations
        </Link>
      </div>

      {error && <div role="alert" className="text-sm text-red-600 mb-3">{error}</div>}
      {notice && <p role="status" className="text-sm text-green-700 mb-3">{notice}</p>}
      {access.isError && <div role="alert" className="text-sm text-red-600 mb-3">Editing access could not be checked. <button onClick={() => void access.refetch()} className="underline">Retry access check</button></div>}
      {access.isPending && <p className="text-sm text-app-text-secondary mb-3">Checking editing access...</p>}
      {access.isSuccess && !canEdit && <p className="text-sm text-app-text-secondary mb-3">You can view these hours. Editing access is required to make changes.</p>}

        <div className="space-y-5">
          <div className="bg-app-surface border border-app-border rounded-xl p-5">
            <h2 className="text-sm font-semibold text-app-text mb-3">Weekly Hours</h2>
            {loading && <p className="text-app-text-secondary">Loading weekly hours...</p>}
            {!loading && !weeklyReady && <button onClick={() => void loadWeekly()} className="text-sm underline">Retry weekly hours</button>}
            {!loading && weeklyReady && <>
            <fieldset disabled={saving || !canEdit} className="space-y-2">
              {DAY_NAMES.map((day, dayIndex) => {
                const rows = hours.map((h, idx) => ({ h, idx })).filter(({ h }) => h.day_of_week === dayIndex);
                const [{ h: firstRow, idx: firstIdx }] = rows;
                return (
                <div key={day} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-start border-b border-app-border-subtle pb-2 last:border-b-0" data-testid={`hours-${day}`}>
                  <div className="sm:col-span-3 text-sm text-app-text-strong sm:py-1">{day}</div>
                  {!firstRow.present ? <div className="sm:col-span-9 text-sm text-app-text-secondary sm:py-1">Not set · <button type="button" onClick={() => updateHour(firstIdx, { present: true })} className="underline disabled:opacity-50">Set {day} hours</button></div> : <>
                  <label className="sm:col-span-2 text-xs inline-flex items-center gap-1 sm:py-1.5">
                    <input
                      type="checkbox"
                      aria-label={`${day} closed`}
                      checked={firstRow.is_closed}
                      onChange={(e) => setClosed(dayIndex, e.target.checked)}
                    />
                    Closed
                  </label>
                  <div className="sm:col-span-7 space-y-2">
                    {rows.map(({ h, idx }, n) => {
                      const label = rows.length > 1 ? `${day}, time ${n + 1},` : day;
                      return (
                        <div key={n}>
                          <div className="flex items-center gap-2">
                            <input
                              type={timeInputType(h.open_time)}
                              step="any"
                              aria-label={`${label} opening time`}
                              disabled={h.is_closed}
                              value={h.open_time || ''}
                              onChange={(e) => updateHour(idx, { open_time: e.target.value })}
                              className="w-full min-w-0 flex-1 rounded border border-app-border px-2 py-1 text-sm disabled:bg-app-surface-sunken"
                            />
                            <span className="text-xs text-app-text-secondary" aria-hidden>to</span>
                            <input
                              type={timeInputType(h.close_time)}
                              step="any"
                              aria-label={`${label} closing time`}
                              disabled={h.is_closed}
                              value={h.close_time || ''}
                              onChange={(e) => updateHour(idx, { close_time: e.target.value })}
                              className="w-full min-w-0 flex-1 rounded border border-app-border px-2 py-1 text-sm disabled:bg-app-surface-sunken"
                            />
                            {canEdit && rows.length > 1 && (
                              <button type="button" onClick={() => removeTime(idx)} aria-label={`Remove ${label.replace(/,$/, '')}`} className="rounded p-1 text-app-text-secondary hover:bg-app-hover disabled:opacity-50">
                                <X className="h-4 w-4" aria-hidden />
                              </button>
                            )}
                          </div>
                          {h.notes && <p className="mt-1 text-xs text-app-text-secondary break-words">{h.notes}</p>}
                          {!h.is_closed && h.close_time?.startsWith('24:00') && <p className="mt-1 text-xs text-app-text-secondary">24:00 is midnight at the end of the day.</p>}
                          {!h.is_closed && pastMidnight(h.open_time, h.close_time) && <p className="mt-1 text-xs text-app-text-secondary">Closes after midnight, the next day.</p>}
                        </div>
                      );
                    })}
                    {canEdit && !firstRow.is_closed && rows.length < MAX_TIMES && (
                      <button type="button" onClick={() => addTime(dayIndex)} aria-label={`Add another open time on ${day}`} className="text-xs font-medium text-violet-600 hover:underline disabled:opacity-50">
                        Add another open time
                      </button>
                    )}
                  </div>
                  </>}
                </div>
              ); })}
            </fieldset>
            <OtherLocations locations={canEdit ? others : []} picked={weeklyAlso} onChange={setWeeklyAlso} disabled={saving} legend="Save the same week at my other locations" />
            <button
              onClick={saveWeekly}
              disabled={saving || !canEdit}
              className="mt-4 px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Weekly Hours'}
            </button>
            </>}
          </div>

          <div className="bg-app-surface border border-app-border rounded-xl p-5">
            <h2 className="text-sm font-semibold text-app-text mb-3">Special Hours</h2>
            {specialLoading && <p className="text-app-text-secondary mb-3">Loading special hours...</p>}
            {specialError && <div role="alert" className="text-sm text-red-600 mb-3">{specialError} <button onClick={() => void loadSpecial()} className="underline">Retry special hours</button></div>}
            <p className="mb-3 text-sm text-app-text-secondary">Holidays and other days that differ from your weekly hours. Customers see the next 30 days on your page.</p>
            {canEdit && <form onSubmit={(e) => { e.preventDefault(); void saveSpecial(); }}>
              <fieldset disabled={specialOff} className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                <label className="block text-xs text-app-text-secondary">{editingSpecial ? 'Date' : 'First day'}
                  <input type="date" aria-label="Date" value={specialForm.date} onChange={(e) => setSpecialForm((f) => ({ ...f, date: e.target.value }))} className={SPECIAL_INPUT} />
                </label>
                {!editingSpecial && <label className="block text-xs text-app-text-secondary">Last day, if it is more than one
                  <input type="date" aria-label="Last day" min={specialForm.date || undefined} value={specialForm.end_date} onChange={(e) => setSpecialForm((f) => ({ ...f, end_date: e.target.value }))} className={SPECIAL_INPUT} />
                </label>}
                <label className="block text-xs text-app-text-secondary sm:col-span-2">Name (optional)
                  <input type="text" aria-label="Label" placeholder="Christmas" maxLength={100} value={specialForm.label} onChange={(e) => setSpecialForm((f) => ({ ...f, label: e.target.value }))} className={SPECIAL_INPUT} />
                </label>
                <label className="inline-flex items-center gap-2 text-sm text-app-text sm:col-span-2">
                  <input type="checkbox" aria-label="Closed on special date" checked={specialForm.is_closed} onChange={(e) => setSpecialForm((f) => ({ ...f, is_closed: e.target.checked }))} />
                  Closed all day
                </label>
                {!specialForm.is_closed && <>
                  <label className="block text-xs text-app-text-secondary">Opens
                    <input type={timeInputType(specialForm.open_time)} step="any" aria-label="Opening time" value={specialForm.open_time} onChange={(e) => setSpecialForm((f) => ({ ...f, open_time: e.target.value }))} className={SPECIAL_INPUT} />
                  </label>
                  <label className="block text-xs text-app-text-secondary">Closes
                    <input type={timeInputType(specialForm.close_time)} step="any" aria-label="Closing time" value={specialForm.close_time} onChange={(e) => setSpecialForm((f) => ({ ...f, close_time: e.target.value }))} className={SPECIAL_INPUT} />
                  </label>
                </>}
              </fieldset>
              {!editingSpecial && <div className="mb-3"><OtherLocations locations={others} picked={specialAlso} onChange={setSpecialAlso} disabled={specialOff} legend="Add it at my other locations too" /></div>}
              <div className="flex gap-2">
                <button type="submit" disabled={specialOff} className="px-3 py-1.5 rounded-lg border border-app-border text-sm text-app-text-strong hover:bg-app-hover disabled:opacity-50">
                  {editingSpecial ? 'Save Special Hours' : 'Add Special Hours'}
                </button>
                {editingSpecial && <button type="button" disabled={saving} onClick={() => { setEditingSpecial(null); setSpecialForm(emptySpecial); setError(''); }} className="px-3 py-1.5 text-sm text-app-text-secondary hover:underline disabled:opacity-50">Cancel</button>}
              </div>
            </form>}

            {!specialLoading && !specialError && <div className="mt-4 space-y-2">
              {coming.length === 0 && <div className="text-sm text-app-text-secondary">No special hours coming up.</div>}
              {[...coming, ...(showPast ? [...past].reverse() : [])].map((sh) => (
                <div key={sh.id} data-testid={`special-${sh.date.slice(0, 10)}`} className={`flex flex-wrap items-center justify-between gap-2 break-words text-sm border rounded px-3 py-2 ${editingSpecial === sh.id ? 'border-violet-500' : 'border-app-border'}`}>
                  <div>
                    <span className="font-medium text-app-text">{dayText(sh.date)}</span>
                    {sh.label ? <span className="text-app-text-secondary"> · {sh.label}</span> : null}
                    <span className="text-app-text-secondary ml-2">{sh.is_closed ? 'Closed' : sh.open_time && sh.close_time ? `${timeText(sh.open_time)} to ${timeText(sh.close_time)}` : 'Usual hours'}</span>
                  </div>
                  {canEdit && <div className="flex gap-3">
                    <button type="button" onClick={() => startSpecialEdit(sh)} disabled={specialOff} aria-label={`Edit ${dayText(sh.date)}`} className="text-xs text-violet-600 hover:underline disabled:opacity-50">
                      Edit
                    </button>
                    <button type="button" onClick={() => void removeSpecial(sh.id)} disabled={specialOff} aria-label={`Remove ${dayText(sh.date)}`} className="text-xs text-red-600 hover:underline disabled:opacity-50">
                      Remove
                    </button>
                  </div>}
                </div>
              ))}
              {past.length > 0 && <button type="button" onClick={() => setShowPast(!showPast)} aria-expanded={showPast} className="text-xs text-app-text-secondary underline">{showPast ? 'Hide past days' : `Show past days (${past.length})`}</button>}
            </div>}
          </div>
        </div>
    </div>
  );
}
