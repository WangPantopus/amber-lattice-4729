'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Camera, FileSpreadsheet, Globe, ListChecks, PlugZap } from 'lucide-react';
import { catalogImport } from '@pantopus/api';
import type { CommerceSettings } from '@pantopus/api/endpoints/storefrontOrders';
import type { ImportJob, ImportTemplate, PublishResult } from '@pantopus/api/endpoints/catalogImport';
import Drawer from '@/components/storefront/Drawer';
import { plural } from '@/components/business/insights/insightsFormat';
import ImportReview, { ImportResult } from './ImportReview';
import { checkFiles, importProblem, LANE_LABEL, PHOTO_TYPES, problemOf, smaller, type ImportProblem, type Lane } from './importWords';
import PosPanel from './PosPanel';

// The server finishes or gives up within a minute; a little longer, and it is asked again by hand.
const POLL_MS = 1500;
const GIVE_UP_MS = 75_000;

// An import left half way (a reload, another page) is picked up where it was, in this tab.
const keptKey = (businessId: string) => `pantopus.catalog-import.${businessId}`;
const keepJob = (businessId: string, jobId: string | null) => {
  try {
    if (jobId) window.sessionStorage.setItem(keptKey(businessId), jobId);
    else window.sessionStorage.removeItem(keptKey(businessId));
  } catch { /* It is only a shortcut back. */ }
};
export const keptImport = (businessId: string): string | null => {
  try { return window.sessionStorage.getItem(keptKey(businessId)); } catch { return null; }
};

export const LANES: { key: Lane; title: string; detail: string; icon: typeof Globe }[] = [
  { key: 'url', title: 'From your website', detail: 'Shopify, WooCommerce, a menu page or a linked PDF.', icon: Globe },
  { key: 'photos', title: 'Snap your menu or price list', detail: '1 to 6 photos of a menu or price board, or a PDF.', icon: Camera },
  { key: 'pos', title: 'Connect your register', detail: 'Square, Shopify or Stripe Products, with stock kept in step.', icon: PlugZap },
  { key: 'csv', title: 'Upload a CSV or pick a starter list', detail: 'An export from Square, Shopify or Toast, or a list for your trade.', icon: FileSpreadsheet },
];

/** Bringing a catalog in: choose where it is, see what was read, publish. */
export default function ImportCatalog({ businessId, website, startLane, readNow = false, resumeJobId, settings, pageHref, payoutsHref, registers, canManage, posReturn, onClose, onPublished }: {
  businessId: string;
  /** The business's own site, offered as the first address. */
  website?: string | null;
  startLane: Lane | null;
  /** With the website lane: read `website` at once. */
  readNow?: boolean;
  /** An import already read, to go on with. */
  resumeJobId?: string | null;
  settings: CommerceSettings | null;
  pageHref: string | null;
  payoutsHref: string | null;
  /** This server connects registers. */
  registers: boolean;
  /** catalog.manage: connecting and disconnecting a register. */
  canManage: boolean;
  posReturn?: React.ComponentProps<typeof PosPanel>['returned'];
  onClose: () => void;
  onPublished: () => void;
}) {
  const [lane, setLane] = useState<Lane | null>(startLane);
  const [job, setJob] = useState<ImportJob | null>(null);
  const [reading, setReading] = useState(Boolean(resumeJobId));
  const [problem, setProblem] = useState<ImportProblem | null>(null);
  const [result, setResult] = useState<PublishResult | null>(null);
  const [url, setUrl] = useState(website ?? '');
  // Leaving one import for another: an answer to the first is no longer wanted.
  const turn = useRef(0);
  // Closed: nothing more is asked for (what was started stays, to go on with).
  const open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);

  const follow = useCallback(async (first: ImportJob, mine: number) => {
    let now = first;
    const until = Date.now() + GIVE_UP_MS;
    keepJob(businessId, first.id);
    while (now.status === 'running') {
      if (turn.current !== mine || !open.current) return;
      setJob(now);
      if (Date.now() > until) {
        setReading(false);
        setProblem({ code: 'SLOW', text: 'This is taking longer than usual. Check again in a moment, or try another way.', lanes: ['photos', 'csv', 'template'] });
        return;
      }
      await new Promise((done) => setTimeout(done, POLL_MS));
      // One answer that didn't come is asked for again; the time limit above ends it.
      now = await catalogImport.getJob(businessId, now.id).then((answer) => answer.job, () => now);
    }
    if (turn.current !== mine || !open.current) return;
    setReading(false);
    if (now.status === 'ready_for_review') { setJob(now); return; }
    keepJob(businessId, null);
    setJob(null);
    if (now.status === 'failed') setProblem(problemOf(now.error_code, now.error_message || 'That didn’t work. Please try another way.', now.suggested_lanes));
    else if (now.status === 'expired') setProblem({ code: 'IMPORT_EXPIRED', text: 'That import is too old to finish. Start a new one.', lanes: [] });
  }, [businessId]);

  const start = useCallback(async (work: () => Promise<{ job: ImportJob }>) => {
    const mine = ++turn.current;
    setProblem(null);
    setJob(null);
    setReading(true);
    try {
      const answer = await work();
      if (turn.current === mine) await follow(answer.job, mine);
    } catch (error) {
      if (turn.current !== mine) return;
      setReading(false);
      setProblem(importProblem(error));
    }
  }, [follow]);

  // Opened to go on with something: an import already read, or the website somebody just asked to have read.
  const begun = useRef(false);
  useEffect(() => {
    if (begun.current) return;
    begun.current = true;
    if (resumeJobId) void start(() => catalogImport.getJob(businessId, resumeJobId));
    else if (readNow && startLane === 'url' && website) void start(() => catalogImport.fromWebsite(businessId, website));
  }, [resumeJobId, readNow, startLane, website, businessId, start]);

  const pick = (next: Lane | null) => { turn.current += 1; setLane(next); setProblem(null); setReading(false); setJob(null); };
  const startOver = () => { keepJob(businessId, null); pick(null); };

  if (result) {
    return (
      <Drawer title="Published" onClose={onClose}>
        <ImportResult result={result} businessId={businessId} pageHref={pageHref} payoutsHref={payoutsHref} onClose={onClose} />
      </Drawer>
    );
  }
  if (job?.status === 'ready_for_review') {
    return (
      <ImportReview key={job.id} businessId={businessId} job={job} payoutReady={settings?.payout_ready === true} orderingOn={settings?.ordering_enabled === true} onClose={onClose} onStartOver={startOver}
        onPublished={(published) => { keepJob(businessId, null); setResult(published); onPublished(); }} />
    );
  }

  const primary = 'h-11 rounded-xl bg-violet-600 px-5 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50';
  return (
    <Drawer title={lane === 'csv' ? 'A CSV or a starter list' : lane ? LANE_LABEL[lane] : 'Import your catalog'} wide={lane === 'pos'} onClose={onClose} onBack={lane && !reading ? () => pick(null) : undefined}>
      {reading ? (
        <div className="py-16 text-center" role="status" aria-live="polite" data-testid="import-reading">
          <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-2 border-violet-600 border-t-transparent" />
          <p className="font-semibold text-app-text">{job?.progress_message || 'Reading…'}</p>
          <p className="mt-1 text-sm text-app-text-secondary">This usually takes less than a minute.</p>
          <button type="button" onClick={startOver} className="mt-4 text-sm font-semibold text-app-text-secondary underline">Stop</button>
        </div>
      ) : (
        <div className="space-y-5">
          {problem && (
            <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-app-text" data-testid={`import-problem-${problem.code || 'other'}`}>
              <p>{problem.text}</p>
              {(problem.lanes.length > 0 || problem.code === 'SLOW') && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {problem.code === 'SLOW' && job && <button type="button" onClick={() => void start(() => catalogImport.getJob(businessId, job.id))} className="h-9 rounded-lg bg-violet-600 px-3 text-sm font-semibold text-white hover:bg-violet-700">Check again</button>}
                  {problem.lanes.filter((offer) => offer !== lane && (offer !== 'pos' || registers)).map((offer) => (
                    <button key={offer} type="button" onClick={() => pick(offer)} className="h-9 rounded-lg border border-app-border bg-app-surface px-3 text-sm font-semibold text-app-text hover:bg-app-hover">{LANE_LABEL[offer]}</button>
                  ))}
                </div>
              )}
            </div>
          )}
          {!lane && <LanePicker registers={registers} onPick={pick} />}
          {lane === 'url' && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (url.trim()) void start(() => catalogImport.fromWebsite(businessId, url.trim())); }}>
              <div>
                <label htmlFor="import-url" className="mb-1 block text-sm font-semibold text-app-text">Your website</label>
                <input id="import-url" type="text" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} maxLength={2048} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="sunrisebakery.com"
                  className="h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm" />
                <p className="mt-1 text-xs text-app-text-secondary">Your home page, or the page with your menu, prices or services.</p>
              </div>
              <button type="submit" disabled={!url.trim()} className={primary} data-testid="import-scan">Read my website</button>
            </form>
          )}
          {lane === 'photos' && <PhotosLane onSend={(files) => void start(async () => catalogImport.fromPhotos(businessId, await Promise.all(files.map((file) => (file.type === 'application/pdf' || /\.pdf$/i.test(file.name) ? file : smaller(file))))))} />}
          {(lane === 'csv' || lane === 'template') && <ListsLane businessId={businessId} only={lane === 'template'} onCsv={(file) => void start(() => catalogImport.fromCsv(businessId, file))} onTemplate={(key) => void start(() => catalogImport.fromTemplate(businessId, key))} />}
          {lane === 'pos' && registers && <PosPanel businessId={businessId} canManage={canManage} payoutsHref={payoutsHref} returned={posReturn} onSynced={onPublished} />}
        </div>
      )}
    </Drawer>
  );
}

export function LanePicker({ registers, onPick }: { registers: boolean; onPick: (lane: Lane) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-testid="import-lanes">
      {LANES.filter((lane) => lane.key !== 'pos' || registers).map(({ key, title, detail, icon: Icon }) => (
        <button key={key} type="button" onClick={() => onPick(key)} data-testid={`import-lane-${key}`}
          className="flex items-start gap-3 rounded-2xl border border-app-border bg-app-surface p-4 text-left transition hover:border-violet-600 hover:bg-violet-50">
          <Icon className="mt-0.5 h-5 w-5 shrink-0 text-app-business" aria-hidden />
          <span><span className="block text-sm font-semibold text-app-text">{title}</span><span className="mt-0.5 block text-xs text-app-text-secondary">{detail}</span></span>
        </button>
      ))}
    </div>
  );
}

function PhotosLane({ onSend }: { onSend: (files: File[]) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [problem, setProblem] = useState('');
  const add = (picked: File[]) => {
    if (!picked.length) return;
    const pdf = picked.find((file) => /\.pdf$/i.test(file.name) || file.type === 'application/pdf');
    const next = pdf && picked.length === 1 ? [pdf] : [...files.filter((file) => !/\.pdf$/i.test(file.name)), ...picked];
    const wrong = checkFiles(next);
    if (wrong) { setProblem(wrong); return; }
    setProblem('');
    setFiles(next);
  };
  return (
    <div className="space-y-3">
      <label className="flex cursor-pointer flex-col items-center rounded-2xl border-2 border-dashed border-app-border-strong bg-app-surface-sunken p-6 text-center hover:border-violet-600"
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); add(Array.from(e.dataTransfer.files)); }}>
        <Camera className="h-7 w-7 text-app-business" aria-hidden />
        <span className="mt-2 text-sm font-semibold text-app-text">Take or choose up to 6 photos, or one PDF</span>
        <span className="mt-1 text-xs text-app-text-secondary">They are read and thrown away. We never keep them.</span>
        <input type="file" accept={`${PHOTO_TYPES},application/pdf`} multiple className="sr-only" data-testid="import-files" onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
      </label>
      {files.length > 0 && (
        <ul className="divide-y divide-app-border-subtle rounded-xl border border-app-border">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 truncate text-app-text">{file.name}</span>
              <button type="button" onClick={() => setFiles(files.filter((_, i) => i !== index))} className="shrink-0 font-semibold text-app-text-secondary hover:underline">Remove</button>
            </li>
          ))}
        </ul>
      )}
      {problem && <p role="alert" className="text-sm text-red-600">{problem}</p>}
      <button type="button" disabled={files.length === 0} onClick={() => onSend(files)} data-testid="import-send-files" className="h-11 rounded-xl bg-violet-600 px-5 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">
        {files.length > 1 ? `Read ${files.length} photos` : 'Read it'}
      </button>
    </div>
  );
}

function ListsLane({ businessId, only, onCsv, onTemplate }: { businessId: string; only: boolean; onCsv: (file: File) => void; onTemplate: (key: string) => void }) {
  const [problem, setProblem] = useState('');
  const templates = useQuery({ queryKey: ['catalog-import', businessId, 'templates'], queryFn: () => catalogImport.listTemplates(businessId), staleTime: 10 * 60_000, retry: 1 });
  const recommended = templates.data?.recommended ?? [];
  const rest = (templates.data?.all ?? []).filter((row) => !recommended.some((first) => first.key === row.key));
  const card = (row: ImportTemplate) => (
    <button key={row.key} type="button" onClick={() => onTemplate(row.key)} data-testid={`template-${row.key}`} className="rounded-xl border border-app-border bg-app-surface p-3 text-left hover:border-violet-600 hover:bg-violet-50">
      <span className="flex items-baseline justify-between gap-2"><span className="text-sm font-semibold text-app-text">{row.label}</span><span className="shrink-0 text-xs text-app-text-secondary">{plural(row.item_count, 'item', 'items')}</span></span>
      <span className="mt-0.5 line-clamp-2 block text-xs text-app-text-secondary">{row.sample_items.join(', ')}</span>
    </button>
  );
  return (
    <div className="space-y-6">
      {!only && (
        <section>
          <h3 className="text-sm font-semibold text-app-text">Upload a spreadsheet</h3>
          <p className="mb-2 text-xs text-app-text-secondary">The CSV your register or shop exports, or your own with names and prices. Up to 500 rows.</p>
          <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-app-border-strong px-4 text-sm font-semibold text-app-text focus-within:ring-2 focus-within:ring-violet-500 hover:bg-app-hover">
            <FileSpreadsheet className="h-4 w-4" aria-hidden /> Choose a CSV file
            <input type="file" accept=".csv,text/csv" className="sr-only" data-testid="import-csv" onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              if (!/\.csv$/i.test(file.name) && file.type !== 'text/csv') { setProblem('Choose a .csv file. In a spreadsheet, use Save as or Export, then CSV.'); return; }
              if (file.size > 5 * 1024 * 1024) { setProblem('That file is over 5 MB. Split it, and import one part at a time.'); return; }
              setProblem('');
              onCsv(file);
            }} />
          </label>
          {problem && <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
        </section>
      )}
      <section>
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-app-text"><ListChecks className="h-4 w-4" aria-hidden /> Start from a list for your trade</h3>
        <p className="mb-2 text-xs text-app-text-secondary">Everyday items with starting prices. Change them to yours before you publish.</p>
        {templates.isPending ? <div className="h-24 animate-pulse rounded-xl bg-app-surface-sunken" aria-label="Loading lists" />
          : templates.isError ? <p role="alert" className="text-sm text-app-text-secondary">The lists didn’t load. <button type="button" onClick={() => void templates.refetch()} className="font-semibold underline">Try again</button></p>
            : (
              <>
                {recommended.length > 0 && <div className="mb-3 grid gap-2">{recommended.map(card)}</div>}
                <div className="grid gap-2 sm:grid-cols-2">{rest.map(card)}</div>
              </>
            )}
      </section>
    </div>
  );
}
