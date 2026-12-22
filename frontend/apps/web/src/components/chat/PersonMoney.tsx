'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { HandCoins, Send, X } from 'lucide-react';
import * as api from '@pantopus/api';
import type { money } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import PayWithStripe from '@/components/money/PayWithStripe';
import { apiError, formatCents, parseDollars, requestId } from '@/components/money/money';
import { refreshMoney } from '@/components/money/useToPay';

type Mode = 'request' | 'pay';

const peopleKey = (userId: string) => ['money', 'people', userId] as const;

/** Where "Set up payouts" goes: the server's path for the personal sign-up, opened on its Payouts tab. */
function setupHref(path: string | undefined): string {
  const base = path && path.startsWith('/app/') ? path : '/app/settings/payments';
  return `${base}${base.includes('?') ? '&' : '?'}tab=payouts`;
}

/**
 * Pay a person (money loop, step 3): "Request money" (I ask you) and "Pay" (I pay you) in a one-to-one conversation
 * between two people, always for a named thing and paid by card. The server says what this pair may do
 * (GET /api/money/people/:id); a pair it doesn't allow shows neither. The card for each lands in the conversation.
 */
export default function PersonMoney({ otherUserId, otherName, onDone, openWith = null }: {
  otherUserId: string;
  otherName: string;
  /** After a request is sent or a payment made: the conversation reads its messages again. */
  onDone?: () => void;
  /** "Pay" or "Request" picked on Pay & Wallet: that sheet opens once, as soon as the pair may use it. */
  openWith?: Mode | null;
}) {
  const people = useQuery({
    queryKey: peopleKey(otherUserId),
    queryFn: () => api.money.getPeople(otherUserId),
    enabled: Boolean(otherUserId),
    staleTime: 60_000,
    retry: false,
  });
  const [mode, setMode] = useState<Mode | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const opened = useRef(false);
  useEffect(() => {
    const allowed = people.data;
    if (opened.current || !openWith || !allowed) return;
    opened.current = true;
    const may = openWith === 'pay'
      ? allowed.can_pay || allowed.pay_blocked?.code === 'THEY_CANNOT_RECEIVE'
      : allowed.can_request || allowed.request_blocked?.code === 'PAYOUTS_NOT_READY';
    if (may) setMode(openWith);
    // Asked for on Pay & Wallet, and nothing would open: the server's own words for why.
    else toast.info((openWith === 'pay' ? allowed.pay_blocked : allowed.request_blocked)?.error ?? (openWith === 'pay' ? `You can’t pay ${otherName} here.` : `You can’t ask ${otherName} for money here.`));
  }, [openWith, people.data, otherName]);

  const p = people.data;
  if (!p) return null;
  // The two refusals shown as words with the action still there; any other refusal hides the action.
  const showRequest = p.can_request || p.request_blocked?.code === 'PAYOUTS_NOT_READY';
  const showPay = p.can_pay || p.pay_blocked?.code === 'THEY_CANNOT_RECEIVE';
  if (!showRequest && !showPay) return null;

  const open = (next: Mode) => { setMenuOpen(false); setMode(next); };
  return (
    <>
      {/* Wide: both actions in the header. Phone: one "Money" button opens them. */}
      <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
        {showRequest && (
          <button type="button" onClick={() => open('request')} data-testid="chat-request-money"
            className="flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100">
            <HandCoins className="h-4 w-4" aria-hidden /> Request money
          </button>
        )}
        {showPay && (
          <button type="button" onClick={() => open('pay')} data-testid="chat-pay-person"
            className="flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100">
            <Send className="h-4 w-4" aria-hidden /> Pay
          </button>
        )}
      </div>
      <div className="relative shrink-0 sm:hidden" ref={menuRef}>
        {/* Round, like the header's other buttons, so the person's name keeps its room; the menu names both actions. */}
        <button type="button" onClick={() => setMenuOpen((v) => !v)} aria-haspopup="menu" aria-expanded={menuOpen} data-testid="chat-money-menu"
          aria-label="Request money or pay" title="Request money or pay"
          className="flex h-9 w-9 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-800">
          <HandCoins className="h-5 w-5" aria-hidden />
        </button>
        {menuOpen && (
          <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-48 overflow-hidden rounded-xl border border-app-border bg-app-surface shadow-lg">
            {showRequest && (
              <button type="button" role="menuitem" onClick={() => open('request')} className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm text-app-text hover:bg-app-hover">
                <HandCoins className="h-4 w-4 text-emerald-700" aria-hidden /> Request money
              </button>
            )}
            {showPay && (
              <button type="button" role="menuitem" onClick={() => open('pay')} className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm text-app-text hover:bg-app-hover">
                <Send className="h-4 w-4 text-emerald-700" aria-hidden /> Pay {otherName}
              </button>
            )}
          </div>
        )}
      </div>
      {mode && (
        <PersonMoneyDialog mode={mode} people={p} otherUserId={otherUserId} otherName={otherName}
          onClose={() => setMode(null)} onDone={() => { setMode(null); onDone?.(); }} />
      )}
    </>
  );
}

function PersonMoneyDialog({ mode, people, otherUserId, otherName, onClose, onDone }: {
  mode: Mode;
  people: money.MoneyPeople;
  otherUserId: string;
  otherName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [amountText, setAmountText] = useState('');
  const [whatFor, setWhatFor] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; field?: string; code?: string } | null>(null);
  const [sheet, setSheet] = useState<(api.businessMoney.PaymentSheet & { invoice_id: string }) | null>(null);
  const [quote, setQuote] = useState<money.SendQuote | null>(null);
  // One id per draft: a retry of the same draft (a lost reply, a second tap) is the same request, never a second one.
  const pending = useRef<{ draft: string; id: string } | null>(null);
  const { limits } = people;
  const amountCents = parseDollars(amountText);
  const name = people.them?.name || otherName;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy && !sheet) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, sheet, onClose]);

  // A request: what reaches you, in the server's lines, as the amount changes.
  useEffect(() => {
    if (mode !== 'request' || !amountCents || amountCents < limits.min_cents || amountCents > limits.max_cents) { setQuote(null); return; }
    let live = true;
    const timer = setTimeout(() => {
      api.money.quoteRequest(amountCents).then((r) => { if (live) setQuote(r.quote || null); }).catch(() => { if (live) setQuote(null); });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [mode, amountCents, limits.min_cents, limits.max_cents]);

  const blocked = mode === 'request' ? people.request_blocked : people.pay_blocked;
  // The two refusals said in words with the action still shown (the server may also answer can_* true with them).
  const payoutsFirst = mode === 'request' && blocked?.code === 'PAYOUTS_NOT_READY';
  const cannotReceive = mode === 'pay' && blocked?.code === 'THEY_CANNOT_RECEIVE';

  const submit = async (afterAdultConfirm = false) => {
    setProblem(null);
    const text = whatFor.trim();
    if (amountCents === null || amountCents < limits.min_cents || amountCents > limits.max_cents) {
      setProblem({ field: 'amount_cents', message: `Choose an amount from ${formatCents(limits.min_cents)} to ${formatCents(limits.max_cents)}.` });
      return;
    }
    if (text.length < limits.what_for_min || text.length > limits.what_for_max) {
      setProblem({ field: 'what_for', message: `Say what it's for (${limits.what_for_min} to ${limits.what_for_max} characters).` });
      return;
    }
    const draft = JSON.stringify([mode, otherUserId, amountCents, text]);
    if (pending.current?.draft !== draft) pending.current = { draft, id: requestId() };
    const body = { to_user_id: otherUserId, amount_cents: amountCents, what_for: text, client_request_id: pending.current.id };
    setBusy(true);
    try {
      if (afterAdultConfirm) await api.money.confirmAdult();
      if (mode === 'request') {
        await api.money.sendRequest(body);
        pending.current = null;
        refreshMoney(queryClient);
        toast.success(`Request sent to ${name}`);
        onDone();
      } else {
        const started = await api.money.startPay(body);
        if (!started.client_secret) throw new Error('Payment could not be started. Please try again.');
        setSheet(started);
      }
    } catch (e) {
      const err = apiError(e);
      const field = (e as { data?: { field?: string } })?.data?.field;
      setProblem({ message: err.message, code: err.code, field });
      if (err.code === 'PAYOUTS_NOT_READY' || err.code === 'THEY_CANNOT_RECEIVE') void queryClient.invalidateQueries({ queryKey: peopleKey(otherUserId) });
    } finally {
      setBusy(false);
    }
  };

  const title = mode === 'request' ? `Ask ${name} for money` : `Pay ${name}`;
  const fieldClass = 'w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-1 focus:ring-emerald-500';

  let body: React.ReactNode;
  if (payoutsFirst) {
    body = (
      <div className="p-6 text-center" data-testid="person-payouts-first">
        <p className="text-base font-semibold text-app-text">Set up payouts first</p>
        <p className="mt-2 text-sm text-app-text-secondary">
          {name} pays by card, and Stripe sends the money to your bank. Finish Stripe&apos;s sign-up once, then ask.
        </p>
        <button type="button" onClick={() => router.push(setupHref(blocked?.setup_path))}
          className="mt-5 h-10 w-full rounded-lg bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700">
          Set up payouts
        </button>
        <button type="button" onClick={onClose} className="mt-3 text-sm font-medium text-app-text-secondary hover:underline">Not now</button>
      </div>
    );
  } else if (cannotReceive) {
    body = (
      <div className="p-6 text-center" data-testid="person-cannot-receive">
        <p className="text-base font-semibold text-app-text">{blocked?.error || `${name} can't take payments yet.`}</p>
        <p className="mt-2 text-sm text-app-text-secondary">Once they finish setting up payouts, you can pay them here.</p>
        <button type="button" onClick={onClose} className="mt-5 h-10 w-full rounded-lg border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover">OK</button>
      </div>
    );
  } else if (sheet) {
    body = (
      <div className="space-y-3 p-5">
        <p className="text-sm text-app-text">
          <span className="font-semibold">{formatCents(sheet.amount_cents)}</span> to {name} for {whatFor.trim()}. No fee is added.
        </p>
        <PayWithStripe
          sheet={sheet}
          returnUrl={`${window.location.origin}/app/invoice/${encodeURIComponent(sheet.invoice_id)}?payment=complete`}
          confirm={() => api.businessMoney.confirmInvoice(sheet.invoice_id)}
          onPaid={() => {
            pending.current = null;
            refreshMoney(queryClient, sheet.invoice_id);
            toast.success(`You paid ${name} ${formatCents(sheet.amount_cents)}`);
            onDone();
          }}
          onCancel={() => setSheet(null)}
        />
      </div>
    );
  } else {
    body = (
      <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div>
          <label htmlFor="person-money-amount" className="mb-1 block text-xs text-app-text-secondary">Amount</label>
          <input id="person-money-amount" inputMode="decimal" autoComplete="off" value={amountText} onChange={(e) => setAmountText(e.target.value)}
            placeholder="$0.00" className={fieldClass} aria-invalid={problem?.field === 'amount_cents'} autoFocus />
          <p className="mt-1 text-xs text-app-text-muted">{formatCents(limits.min_cents)} to {formatCents(limits.max_cents)}, by card.</p>
        </div>
        <div>
          <label htmlFor="person-money-for" className="mb-1 block text-xs text-app-text-secondary">What it&apos;s for</label>
          <input id="person-money-for" value={whatFor} maxLength={limits.what_for_max} onChange={(e) => setWhatFor(e.target.value)}
            placeholder="Concert tickets, half the dinner…" className={fieldClass} aria-invalid={problem?.field === 'what_for'} />
        </div>
        {mode === 'request' && quote && (
          <div className="rounded-lg border border-app-border bg-app-surface-sunken px-3 py-3" data-testid="person-fee-lines" aria-live="polite">
            {quote.lines.map((line) => (
              <div key={line.key} className={`flex items-baseline justify-between gap-3 py-0.5 text-sm ${line.key === 'customer_pays' || line.key === 'you_get' ? 'font-semibold text-app-text' : 'text-app-text-secondary'}`}>
                <span>{line.key === 'customer_pays' ? `${name} pays` : line.label}</span>
                <span className="whitespace-nowrap tabular-nums">{line.text}</span>
              </div>
            ))}
            <p className="mt-1.5 text-xs text-app-text-muted">{quote.payout_text}</p>
          </div>
        )}
        {mode === 'pay' && amountCents !== null && amountCents > 0 && (
          <p className="text-sm text-app-text-secondary" data-testid="person-pay-no-fee">No fee is added. You pay {formatCents(amountCents)}.</p>
        )}
        {problem && (
          <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            <p>{problem.message}</p>
            {problem.code === 'ADULT_CONFIRM_NEEDED' && (
              <button type="button" onClick={() => void submit(true)} disabled={busy} className="mt-2 font-semibold underline">
                I&apos;m 18 or older
              </button>
            )}
            {problem.code === 'PAYOUTS_NOT_READY' && (
              <button type="button" onClick={() => router.push(setupHref(blocked?.setup_path))} className="mt-2 font-semibold underline">
                Set up payouts
              </button>
            )}
          </div>
        )}
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={busy}
            className="h-10 flex-1 rounded-lg border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">Cancel</button>
          <button type="submit" disabled={busy} data-testid="person-money-submit"
            className="h-10 flex-[2] rounded-lg bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            {busy ? (mode === 'request' ? 'Sending…' : 'Starting…') : mode === 'request' ? 'Send request' : `Pay${amountCents ? ` ${formatCents(amountCents)}` : ''}`}
          </button>
        </div>
        {mode === 'request' && (
          <p className="text-xs text-app-text-muted">{name} gets the request in this chat and in Orders, bookings &amp; rewards, and pays it by card.</p>
        )}
      </form>
    );
  }

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-app-border bg-app-surface shadow-2xl sm:mx-4 sm:rounded-xl">
        <div className="flex items-center justify-between border-b border-app-border-subtle px-5 py-4">
          <h2 className="text-base font-semibold text-app-text">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} disabled={busy} className="p-1 text-app-text-muted hover:text-app-text-secondary"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto">{body}</div>
      </div>
    </div>,
    document.body,
  );
}
