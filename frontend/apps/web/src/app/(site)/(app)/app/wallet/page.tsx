"use client";

import { Suspense, useCallback, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  CalendarCheck,
  ChevronRight,
  CreditCard,
  FileText,
  HandCoins,
  Landmark,
  QrCode,
  Receipt,
  Send,
  Store,
  X,
} from "lucide-react";
import * as api from "@pantopus/api";
import { getAuthToken } from "@pantopus/api";
import { useQueryClient } from "@tanstack/react-query";
import PayoutSetupCard from "@/components/payments/PayoutSetupCard";
import WalletBalanceCard from "@/components/wallet/WalletBalanceCard";
import WalletTransactionList from "@/components/wallet/WalletTransactionList";
import WithdrawModal from "@/components/wallet/WithdrawModal";
import EarnWalletSection from "@/components/wallet/EarnWalletSection";
import MoneySummary from "@/components/wallet/MoneySummary";
import PayPersonPicker, { type PayMode } from "@/components/wallet/PayPersonPicker";
import ScanQrSheet from "@/components/wallet/ScanQrSheet";
import { TransactionRow, rowsOf, useTransactions } from "@/components/activity/transactions";
import { useToPayCount } from "@/components/money/useToPay";
import { activityHref } from "@/lib/activityHub";
import { launchFeatures, webFeatureFlags } from "@/lib/featureFlags";

// "Pay & Wallet" (navigation simplification, spec 2.3): Pay, Request and Scan QR first, always there even at $0.00; then what the
// person owes (only while something is owed), the balance with Withdraw, the month in one sentence, payment methods and
// payouts, and the recent money activity. Everything the Wallet page had stays: Payment Settings, Earn, the way to every order and receipt,
// booking earnings and the history.

/** What waits to be paid (invoices and money requests sent to the person), each with its own Pay; the rest on the hub. */
function ToPayCard() {
  const count = useToPayCount();
  const waiting = useTransactions("action_needed", { filter: "action_needed" }, count > 0);
  if (count <= 0) return null;
  const bills = rowsOf(waiting.data?.pages).filter((item) => item.kind === "invoice" && item.needs_action);
  return (
    <section className="mb-6 rounded-2xl border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-500/30 dark:bg-amber-500/10" data-testid="wallet-to-pay">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-app-text-strong">
          To pay · {count}
        </h2>
        <Link href={activityHref("active")} className="text-sm font-semibold text-app-link hover:underline">
          See all
        </Link>
      </div>
      {bills.length > 0 ? (
        <ul className="space-y-2">
          {bills.slice(0, 3).map((item) => <TransactionRow key={item.key} item={item} onReview={null} />)}
        </ul>
      ) : waiting.isPending ? (
        <div role="status" className="flex justify-center py-4" aria-label="Loading"><div className="h-6 w-6 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" /></div>
      ) : (
        <Link href={activityHref("active")} className="block text-sm text-app-text-secondary hover:underline">
          Open what you owe in Orders, bookings &amp; rewards.
        </Link>
      )}
    </section>
  );
}

function WalletContent() {
  const router = useRouter();
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [walletBalance, setWalletBalance] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const [payoutSetup, setPayoutSetup] = useState<api.payments.PayoutSetup | null>(null);
  // One function for good: the card reads the wallet again whenever this changes.
  const walletLoaded = useCallback((wallet: { balance: number }, setup?: api.payments.PayoutSetup | null) => {
    setWalletBalance(wallet.balance);
    setPayoutSetup(setup ?? null);
  }, []);
  const [picking, setPicking] = useState<PayMode | null>(null);
  const [scanning, setScanning] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!getAuthToken()) router.push("/login");
  }, [router]);

  // `?do=pay`, `request` or `scan` (a search for "pay someone"): that button's own sheet opens with the page, once.
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("do");
    if (asked === "pay" || asked === "request") setPicking(asked);
    else if (asked === "scan") setScanning(true);
    else return;
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);

  return (
    <div className="max-w-3xl mx-auto px-4 py-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <button
            onClick={() => router.back()}
            aria-label="Back"
            className="p-1.5 hover:bg-app-hover rounded-lg transition"
          >
            <ArrowLeft className="w-5 h-5 text-app-text" />
          </button>
          <h1 className="text-xl font-bold text-app-text">Pay &amp; Wallet</h1>
        </div>
        <button
          onClick={() => router.push("/app/settings/payments")}
          className="flex items-center gap-1.5 text-sm text-emerald-600 font-medium hover:text-emerald-700"
        >
          <CreditCard className="w-4 h-4" /> Payment Settings
        </button>
      </div>

      {/* Pay, Request and Scan QR, always there (even at $0.00). */}
      <div className="mb-6 grid grid-cols-3 gap-3" data-testid="wallet-actions">
        <button
          type="button"
          onClick={() => setPicking("pay")}
          className="flex flex-col items-center gap-1.5 rounded-2xl border border-app-border bg-app-surface px-3 py-4 text-sm font-semibold text-app-text shadow-sm transition hover:bg-app-hover"
          data-testid="wallet-pay"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" aria-hidden>
            <Send className="h-5 w-5" />
          </span>
          Pay
        </button>
        <button
          type="button"
          onClick={() => setPicking("request")}
          className="flex flex-col items-center gap-1.5 rounded-2xl border border-app-border bg-app-surface px-3 py-4 text-sm font-semibold text-app-text shadow-sm transition hover:bg-app-hover"
          data-testid="wallet-request"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" aria-hidden>
            <HandCoins className="h-5 w-5" />
          </span>
          Request
        </button>
        <button
          type="button"
          onClick={() => setScanning(true)}
          className="flex flex-col items-center gap-1.5 rounded-2xl border border-app-border bg-app-surface px-3 py-4 text-sm font-semibold text-app-text shadow-sm transition hover:bg-app-hover"
          data-testid="wallet-scan"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" aria-hidden>
            <QrCode className="h-5 w-5" />
          </span>
          Scan QR
        </button>
      </div>

      {/* What the person owes: only while something is owed. */}
      <ToPayCard />

      {/* Wave 4 sole-proprietor prompt: shown after 2+ received service payments when user has no business page */}
      <WalletBusinessUpgradeCard />

      {/* Money waits here, or a paid task is ahead, and there is no bank account yet. */}
      <PayoutSetupCard setup={payoutSetup} className="mb-6" onReady={() => setRefreshKey((key) => key + 1)} />

      {/* Balance card */}
      <div className="mb-6">
        <WalletBalanceCard
          key={refreshKey}
          showActions
          onLoad={walletLoaded}
          onWithdraw={() => setShowWithdraw(true)}
        />
      </div>

      {/* The month (or another period) in one sentence, and what makes it up one press away. */}
      <MoneySummary />

      {/* Payment methods and payouts (Stripe Connect Express, to get paid by people or for help). */}
      <div className="mb-6 grid gap-3 sm:grid-cols-2" data-testid="wallet-methods-payouts">
        <Link
          href="/app/settings/payments?tab=methods"
          className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface px-4 py-3 shadow-sm transition hover:bg-app-hover"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-app-surface-sunken text-app-text">
            <CreditCard className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-app-text">Payment methods</p>
            <p className="text-xs text-app-text-secondary">Your saved cards.</p>
          </div>
          <ChevronRight className="w-4 h-4 text-app-text-muted" />
        </Link>
        <Link
          href="/app/settings/payments?tab=payouts"
          className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface px-4 py-3 shadow-sm transition hover:bg-app-hover"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-app-surface-sunken text-app-text">
            <Landmark className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-app-text">Payouts</p>
            <p className="text-xs text-app-text-secondary">Set up or check where your money goes.</p>
          </div>
          <ChevronRight className="w-4 h-4 text-app-text-muted" />
        </Link>
      </div>

      {/* Earn (Wave E, Tier E3): drawn only where the server's Earn summary answers for this person. */}
      <EarnWalletSection key={`earn-${refreshKey}`} onCashOut={() => setShowWithdraw(true)} />

      {/* What you pay businesses: its receipts, and the way back to an invoice, a booking or an order once its notification
          is gone. */}
      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        <Link
          href={activityHref("receipts")}
          data-testid="wallet-receipts"
          className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface px-4 py-3 shadow-sm transition hover:bg-app-hover"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-app-business-bg text-app-business">
            <Receipt className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-app-text">Receipts</p>
            <p className="text-xs text-app-text-secondary">What you paid businesses.</p>
          </div>
          <ChevronRight className="w-4 h-4 text-app-text-muted" />
        </Link>
        <Link
          href={activityHref()}
          data-testid="wallet-invoices"
          className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface px-4 py-3 shadow-sm transition hover:bg-app-hover"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-app-business-bg text-app-business">
            <FileText className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-app-text">Orders, bookings &amp; rewards</p>
            <p className="text-xs text-app-text-secondary">
              Orders, invoices, bookings, quotes, receipts and punch cards from businesses.
            </p>
          </div>
          <ChevronRight className="w-4 h-4 text-app-text-muted" />
        </Link>
      </div>

      {/* Scheduling booking earnings (W14) — only the booking source goes violet. */}
      {webFeatureFlags.schedulingPaid && launchFeatures.publicScheduling && (
        <Link
          href="/app/scheduling/payments"
          className="mb-6 flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface px-4 py-3 shadow-sm transition hover:bg-app-hover"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-app-business-bg text-app-business">
            <CalendarCheck className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-app-text">
              Booking earnings
            </p>
            <p className="text-xs text-app-text-secondary">
              Track payouts and earnings from your bookings.
            </p>
          </div>
          <ChevronRight className="w-4 h-4 text-app-text-muted" />
        </Link>
      )}

      {/* Transaction history */}
      <div>
        <h2 className="text-sm font-bold text-app-text-strong mb-3">
          Recent money activity
        </h2>
        <WalletTransactionList key={refreshKey} refreshKey={walletBalance} />
      </div>

      {picking && <PayPersonPicker mode={picking} onClose={() => setPicking(null)} />}
      {scanning && <ScanQrSheet onClose={() => setScanning(false)} />}

      {/* Withdraw modal */}
      {showWithdraw && (
        <WithdrawModal
          balance={walletBalance}
          onClose={() => setShowWithdraw(false)}
          onSuccess={() => {
            setShowWithdraw(false);
            setRefreshKey((k) => k + 1);
            // The Earn section shows the same Wallet: read it again.
            void queryClient.invalidateQueries({ queryKey: ["mailbox", "earn-summary"] });
          }}
          onUnsettled={() => setRefreshKey((k) => k + 1)}
        />
      )}
    </div>
  );
}

export default function WalletPage() {
  return (
    <Suspense>
      <WalletContent />
    </Suspense>
  );
}

const WALLET_PROMPT_DISMISS_KEY = "pantopus.wave4.walletPromptDismissed";

function WalletBusinessUpgradeCard() {
  const [paymentCount, setPaymentCount] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return typeof window !== "undefined" && window.localStorage.getItem(WALLET_PROMPT_DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (dismissed) return;
    let active = true;
    api.businesses
      .getBusinessOwnerPrompt()
      .then((res) => {
        if (active && res?.show_wallet_prompt) {
          setPaymentCount(res.received_person_payments);
        }
      })
      .catch(() => {
        // Silent: never disturb Wallet if eligibility check fails.
      });
    return () => {
      active = false;
    };
  }, [dismissed]);

  if (dismissed || paymentCount === null) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(WALLET_PROMPT_DISMISS_KEY, "1");
    } catch {
      // Ignore storage failures.
    }
  };

  return (
    <section
      className="mb-6 rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 dark:border-indigo-500/30 dark:bg-indigo-500/10"
      data-testid="wave4-wallet-business-prompt"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
            <Store className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-app-text-strong">Upgrade to a Pantopus Business page</h2>
            <p className="mt-0.5 text-xs text-app-text-secondary">
              You&apos;ve been paid {paymentCount} times for services on Pantopus. Make a free business page for branded invoices, a public profile, and verification.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss"
          className="p-1 text-app-text-muted hover:text-app-text rounded-md"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <Link
        href="/app/business/new?source=wallet_upgrade"
        className="mt-3 inline-flex items-center justify-center rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700"
      >
        Create free business page
      </Link>
    </section>
  );
}
