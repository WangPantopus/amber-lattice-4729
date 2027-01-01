'use client';

import { useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import * as api from '@pantopus/api';
import { stashPendingPlan } from './pendingPlan';
import { localInput } from './PlanScheduleFields';
import { nextTime, timesOf } from './quickStarts';
import { stampEntryIntent } from '@/lib/entryIntent';

interface OccasionPreset {
  label: string;
  kind: api.plans.Kind;
  placeholder: string;
  defaultBring: string[];
  allowsHome: boolean;
  /** When it usually happens (0 Sunday to 6 Saturday, hour, minute) and for how long: a start to change. */
  usually: [weekday: number, hour: number, minute: number, minutes: number];
  details?: api.plans.KindDetails;
}

const PRESETS: OccasionPreset[] = [
  { label: 'Dinner', kind: 'food_drinks', placeholder: 'Friday taco & game night', defaultBring: ['Sparkling water', 'Chips & guac', 'Dessert'], allowsHome: true, usually: [5, 18, 30, 120] },
  { label: 'Coffee walk', kind: 'walk_coffee', placeholder: 'Saturday coffee walk by the river', defaultBring: [], allowsHome: false, usually: [6, 10, 0, 60], details: { walk_kind: 'coffee', pace: 'easy' } },
  { label: 'Birthday', kind: 'something_else', placeholder: 'Maya’s 30th backyard dinner', defaultBring: ['Drinks', 'Cake or dessert', 'Ice'], allowsHome: true, usually: [6, 16, 0, 180] },
  { label: 'Potluck', kind: 'food_drinks', placeholder: 'Sunday backyard potluck', defaultBring: ['Main dish', 'Salad or side', 'Drinks'], allowsHome: true, usually: [0, 16, 0, 180] },
  { label: 'Game night', kind: 'game_night', placeholder: 'Board games & pizza', defaultBring: ['Snacks', 'Drinks', 'Favorite game'], allowsHome: true, usually: [5, 19, 0, 180] },
  { label: 'Playdate', kind: 'playdate', placeholder: 'Saturday morning park playdate', defaultBring: ['Kid snacks', 'Extra wipes', 'Coffee'], allowsHome: false, usually: [6, 10, 0, 90] },
  { label: 'Watch party', kind: 'watch_party', placeholder: 'Sunday game watch party', defaultBring: ['Wings or dip', 'Drinks', 'Chips'], allowsHome: true, usually: [0, 13, 0, 180] },
  { label: 'Pickleball', kind: 'pickup_game', placeholder: 'Evening doubles at the courts', defaultBring: ['Extra paddles', 'Balls', 'Water'], allowsHome: false, usually: [6, 9, 0, 90] },
  { label: 'Run', kind: 'outdoors', placeholder: 'Easy Saturday run', defaultBring: ['Water'], allowsHome: false, usually: [6, 8, 0, 45], details: { outdoor_kind: 'run', pace: 'easy' } },
];

const usualStart = (preset: OccasionPreset) => nextTime(preset.usually[0], preset.usually[1], preset.usually[2]);
const WHEN = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function presetForParam(param: string | null): OccasionPreset {
  if (!param) return PRESETS[0];
  const lower = param.trim().toLowerCase();
  return PRESETS.find((p) => p.label.toLowerCase() === lower) || PRESETS[0];
}

export default function PublicPlanBuilder() {
  const router = useRouter();
  const params = useSearchParams();
  const initialPreset = presetForParam(params.get('occasion'));
  const initialTitle = (params.get('title') || '').trim();

  const [preset, setPreset] = useState<OccasionPreset>(initialPreset);
  const [title, setTitle] = useState(initialTitle);
  // The chosen kind's usual time until the person picks one of their own.
  const [start, setStart] = useState(() => localInput(usualStart(initialPreset).toISOString()));
  const [startPicked, setStartPicked] = useState(false);
  const startsAt = start && Number.isFinite(Date.parse(start)) ? new Date(start) : null;
  const [offerDates, setOfferDates] = useState(false);
  // Not ticked for them: a plan at home needs a home on Pantopus, and most people here have none yet.
  const [atHome, setAtHome] = useState(false);
  const [bringItems, setBringItems] = useState<string[]>(initialPreset.defaultBring);
  const [newItem, setNewItem] = useState('');
  const [claimedIdx, setClaimedIdx] = useState<number | null>(null);
  const [previewRsvp, setPreviewRsvp] = useState<'in' | 'maybe' | null>(null);

  const selectPreset = (next: OccasionPreset) => {
    setPreset(next);
    if (!next.allowsHome) setAtHome(false);
    setBringItems(next.defaultBring);
    setClaimedIdx(null);
    if (!startPicked) setStart(localInput(usualStart(next).toISOString()));
  };

  const addBringItem = () => {
    const clean = newItem.trim().slice(0, 60);
    if (!clean || bringItems.length >= 8) return;
    setBringItems((prev) => [...prev, clean]);
    setNewItem('');
  };

  const removeBringItem = (idx: number) => {
    setBringItems((prev) => prev.filter((_, i) => i !== idx));
    if (claimedIdx === idx) setClaimedIdx(null);
  };

  const handleContinue = (e: FormEvent) => {
    e.preventDefault();
    stampEntryIntent('plan');
    const finalTitle = title.trim() || preset.placeholder;
    const draftId = stashPendingPlan({
      title: finalTitle,
      kind: preset.kind,
      occasionLabel: preset.label,
      audience: 'invited',
      atHome: preset.allowsHome ? atHome : false,
      offerDates,
      time: startsAt && startsAt.getTime() > Date.now() ? timesOf(startsAt, preset.usually[3]) : undefined,
      details: preset.details,
      bringItems,
    });
    const dest = draftId ? `/app/plans/new?draft=${encodeURIComponent(draftId)}` : '/app/plans/new';
    if (api.hasActiveSession()) {
      router.push(dest);
    } else {
      router.push(`/register?redirectTo=${encodeURIComponent(dest)}`);
    }
  };

  const displayTitle = title.trim() || preset.placeholder;

  return (
    <div
      style={{
        marginTop: 28,
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
        gap: 20,
        alignItems: 'start',
      }}
    >
      {/* Left: 30-second interactive draft form */}
      <form
        onSubmit={handleContinue}
        style={{
          padding: 20,
          borderRadius: 20,
          border: '1px solid rgba(255,255,255,0.16)',
          background: 'rgba(13,20,44,0.78)',
          display: 'grid',
          gap: 14,
        }}
      >
        <div style={{ fontSize: 12, fontFamily: 'var(--mono)', textTransform: 'uppercase', letterSpacing: '0.12em', color: '#ffc867' }}>
          Draft your invite — no account needed yet
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }} role="group" aria-label="Plan occasion">
          {PRESETS.map((p) => {
            const active = p.label === preset.label;
            return (
              <button
                key={p.label}
                type="button"
                onClick={() => selectPreset(p)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 999,
                  border: active ? '1px solid #ffc867' : '1px solid rgba(255,255,255,0.18)',
                  background: active ? 'rgba(255,200,103,0.18)' : 'rgba(9,14,32,0.65)',
                  color: active ? '#ffc867' : '#d5daec',
                  fontSize: 13,
                  fontWeight: active ? 600 : 500,
                  cursor: 'pointer',
                }}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <label style={{ display: 'grid', gap: 6, fontSize: 13, color: '#c9cee2' }}>
          <span>What are you planning?</span>
          <input
            type="text"
            maxLength={80}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={preset.placeholder}
            aria-label="Plan title"
            style={{
              height: 44,
              padding: '0 14px',
              borderRadius: 12,
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(9,14,32,0.82)',
              color: '#f4f1e8',
              fontSize: 15,
              outline: 'none',
            }}
          />
        </label>

        <div style={{ display: 'grid', gap: 8 }}>
          <label style={{ display: 'grid', gap: 6, fontSize: 13, color: '#c9cee2' }}>
            <span>When</span>
            <input
              type="datetime-local"
              value={start}
              disabled={offerDates}
              onChange={(e) => { setStart(e.target.value); setStartPicked(true); }}
              aria-label="Plan date and time"
              style={{
                height: 42,
                padding: '0 14px',
                borderRadius: 12,
                border: '1px solid rgba(255,255,255,0.18)',
                background: 'rgba(9,14,32,0.72)',
                color: offerDates ? 'rgba(201,206,226,0.5)' : '#f4f1e8',
                fontSize: 14,
                outline: 'none',
              }}
            />
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 13, color: '#c9cee2' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, cursor: 'pointer' }}>
              <input type="checkbox" checked={offerDates} onChange={(e) => setOfferDates(e.target.checked)} />
              Let guests vote on dates
            </label>
            {preset.allowsHome && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, cursor: 'pointer' }}>
                <input type="checkbox" checked={atHome} onChange={(e) => setAtHome(e.target.checked)} />
                At my home (hidden until I say yes)
              </label>
            )}
          </div>
        </div>

        <div style={{ display: 'grid', gap: 8 }}>
          <span style={{ fontSize: 13, color: '#c9cee2' }}>Bring list (optional)</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {bringItems.map((item, idx) => (
              <span
                key={`${item}-${idx}`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 999,
                  background: 'rgba(255,255,255,0.08)',
                  border: '1px solid rgba(255,255,255,0.16)',
                  fontSize: 12,
                  color: '#f4f1e8',
                }}
              >
                {item}
                <button
                  type="button"
                  aria-label={`Remove ${item}`}
                  onClick={() => removeBringItem(idx)}
                  style={{ background: 'none', border: 0, color: '#c9cee2', cursor: 'pointer', padding: 0, fontSize: 13 }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              value={newItem}
              onChange={(e) => setNewItem(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addBringItem(); } }}
              placeholder="Add item (e.g. Ice, Lemonade)…"
              aria-label="Add bring list item"
              style={{
                flex: 1,
                height: 38,
                padding: '0 12px',
                borderRadius: 10,
                border: '1px solid rgba(255,255,255,0.16)',
                background: 'rgba(9,14,32,0.65)',
                color: '#f4f1e8',
                fontSize: 13,
                outline: 'none',
              }}
            />
            <button
              type="button"
              onClick={addBringItem}
              style={{
                height: 38,
                padding: '0 14px',
                borderRadius: 10,
                border: '1px solid rgba(255,255,255,0.2)',
                background: 'rgba(255,255,255,0.08)',
                color: '#f4f1e8',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Add
            </button>
          </div>
        </div>

        <button
          type="submit"
          style={{
            height: 46,
            borderRadius: 999,
            border: 0,
            background: '#ffc867',
            color: '#2b1c02',
            fontWeight: 700,
            fontSize: 15,
            cursor: 'pointer',
            marginTop: 4,
          }}
        >
          Get your share link (Free) →
        </button>
        <p style={{ margin: 0, fontSize: 12, color: 'rgba(201,206,226,0.78)' }}>
          Your draft stays saved while you finish in 1 tap. Guests RSVP in a browser with no app download.
        </p>
      </form>

      {/* Right: Live guest invite preview */}
      <div
        style={{
          padding: 20,
          borderRadius: 20,
          border: '1px solid rgba(255,255,255,0.16)',
          background: 'rgba(9,14,32,0.88)',
          display: 'grid',
          gap: 14,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontSize: 11, fontFamily: 'var(--mono)', textTransform: 'uppercase', letterSpacing: '0.12em', color: 'rgba(201,206,226,0.78)' }}>
            Live guest link preview
          </span>
          <span style={{ padding: '3px 9px', borderRadius: 999, background: 'rgba(16,185,129,0.16)', color: '#6ee7b7', fontSize: 11, fontWeight: 600 }}>
            No app required
          </span>
        </div>

        <div>
          <span style={{ display: 'inline-block', padding: '3px 10px', borderRadius: 999, background: 'rgba(255,200,103,0.16)', color: '#ffc867', fontSize: 12, fontWeight: 600 }}>
            {preset.label}
          </span>
          <h2 style={{ margin: '10px 0 4px', fontSize: 22, fontWeight: 700, color: '#f4f1e8', lineHeight: 1.2 }}>
            {displayTitle}
          </h2>
          <p style={{ margin: 0, fontSize: 13, color: '#c9cee2' }}>
            {offerDates ? 'Date poll open — guests vote on times' : (startsAt ? WHEN.format(startsAt) : 'Date & time set by host')}
          </p>
        </div>

        {preset.allowsHome && atHome ? (
          <div style={{ padding: '10px 12px', borderRadius: 12, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.12)', fontSize: 12, color: '#c9cee2' }}>
            Exact home address stays private until the host says yes.
          </div>
        ) : (
          <div style={{ padding: '10px 12px', borderRadius: 12, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.12)', fontSize: 12, color: '#c9cee2' }}>
            Meets at a public spot. Exact pin unlocks once you’re in.
          </div>
        )}

        <div style={{ display: 'grid', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: '#f4f1e8' }}>Try the guest RSVP:</span>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <button
              type="button"
              onClick={() => setPreviewRsvp('in')}
              style={{
                height: 38,
                borderRadius: 10,
                border: previewRsvp === 'in' ? '1px solid #34d399' : '1px solid rgba(255,255,255,0.2)',
                background: previewRsvp === 'in' ? 'rgba(16,185,129,0.22)' : 'rgba(255,255,255,0.06)',
                color: previewRsvp === 'in' ? '#6ee7b7' : '#f4f1e8',
                fontWeight: 600,
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              {previewRsvp === 'in' ? '✓ I’m in!' : 'I’m in'}
            </button>
            <button
              type="button"
              onClick={() => setPreviewRsvp('maybe')}
              style={{
                height: 38,
                borderRadius: 10,
                border: previewRsvp === 'maybe' ? '1px solid #ffc867' : '1px solid rgba(255,255,255,0.2)',
                background: previewRsvp === 'maybe' ? 'rgba(255,200,103,0.18)' : 'rgba(255,255,255,0.06)',
                color: previewRsvp === 'maybe' ? '#ffc867' : '#f4f1e8',
                fontWeight: 600,
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              {previewRsvp === 'maybe' ? '✓ Maybe' : 'Maybe'}
            </button>
          </div>
        </div>

        {bringItems.length > 0 && (
          <div style={{ display: 'grid', gap: 6, borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 12 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#f4f1e8' }}>Bring list (guests tap to claim):</span>
            {bringItems.map((item, idx) => {
              const taken = claimedIdx === idx;
              return (
                <button
                  key={`${item}-${idx}`}
                  type="button"
                  onClick={() => setClaimedIdx(taken ? null : idx)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 12px',
                    borderRadius: 10,
                    border: '1px solid rgba(255,255,255,0.12)',
                    background: 'rgba(255,255,255,0.05)',
                    color: '#f4f1e8',
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  <span>{item}</span>
                  <span style={{ fontSize: 12, fontWeight: 600, color: taken ? '#6ee7b7' : '#ffc867' }}>
                    {taken ? '✓ You’re bringing this' : 'Claim'}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
