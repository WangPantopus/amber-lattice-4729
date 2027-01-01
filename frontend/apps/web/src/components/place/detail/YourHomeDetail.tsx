// ============================================================
// Place — Your Home detail (C4).
// Property facts, the value estimate with its range, and the
// assessment — all from the Band-B `your_home` section, which is the
// same county record behind /app/homes/[id]/property-details (linked
// below for the full public record). A private, device-local mortgage
// input turns into an equity figure only the resident can see.
// The value, assessment and equity are the confirmed owner's; renters and
// household members see the Home's facts and systems.
// ============================================================

'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { LucideIcon } from 'lucide-react';
import { HomeValueCardRows } from '@/components/home/PropertyValueCard';
import type { PlaceIntelligence, PlaceYourHomeData, PlaceHomeSystemsData, PlaceHomeSystem } from '@pantopus/types';
import {
  Calendar,
  Ruler,
  Bed,
  Trees,
  House,
  Landmark,
  Calculator,
  Pencil,
  Lock,
  FileText,
  ChevronRight,
  Wrench,
} from 'lucide-react';
import { LockedCard, DetailHeader, DetailSectionLabel, SourceNote, InfoNote, HIT_AREA } from '@/components/archetypes/place';
import { useHomeAccess } from '@/hooks/useHomeAccess';
import { queryKeys } from '@/lib/query-keys';
import { findPlaceSection, detailAddress, sectionReading } from './sections';
import { usd, fmtMonthYear, apiErrorText } from './format';
import SectionGap from './SectionGap';
import { MoneyField, PrivacyNote, SkyButton, parseMoney, groupDigits } from './fields';
import { useLocalDraft } from './useLocalDraft';

// ── Property facts — 2×2 grid ───────────────────────────────
function FactRow({ icon: Icon, label, value, border }: { icon: LucideIcon; label: string; value: string; border: string }) {
  return (
    <div className={`flex items-center gap-3 px-3 py-3.5 ${border}`}>
      <span className="w-[34px] h-[34px] rounded-[9px] bg-app-home-bg flex items-center justify-center shrink-0">
        <Icon size={18} strokeWidth={2} className="text-app-home" />
      </span>
      <div className="min-w-0">
        <div className="text-[11px] font-semibold tracking-[0.03em] uppercase text-app-text-muted">{label}</div>
        <div className="text-[15px] font-semibold text-app-text mt-0.5">{value}</div>
      </div>
    </div>
  );
}

function FactsCard({ data }: { data: PlaceYourHomeData }) {
  const beds = data.bedrooms != null ? `${data.bedrooms} bd` : null;
  const baths = data.bathrooms != null ? `${data.bathrooms} ba` : null;
  const facts: { icon: LucideIcon; label: string; value: string }[] = [];
  facts.push({ icon: Calendar, label: 'Year built', value: data.year_built ? String(data.year_built) : '—' });
  facts.push({ icon: Ruler, label: 'Living area', value: data.sqft ? `${data.sqft.toLocaleString('en-US')} sqft` : '—' });
  facts.push({ icon: Bed, label: 'Bed · bath', value: [beds, baths].filter(Boolean).join(' · ') || '—' });
  facts.push({ icon: Trees, label: 'Lot size', value: data.lot_sqft ? `${data.lot_sqft.toLocaleString('en-US')} sqft` : '—' });
  return (
    <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm p-1.5">
      <div className="grid grid-cols-2">
        {facts.map((f, i) => (
          <FactRow
            key={f.label}
            icon={f.icon}
            label={f.label}
            value={f.value}
            border={`${i % 2 === 0 ? 'border-r border-app-border-subtle' : ''} ${i < 2 ? 'border-b border-app-border-subtle' : ''}`}
          />
        ))}
      </div>
    </div>
  );
}

// No record of this home: the server's labeled estimates, apart from the facts above.
function EstimateCard({ estimate }: { estimate: NonNullable<PlaceYourHomeData['estimate']> }) {
  return (
    <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm px-4 py-3.5">
      <div className="text-[13px] font-semibold text-app-text">{estimate.title}</div>
      <dl className="mt-1.5">
        {estimate.rows.map((row) => (
          <div key={row.id} className="flex items-baseline justify-between gap-3 py-1.5 border-b border-app-border-subtle last:border-b-0">
            <dt className="text-[13px] text-app-text-secondary">{row.label}</dt>
            <dd className="text-[14px] font-medium text-app-text text-right">{row.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[12px] leading-relaxed text-app-text-muted">{estimate.note}</p>
      <p className="mt-1 text-[12px] leading-relaxed text-app-text-muted">{estimate.footer}</p>
    </div>
  );
}

function ValueCard({ data }: { data: PlaceYourHomeData }) {
  if (data.value_card) {
    const card = data.value_card;
    return (
      <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm p-[18px]">
        <div className="text-[13px] font-semibold text-app-text-secondary">{card.title}</div>
        {card.value ? (
          <div className="text-[34px] leading-10 font-bold -tracking-[0.02em] text-app-text mt-1">{card.value}</div>
        ) : (
          <div className="text-[13px] text-app-text-muted mt-1">{card.empty_message}</div>
        )}
        <HomeValueCardRows card={card} />
      </div>
    );
  }
  const value = usd(data.estimated_value);
  const low = usd(data.value_low);
  const high = usd(data.value_high);
  return (
    <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm p-[18px]">
      <div className="text-[13px] font-semibold text-app-text-secondary">{data.value_title || 'Estimated market value'}</div>
      <div className="text-[34px] leading-10 font-bold -tracking-[0.02em] text-app-text mt-1">{value ?? 'Not estimated yet'}</div>
      {/* The value and its range only: there is no value history or block series to chart. */}
      {low && high ? <div className="text-[13px] text-app-text-muted">Range {low}–{high}</div> : null}
    </div>
  );
}

// Assessment + the tax-appeal INFORMATIONAL layer (#2). Strictly
// educational by design (legal gate): it explains that appeals exist, never
// a savings figure, never advice, and no comparison with a market value here:
// many states assess at a share of value by law, so a gap says nothing.
function AssessmentCard({ data }: { data: PlaceYourHomeData }) {
  const assessed = usd(data.assessed_value);
  if (!assessed) return null;

  return (
    <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm px-4 py-3.5">
      {/* The server's card already shows the figure with its year. */}
      {data.value_card ? null : (
        <div className="flex items-center gap-3 mb-2.5">
          <span className="w-[34px] h-[34px] rounded-[9px] bg-app-home-bg flex items-center justify-center shrink-0">
            <Landmark size={18} strokeWidth={2} className="text-app-home" />
          </span>
          <div className="flex-1 min-w-0">
            <div className="text-[15px] font-semibold text-app-text">Assessed value</div>
            <div className="text-[12.5px] text-app-text-muted mt-0.5">Latest county tax roll</div>
          </div>
          <div className="text-base font-semibold text-app-text">{assessed}</div>
        </div>
      )}
      <div className="text-[12px] text-app-text-muted leading-[17px]">
        Every county lets homeowners appeal an assessment they believe is too high — usually a form and an
        evidence window each year. Search &ldquo;{'assessment appeal'}&rdquo; with your county&apos;s name for the process.
        Informational only, not tax advice.
      </div>
    </div>
  );
}

// ── Full public record entry — reuses property-details ──────
function PropertyRecordEntry({ homeId }: { homeId: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => router.push(`/app/homes/${homeId}/property-details?return=place`)}
      className="w-full flex items-center gap-3 bg-app-surface border border-app-border rounded-2xl shadow-sm p-4 text-left hover:bg-app-hover transition"
    >
      <span className="w-10 h-10 rounded-[11px] bg-primary-100 flex items-center justify-center shrink-0">
        <FileText size={20} strokeWidth={2} className="text-primary-600" />
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-[15px] font-semibold text-app-text">See full property records</div>
        <div className="text-[12.5px] text-app-text-muted mt-0.5">Every public-record field for this address</div>
      </div>
      <ChevronRight size={18} strokeWidth={2.25} className="shrink-0 text-app-text-muted" />
    </button>
  );
}

// ── Mortgage → equity — private, device-local input ─────────
function MortgageEquity({ homeId, homeValue }: { homeId: string | null; homeValue: number }) {
  const [draft, setDraft, hydrated] = useLocalDraft(homeId ? `place:equity:${homeId}` : null, { balance: '', rate: '' });
  const [editing, setEditing] = useState(false);

  const balanceNum = parseMoney(draft.balance);
  const equity = Math.max(0, homeValue - balanceNum);
  const equityPct = Math.min(100, Math.max(0, (equity / homeValue) * 100));
  const hasResult = hydrated && !!draft.balance && !editing;

  if (!hydrated) {
    return <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm h-[78px]" aria-hidden="true" />;
  }

  // Prompt — nothing entered yet.
  if (!draft.balance && !editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="w-full flex items-center gap-3 bg-app-surface border border-app-border rounded-2xl shadow-sm p-4 text-left hover:bg-app-hover transition"
      >
        <span className="w-10 h-10 rounded-[11px] bg-primary-100 flex items-center justify-center shrink-0">
          <Calculator size={21} strokeWidth={2} className="text-primary-600" />
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-[15px] font-semibold text-app-text">Add your mortgage to see your equity</div>
          <div className="text-[12.5px] text-app-text-muted mt-0.5">Private to you — never shown to others</div>
        </div>
        <ChevronRight size={18} strokeWidth={2.25} className="shrink-0 text-app-text-muted" />
      </button>
    );
  }

  // Form — entering / editing.
  if (editing) {
    return (
      <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm p-[18px]">
        <div className="flex items-center gap-2.5 mb-4">
          <Calculator size={19} strokeWidth={2} className="text-primary-600" />
          <div className="text-base font-bold text-app-text -tracking-[0.01em]">Your mortgage</div>
        </div>
        <div className="flex flex-col gap-3.5">
          <MoneyField label="Current loan balance" prefix="$" value={draft.balance} onChange={(v) => setDraft({ ...draft, balance: groupDigits(v) })} placeholder="0" />
          <MoneyField label="Interest rate" suffix="%" value={draft.rate} onChange={(v) => setDraft({ ...draft, rate: v.replace(/[^0-9.]/g, '') })} placeholder="0.0" />
        </div>
        <div className="mt-4">
          <SkyButton onClick={() => setEditing(false)}>Calculate my equity</SkyButton>
        </div>
        <PrivacyNote>Saved on this device only and never shared with others or shown on your public place.</PrivacyNote>
      </div>
    );
  }

  // Result.
  return (
    <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm p-[18px]" aria-hidden={!hasResult}>
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-1.5 text-[13px] font-semibold text-app-text-secondary">
            <Lock size={13} strokeWidth={2} />
            Your estimated equity
          </div>
          <div className="text-[34px] leading-10 font-bold -tracking-[0.02em] text-app-home mt-1">{usd(equity)}</div>
        </div>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="inline-flex items-center gap-1.5 bg-app-surface-sunken rounded-full px-3 py-1.5 text-[13px] font-semibold text-app-text-strong hover:bg-app-hover transition"
        >
          <Pencil size={13} strokeWidth={2.25} />
          Edit
        </button>
      </div>
      <div className="text-[13px] text-app-text-muted mt-1 mb-3.5">{usd(equity)} of {usd(homeValue)} estimated value</div>
      <div className="flex h-3 rounded-full overflow-hidden bg-app-surface-sunken">
        <div className="bg-app-home-solid" style={{ width: `${equityPct}%` }} />
        <div className="flex-1 bg-app-border-strong" />
      </div>
      <div className="flex justify-between mt-2.5">
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded bg-app-home-solid" />
          <span className="text-[12.5px] font-medium text-app-text-strong">Equity</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded bg-app-border-strong" />
          <span className="text-[12.5px] font-medium text-app-text-secondary">Loan {usd(balanceNum)}{draft.rate ? ` · ${draft.rate}%` : ''}</span>
        </div>
      </div>
      <PrivacyNote>Private to you. Calculated from the value estimate minus the balance you entered — not an appraisal or an offer.</PrivacyNote>
    </div>
  );
}

// ── Systems Ledger ──────────────────────────────────────────
// The record that compounds. Every tile shows HOW its year is known, so
// an estimate is never dressed up as a fact — and "It was replaced"
// resolves without a transaction, because a household must be able to fix
// its own record without being routed through the marketplace first.
const SYSTEM_STATUS_TONE: Record<PlaceHomeSystem['status'], { bar: string; text: string }> = {
  ok: { bar: 'bg-app-success-solid', text: 'text-app-text-secondary' },
  aging: { bar: 'bg-app-warning-solid', text: 'text-app-warning' },
  past_expected: { bar: 'bg-app-error-solid', text: 'text-app-error' },
  unknown: { bar: 'bg-app-border-strong', text: 'text-app-text-muted' },
};

function SystemRow({ system, onReplaced, isLast }: {
  system: PlaceHomeSystem;
  onReplaced: (key: string) => void;
  isLast: boolean;
}) {
  const tone = SYSTEM_STATUS_TONE[system.status];
  const pct = system.life_remaining === null ? 0 : Math.round(system.life_remaining * 100);

  return (
    <div className={`px-4 py-3 ${isLast ? '' : 'border-b border-app-border-subtle'}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[14.5px] font-semibold text-app-text">{system.label}</span>
        <span className={`text-[12.5px] font-semibold ${tone.text}`}>
          {system.installed_year === null
            ? 'Year unknown'
            : `${system.installed_year} · ${system.age_years} yr${system.age_years === 1 ? '' : 's'}`}
        </span>
      </div>

      <div className="h-[5px] rounded-full bg-app-surface-sunken mt-2 overflow-hidden">
        <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${Math.max(pct, 2)}%` }} />
      </div>

      <div className="flex items-center justify-between gap-3 mt-2">
        <span className="text-[11.5px] text-app-text-muted">
          {/* Provenance is never hidden — a derived year says so. */}
          {system.source_label} · typical {system.typical_life_low}–{system.typical_life_high} yrs
        </span>
        <button
          type="button"
          onClick={() => onReplaced(system.key)}
          className={`text-[12px] font-semibold text-app-link hover:underline shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 rounded ${HIT_AREA.text}`}
        >
          It was replaced
        </button>
      </div>
    </div>
  );
}

function SystemsCard({ data, homeId }: { data: PlaceHomeSystemsData; homeId: string | null }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [year, setYear] = useState('');
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  // Saving lasts until the place is read again, so the row never goes back to the old year in between.
  const saveMutation = useMutation({
    mutationFn: async ({ key, installed }: { key: string; installed: number }) => {
      await api.place.putHomeSystem(homeId as string, key, installed);
      await queryClient.invalidateQueries({ queryKey: queryKeys.placeIntelligence(homeId as string), exact: true });
    },
    onSuccess: () => { setEditing(null); setYear(''); },
    onError: (err) => setError(apiErrorText(err, "That didn't save. Try again.")),
  });

  function save(key: string) {
    if (!homeId || saveMutation.isPending) return;
    const installed = Number(year);
    if (!Number.isInteger(installed) || installed < 1700 || installed > new Date().getFullYear() + 1) {
      setError('Enter a four-digit year.');
      return;
    }
    setError(null);
    saveMutation.mutate({ key, installed });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm overflow-hidden">
        <div className="px-4 pt-3.5 pb-1 text-[13.5px] text-app-text-strong">{data.summary.headline}</div>
        {data.systems.map((s, i) => (
          <div key={s.key}>
            <SystemRow
              system={s}
              isLast={i === data.systems.length - 1 && editing !== s.key}
              onReplaced={(k) => { saveMutation.reset(); setEditing(editing === k ? null : k); setYear(''); setError(null); }}
            />
            {editing === s.key ? (
              <div className="px-4 pb-3 flex items-center gap-2">
                <label className="sr-only" htmlFor={`year-${s.key}`}>Year {s.label.toLowerCase()} was replaced</label>
                <input
                  id={`year-${s.key}`}
                  inputMode="numeric"
                  placeholder="Year replaced"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  className="w-32 text-[16px] md:text-[13.5px] px-2.5 py-1.5 rounded-lg border border-app-border bg-app-surface text-app-text"
                />
                <button
                  type="button"
                  onClick={() => save(s.key)}
                  disabled={saveMutation.isPending}
                  className={`text-[13px] font-semibold px-3 py-1.5 rounded-lg bg-primary-600 text-white disabled:opacity-60 ${HIT_AREA.s36}`}
                >
                  {saveMutation.isPending ? 'Saving…' : 'Save'}
                </button>
                {error ? <span className="text-[12px] text-app-error">{error}</span> : null}
              </div>
            ) : null}
          </div>
        ))}
      </div>
      {saveMutation.isSuccess ? (
        <div role="status" className="text-[12.5px] text-app-success px-1">Saved.</div>
      ) : null}
    </div>
  );
}

export default function YourHomeDetail({ intelligence, homeId }: { intelligence: PlaceIntelligence; homeId: string | null }) {
  const router = useRouter();
  const home = findPlaceSection(intelligence, 'your_home');
  const systems = findPlaceSection(intelligence, 'home_systems');
  const systemsData = sectionReading(systems);
  const data = sectionReading(home);
  // A home with only estimates has no facts to show: the empty grid would read as a record, and the estimate's own last
  // line names where its figures came from.
  const estimateOnly = Boolean(data?.estimate) && !(data?.year_built || data?.sqft || data?.bedrooms != null || data?.bathrooms != null || data?.lot_sqft);
  const locked = home?.access === 'locked';
  // Set up but not verified (T1): the Home's records open once the address
  // is verified by mail.
  const setupStage = intelligence.tier === 'T1';
  // Someone whose claim is in review can't verify here (server `verify_available`): the reason alone.
  const canVerify = intelligence.verify_available !== false;
  // Older servers send no viewer and keep the value for everyone they serve.
  const viewer = intelligence.viewer;
  const valueAccess = !viewer || (viewer.role === 'owner' && viewer.ownership === 'confirmed')
    ? 'shown' : viewer.role === 'owner' ? 'pending' : 'none';
  // Whoever may change the home corrects its facts on the records' page.
  const { access } = useHomeAccess(homeId ?? undefined);
  const mayCorrect = Boolean(access?.permissions?.includes('home.edit'));
  const verifyByMail = () => homeId && router.push(`/app/homes/${homeId}/verify-postcard?return=place`);

  return (
    <>
      <DetailHeader title="Your home" address={detailAddress(intelligence.place)} />
      <div className="px-4 sm:px-5 pt-1 pb-16">
        {locked ? (
          <div className="mt-2 flex flex-col gap-2.5">
            <LockedCard
              icon={House}
              title={valueAccess === 'none' ? 'Home details' : 'Home details & value'}
              reason={home?.unavailable_reason ?? "Verify your address by mail to see your home's details."}
              cta={setupStage ? 'Verify address' : 'Claim home'}
              onCta={!canVerify ? undefined : setupStage ? verifyByMail : () => homeId && router.push(`/app/homes/${homeId}/dashboard`)}
            />
            {systems?.access === 'locked' && systems.unavailable_reason ? (
              <LockedCard icon={Wrench} title="Systems" reason={systems.unavailable_reason} cta="Verify address" />
            ) : null}
          </div>
        ) : (
          <>
            <DetailSectionLabel>Property</DetailSectionLabel>
            {data ? (
              <div className="flex flex-col gap-2.5">
                {estimateOnly ? null : <FactsCard data={data} />}
                {homeId && mayCorrect ? (
                  <Link
                    href={`/app/homes/${homeId}/property-details?return=place`}
                    className={`self-start px-1 text-[13px] font-semibold text-primary-600 hover:underline ${HIT_AREA.s36}`}
                  >
                    Something wrong or missing? Correct it
                  </Link>
                ) : null}
                {data.estimate ? <EstimateCard estimate={data.estimate} /> : null}
              </div>
            ) : (
              <SectionGap section={home} icon={House} title="Property facts" reasonLeads />
            )}
            {home?.provenance ? <SourceNote name={home.provenance.label} /> : null}

            {valueAccess === 'shown' ? (
              <>
                <DetailSectionLabel>Value</DetailSectionLabel>
                {data ? (
                  <div className="flex flex-col gap-2.5">
                    <ValueCard data={data} />
                    <AssessmentCard data={data} />
                  </div>
                ) : (
                  <SectionGap section={home} icon={Landmark} title="Estimated value" reasonLeads />
                )}
              </>
            ) : valueAccess === 'pending' ? (
              <>
                <DetailSectionLabel>Value</DetailSectionLabel>
                <LockedCard icon={Landmark} title="Estimated value" reason="Available once your ownership is confirmed." cta="Confirm ownership" />
              </>
            ) : null}
            {valueAccess === 'shown' && data?.value_card ? (
              data.value_card.source ? <SourceNote name={data.value_card.source} /> : null
            ) : home?.provenance ? (
              valueAccess === 'shown' && data?.value_source ? <SourceNote name={data.value_source} /> : null
            ) : data && home?.source && !estimateOnly ? <SourceNote name={home.source} asOf={fmtMonthYear(home.as_of) ? `as of ${fmtMonthYear(home.as_of)}` : undefined} /> : null}

            {homeId && home?.status !== 'unavailable' ? (
              <>
                <DetailSectionLabel>Public records</DetailSectionLabel>
                <PropertyRecordEntry homeId={homeId} />
              </>
            ) : null}

            {valueAccess === 'shown' && data?.estimated_value ? (
              <>
                <DetailSectionLabel>Equity</DetailSectionLabel>
                <MortgageEquity homeId={homeId} homeValue={data.estimated_value} />
              </>
            ) : null}
          </>
        )}

        {systemsData ? (
          <>
            <DetailSectionLabel>Systems</DetailSectionLabel>
            <SystemsCard data={systemsData} homeId={homeId} />
            {systems?.source ? <SourceNote name={systems.source} asOf="typical service life" /> : null}
          </>
        ) : systems?.access === 'locked' ? null : (
          <>
            <DetailSectionLabel>Systems</DetailSectionLabel>
            <SectionGap section={systems} icon={Wrench} title="Systems" />
          </>
        )}

        {valueAccess === 'shown' ? (
          <InfoNote>
            {/* A value that names its source is the county's own, with no model of ours in it. */}
            Values are informational, drawn from public records{data?.value_card || data?.value_source ? '' : ' and a pricing model'}. They aren&apos;t an appraisal, a guarantee, or an offer to buy or lend.
          </InfoNote>
        ) : null}
      </div>
    </>
  );
}
