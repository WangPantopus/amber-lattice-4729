'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Download, Scale, ShieldCheck, X } from 'lucide-react';
import * as api from '@pantopus/api';
import type { PlacePreview } from '@pantopus/api';
import AddressAutocomplete, { type SelectedAddress } from './AddressAutocomplete';
import { lookupLimitMessage } from './lookupLimit';

function fmtDollars(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

function fmtSignedPct(n: number | null | undefined): string | null {
  if (n == null || !Number.isFinite(n)) return null;
  const r = Math.round(n);
  return `${r > 0 ? '+' : ''}${r}%`;
}

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number, maxLines = 3): number {
  const words = text.split(/\s+/);
  let line = '';
  let lines = 0;
  let curY = y;
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines += 1;
      if (lines >= maxLines) {
        ctx.fillText(`${line.slice(0, Math.max(0, line.length - 1))}…`, x, curY);
        return curY + lineHeight;
      }
      ctx.fillText(line, x, curY);
      line = w;
      curY += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) {
    ctx.fillText(line, x, curY);
    curY += lineHeight;
  }
  return curY;
}

/**
 * Generates a privacy-safe 9:16 vertical PNG (1080×1920) showing ONLY city/state/ZIP-level facts
 * — never a street number or street name — ready for Instagram Stories, TikTok, or group chats.
 */
async function exportAreaReportCard(preview: PlacePreview): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  // Deep Pantopus night gradient background
  const bg = ctx.createLinearGradient(0, 0, 1080, 1920);
  bg.addColorStop(0, '#070b1c');
  bg.addColorStop(0.55, '#0f1733');
  bg.addColorStop(1, '#1a2342');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1080, 1920);

  // Subtle gold radial accent top-right
  const glow = ctx.createRadialGradient(880, 260, 40, 880, 260, 520);
  glow.addColorStop(0, 'rgba(255, 200, 103, 0.22)');
  glow.addColorStop(1, 'rgba(255, 200, 103, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1080, 1920);

  const area = [preview.place?.city, preview.place?.state].filter(Boolean).join(', ') || 'U.S. Area Report';
  const zip = preview.place?.zipcode ? ` · ${preview.place.zipcode}` : '';

  // Header eyebrow
  ctx.fillStyle = '#ffc867';
  ctx.font = '600 28px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText('PANTOPUS · AREA HOME REPORT', 80, 150);

  // City / State title (NEVER street address)
  ctx.fillStyle = '#f4f1e8';
  ctx.font = '700 72px Georgia, serif';
  wrapCanvasText(ctx, `${area}${zip}`, 80, 250, 920, 86, 2);

  ctx.fillStyle = 'rgba(201, 206, 226, 0.78)';
  ctx.font = '400 30px system-ui, -apple-system, sans-serif';
  ctx.fillText('Area-level public records · Street address hidden for privacy', 80, 390);

  let y = 460;

  // Stand-out fact box
  if (preview.aha?.headline) {
    ctx.fillStyle = 'rgba(255, 200, 103, 0.12)';
    ctx.strokeStyle = 'rgba(255, 200, 103, 0.42)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(80, y, 920, 280, 32);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffc867';
    ctx.font = '700 26px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('WHAT STANDS OUT HERE', 124, y + 66);

    ctx.fillStyle = '#f4f1e8';
    ctx.font = '700 46px system-ui, -apple-system, sans-serif';
    const nextY = wrapCanvasText(ctx, preview.aha.headline, 124, y + 132, 830, 56, 2);

    if (preview.aha.detail) {
      ctx.fillStyle = '#c9cee2';
      ctx.font = '400 30px system-ui, -apple-system, sans-serif';
      wrapCanvasText(ctx, preview.aha.detail, 124, nextY + 12, 830, 40, 2);
    }
    y += 324;
  }

  // Money grid (Area value + Property tax)
  const valAmt = preview.money?.value?.amount;
  const taxAmt = preview.money?.tax?.amount;
  const trendPct = fmtSignedPct(preview.money?.trend?.since_change_pct);
  const trendYear = preview.money?.trend?.since_year;

  if (valAmt != null || taxAmt != null) {
    const cards: { title: string; big: string; sub: string }[] = [];
    if (valAmt != null) {
      cards.push({
        title: 'TYPICAL AREA VALUE',
        big: fmtDollars(valAmt),
        sub: trendPct && trendYear ? `${trendPct} since ${trendYear} (FHFA)` : 'Census ACS tract estimate',
      });
    }
    if (taxAmt != null) {
      cards.push({
        title: 'TYPICAL PROPERTY TAX',
        big: `${fmtDollars(taxAmt)}/yr`,
        sub: 'Census ACS tract median',
      });
    }
    const cardW = cards.length === 2 ? 444 : 920;
    cards.forEach((c, idx) => {
      const cx = 80 + idx * (cardW + 32);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(cx, y, cardW, 240, 28);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#9aa4c4';
      ctx.font = '600 22px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(c.title, cx + 36, y + 60);

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 58px system-ui, -apple-system, sans-serif';
      ctx.fillText(c.big, cx + 36, y + 140);

      ctx.fillStyle = idx === 0 && trendPct ? '#6ee7b7' : '#c9cee2';
      ctx.font = '500 26px system-ui, -apple-system, sans-serif';
      wrapCanvasText(ctx, c.sub, cx + 36, y + 195, cardW - 72, 34, 1);
    });
    y += 284;
  }

  // Top glance rows (up to 4)
  const glance = (preview.glance || []).slice(0, 4);
  if (glance.length) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 2;
    const boxH = 84 + glance.length * 82;
    ctx.beginPath();
    ctx.roundRect(80, y, 920, boxH, 28);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#9aa4c4';
    ctx.font = '600 24px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('PUBLIC RECORD CHECKS', 120, y + 56);

    glance.forEach((row, i) => {
      const ry = y + 124 + i * 82;
      ctx.fillStyle = row.tone === 'alert' ? '#fbbf24' : row.tone === 'watch' ? '#60a5fa' : '#34d399';
      ctx.beginPath();
      ctx.arc(132, ry - 10, 10, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#c9cee2';
      ctx.font = '500 30px system-ui, -apple-system, sans-serif';
      ctx.fillText(row.label, 162, ry);

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 30px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(row.value.slice(0, 32), 960, ry);
      ctx.textAlign = 'left';
    });
  }

  // Footer
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fillRect(80, 1730, 920, 2);
  ctx.fillStyle = '#ffc867';
  ctx.font = '700 34px system-ui, -apple-system, sans-serif';
  ctx.fillText('Check any U.S. address free — no account needed', 80, 1800);
  ctx.fillStyle = '#f4f1e8';
  ctx.font = '600 30px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText('pantopus.com/start', 80, 1854);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return false;
  const filename = `pantopus-area-report-${(preview.place?.city || 'us').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
  const file = new File([blob], filename, { type: 'image/png' });

  const isTouchMobile = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: coarse)').matches;

  if (isTouchMobile) {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `${area} — Pantopus Home Report`, url: 'https://pantopus.com/start' });
        return true;
      }
    } catch (error) {
      // Closed by the person: nothing was shared, so nothing is saved or said to be.
      if ((error as { name?: string } | null)?.name === 'AbortError') return false;
      // Fallback to direct download below
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/** Compact action row right below PlaceHeader: 9:16 Area Card export + Compare 2nd address toggle. */
export function StartGrowthBar({
  preview,
  comparing,
  onToggleCompare,
}: {
  preview: PlacePreview;
  comparing: boolean;
  onToggleCompare: () => void;
}) {
  const [exportState, setExportState] = useState<'idle' | 'busy' | 'done'>('idle');

  const handleExport = async () => {
    if (exportState === 'busy') return;
    setExportState('busy');
    const ok = await exportAreaReportCard(preview);
    setExportState(ok ? 'done' : 'idle');
    if (ok) window.setTimeout(() => setExportState('idle'), 2400);
  };

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2" data-testid="start-growth-bar">
      <button
        type="button"
        onClick={() => void handleExport()}
        className="inline-flex items-center gap-1.5 rounded-full border border-app-border bg-app-surface px-3 py-1.5 text-[12.5px] font-semibold text-app-text hover:bg-app-hover"
      >
        <Download size={13} strokeWidth={2.2} />
        {exportState === 'busy' ? 'Rendering 9:16 card…' : exportState === 'done' ? 'Area card saved (street hidden)' : 'Share 9:16 area card'}
      </button>
      <button
        type="button"
        onClick={onToggleCompare}
        aria-expanded={comparing}
        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-semibold transition ${
          comparing
            ? 'border-primary-600 bg-primary-600 text-white'
            : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'
        }`}
      >
        <Scale size={13} strokeWidth={2.2} />
        {comparing ? 'Comparing 2 addresses' : '+ Compare another address'}
      </button>
    </div>
  );
}

function glanceValue(preview: PlacePreview, id: string): string {
  const row = (preview.glance || []).find((g) => g.section_id === id);
  return row ? row.value : '—';
}

/** Side-by-side comparison of Address A vs Address B reusing existing getPublicPlacePreview. */
export function CompareAddressesPanel({
  primaryAddress,
  primaryPreview,
  initialCompare,
  onClose,
}: {
  primaryAddress: string;
  primaryPreview: PlacePreview;
  initialCompare?: string | null;
  onClose: () => void;
}) {
  const [selectedB, setSelectedB] = useState<SelectedAddress | null>(null);
  const [fallbackB, setFallbackB] = useState<string | null>(initialCompare || null);
  const [submittedB, setSubmittedB] = useState<string | null>(initialCompare || null);
  const [typedB, setTypedB] = useState<string>(initialCompare || '');

  const queryB = useQuery({
    queryKey: ['place', 'public-preview', submittedB],
    queryFn: () => api.place.getPublicPlacePreview(submittedB as string),
    enabled: Boolean(submittedB),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  const submitB = () => {
    const addr = selectedB?.label ?? fallbackB ?? typedB;
    if (addr && addr.trim()) setSubmittedB(addr.trim());
  };

  const previewB = queryB.data && (queryB.data.status === 'ready' || queryB.data.status === 'partial') ? queryB.data : null;

  const labelA = primaryPreview.place?.city
    ? `${primaryPreview.place.address || primaryAddress} (${primaryPreview.place.city})`
    : primaryAddress;
  const labelB = previewB?.place?.city
    ? `${previewB.place.address || submittedB} (${previewB.place.city})`
    : (submittedB || 'Second address');

  const compareRows = previewB
    ? [
        {
          label: 'Area home value',
          a: fmtDollars(primaryPreview.money?.value?.amount),
          b: fmtDollars(previewB.money?.value?.amount),
        },
        {
          label: '15-yr price change',
          a: fmtSignedPct(primaryPreview.money?.trend?.since_change_pct) || '—',
          b: fmtSignedPct(previewB.money?.trend?.since_change_pct) || '—',
        },
        {
          label: 'Typical property tax',
          a: primaryPreview.money?.tax?.amount != null ? `${fmtDollars(primaryPreview.money.tax.amount)}/yr` : '—',
          b: previewB.money?.tax?.amount != null ? `${fmtDollars(previewB.money.tax.amount)}/yr` : '—',
        },
        {
          label: 'Stand-out fact',
          a: primaryPreview.aha?.headline || '—',
          b: previewB.aha?.headline || '—',
        },
        ...(['flood_zone', 'wildfire_risk', 'radon_risk', 'seismic_risk', 'water_quality', 'air_quality'] as const)
          .map((id) => {
            const label = (primaryPreview.glance || []).find((g) => g.section_id === id)?.label
              || (previewB.glance || []).find((g) => g.section_id === id)?.label;
            const a = glanceValue(primaryPreview, id);
            const b = glanceValue(previewB, id);
            return label && (a !== '—' || b !== '—') ? { label, a, b } : null;
          })
          .filter((x): x is { label: string; a: string; b: string } => Boolean(x)),
      ]
    : [];

  return (
    <section
      aria-label="Compare two addresses"
      data-testid="start-compare-panel"
      className="mt-4 rounded-2xl border border-app-border bg-app-surface p-4 shadow-sm space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.07em] text-app-text-secondary">Compare 2 addresses</p>
          <p className="text-[13px] text-app-text-secondary mt-0.5">Pick a second U.S. address to compare risks, area values and taxes side-by-side.</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close address comparison"
          className="rounded-lg p-1.5 text-app-text-muted hover:bg-app-hover hover:text-app-text"
        >
          <X size={16} />
        </button>
      </div>

      <div
        className="flex flex-wrap gap-2"
        onInput={(e) => {
          const target = e.target as HTMLInputElement | null;
          if (target && target.tagName === 'INPUT') setTypedB(target.value);
        }}
      >
        <div className="min-w-[200px] flex-1">
          <AddressAutocomplete
            ariaLabel="Second address to compare"
            placeholder="Enter a second U.S. address…"
            submitLabel="Compare"
            onSelect={(p) => { setSelectedB(p); setTypedB(p.label); setSubmittedB(p.label); }}
            onFallbackChange={setFallbackB}
            onClear={() => { setSelectedB(null); setSubmittedB(null); }}
            onSubmit={submitB}
          />
        </div>
        <button
          type="button"
          onClick={submitB}
          className="h-11 rounded-xl bg-primary-600 px-4 text-[13.5px] font-semibold text-white hover:bg-primary-700"
        >
          {queryB.isFetching ? 'Comparing…' : 'Compare'}
        </button>
      </div>

      {queryB.isError && (
        <p role="alert" className="text-[13px] text-red-600">{lookupLimitMessage(queryB.error) ?? 'Couldn’t load the second address right now. Try another address.'}</p>
      )}
      {queryB.data && (queryB.data.status === 'could_not_place' || queryB.data.status === 'unsupported_region') && (
        <p role="status" className="text-[13px] text-app-text-secondary">We couldn’t place that second address. Include city and state.</p>
      )}

      {previewB && compareRows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-app-border">
          <table className="w-full border-collapse text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-app-border bg-app-surface-sunken">
                <th className="p-2.5 font-semibold text-app-text-secondary">Check</th>
                <th className="p-2.5 font-semibold text-app-text">{labelA}</th>
                <th className="p-2.5 font-semibold text-app-text">{labelB}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border-subtle">
              {compareRows.map((row) => (
                <tr key={row.label}>
                  <td className="p-2.5 font-medium text-app-text-secondary">{row.label}</td>
                  <td className="p-2.5 text-app-text">{row.a}</td>
                  <td className="p-2.5 text-app-text">{row.b}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

interface TradeSuggestion {
  label: string;
  query: string;
  reason: string;
}

function suggestTradeForPreview(preview: PlacePreview): TradeSuggestion {
  const ahaId = preview.aha?.section_id || '';
  const alertIds = new Set([
    ahaId,
    ...(preview.glance || []).filter((g) => g.tone === 'alert' || g.tone === 'watch').map((g) => g.section_id),
  ]);
  if (alertIds.has('radon_risk')) {
    return { label: 'radon & home inspection', query: 'inspection', reason: 'Elevated radon potential in this county' };
  }
  if (alertIds.has('flood_zone') || alertIds.has('wildfire_risk')) {
    return { label: 'roofing & exterior', query: 'roofing', reason: 'Weather, flood or wildfire exposure here' };
  }
  if (alertIds.has('water_quality')) {
    return { label: 'plumbing & water', query: 'plumbing', reason: 'Local water & plumbing check' };
  }
  return { label: 'home service', query: 'contractor', reason: 'Checked against official state licensing registries' };
}

/** Cross-engine bridge: connects Address Lookup findings directly to state-licensed local pros on /businesses. */
export function LicensedProsBridge({ preview }: { preview: PlacePreview }) {
  const city = preview.place?.city;
  const state = preview.place?.state;
  if (!city || !state) return null;

  const suggestion = suggestTradeForPreview(preview);
  const href = `/businesses?q=${encodeURIComponent(suggestion.query)}&city=${encodeURIComponent(city)}&state=${encodeURIComponent(state)}`;

  return (
    <section
      aria-label="Verified local pros"
      data-testid="start-licensed-pros-bridge"
      className="mb-6 rounded-2xl border border-app-border bg-app-surface p-4 shadow-sm"
    >
      <div className="flex items-start gap-3">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
          <ShieldCheck size={20} strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-[0.07em] text-emerald-700 dark:text-emerald-300">
            Verified local pros · Zero paid ads
          </p>
          <p className="mt-0.5 text-[15px] font-semibold text-app-text">
            See state-licensed {suggestion.label} pros serving {city}, {state}
          </p>
          <p className="mt-1 text-[13px] text-app-text-secondary">
            {suggestion.reason}. Checked against official public registries — nobody pays to rank higher.
          </p>
          <Link
            href={href}
            className="mt-2.5 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-primary-600 hover:text-primary-700"
          >
            Check licensed pros in {city}
            <ArrowRight size={14} strokeWidth={2.25} />
          </Link>
        </div>
      </div>
    </section>
  );
}
