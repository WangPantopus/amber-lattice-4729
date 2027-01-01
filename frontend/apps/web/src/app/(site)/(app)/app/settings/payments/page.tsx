// @ts-nocheck
"use client";

import { Suspense, useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import * as api from "@pantopus/api";
import { getAuthToken } from "@pantopus/api";
import type {
  StripeAccount,
  EarningsSummary,
  SpendingSummary,
} from "@pantopus/types";
import StripeProvider from "../../../../../../components/payments/StripeProvider";
import PaymentMethodForm from "../../../../../../components/payments/PaymentMethodForm";
import PaymentMethodList from "../../../../../../components/payments/PaymentMethodList";
import PayoutSetupCard from "../../../../../../components/payments/PayoutSetupCard";
import StripeConnectOnboarding from "../../../../../../components/payments/StripeConnectOnboarding";
import WalletBalanceCard from "../../../../../../components/wallet/WalletBalanceCard";
import WithdrawModal from "../../../../../../components/wallet/WithdrawModal";
import WalletTransactionList from "../../../../../../components/wallet/WalletTransactionList";
import SchedulingConnectPanel from "@/components/scheduling/payments/SchedulingConnectPanel";
import { launchFeatures, webFeatureFlags } from "@/lib/featureFlags";
import { handoverPath } from "@/components/deals/items/paths";
import { useMe } from "@/lib/me";
import RefundNote, { REFUND_CAME_BACK } from '@/components/money/RefundNote';

function PaymentSettingsPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [stripeAccount, setStripeAccount] = useState<StripeAccount | null>(
    null,
  );
  const [showAddCard, setShowAddCard] = useState(false);
  // Bumped when a card is added so the saved-cards list loads again and shows it.
  const [savedCardsVersion, setSavedCardsVersion] = useState(0);
  const [activeTab, setActiveTab] = useState<
    "wallet" | "methods" | "payouts" | "history" | "scheduling"
  >(() => {
    // "Set up payouts first" (money loop) opens this page on its Payouts tab.
    const requested = searchParams.get("tab");
    return requested === "methods" || requested === "payouts" || requested === "history" ? requested : "wallet";
  });
  // W14: the scheduling earnings/payouts tab is gated by the paid flag.
  // Booking payments belong to public scheduling, which is off for the first launch.
  const showScheduling = webFeatureFlags.schedulingPaid && launchFeatures.publicScheduling;
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [walletBalance, setWalletBalance] = useState(0);
  const [walletKey, setWalletKey] = useState(0); // for forcing re-render after withdraw

  // Handle onboarding return
  const onboardingStatus = searchParams.get("onboarding");

  const [accountError, setAccountError] = useState<string | null>(null);
  const [payoutSetup, setPayoutSetup] = useState<api.payments.PayoutSetup | null>(null);
  // One function for good: the balance card reads the wallet again whenever this changes.
  const walletLoaded = useCallback((wallet: { balance: number }, setup?: api.payments.PayoutSetup | null) => {
    setWalletBalance(wallet.balance);
    setPayoutSetup(setup ?? null);
  }, []);

  const loadStripeAccount = useCallback(async () => {
    try {
      setAccountError(null);
      const result = await api.payments.getStripeAccount();
      setStripeAccount(result.account || null);
    } catch (err: any) {
      setStripeAccount(null);
      // 404 = no account yet (expected), anything else is an error
      if (err?.statusCode !== 404) {
        setAccountError(err?.message || "Failed to load payout account");
      }
    }
  }, []);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      router.push("/login");
      return;
    }
    loadStripeAccount().finally(() => setLoading(false));
  }, [router, loadStripeAccount]);

  const handleDashboard = async () => {
    try {
      const result = await api.payments.connectStripeDashboard();
      if (result.dashboardUrl) {
        window.open(result.dashboardUrl, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      console.error("Failed to open Stripe dashboard:", err);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600 mx-auto" />
      </div>
    );
  }

  const isOnboarded =
    stripeAccount?.payouts_enabled && stripeAccount?.charges_enabled;

  return (
    <div className="bg-app-surface-raised min-h-screen">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl font-semibold text-app-text">
              Payments & Payouts
            </h1>
            <p className="text-sm text-app-text-secondary mt-1">
              Manage your payment methods, payout settings, and transaction
              history
            </p>
          </div>
          <button
            onClick={() => router.push("/app/profile/settings")}
            className="text-sm text-app-text-secondary hover:text-app-text-strong"
          >
            Back to Settings
          </button>
        </div>

        {/* Onboarding success banner */}
        {onboardingStatus === "success" && (
          <div className="mb-6 bg-green-50 border border-green-200 rounded-lg p-4 flex items-center gap-3">
            <span className="text-xl">&#10003;</span>
            <div>
              <p className="font-medium text-green-800">
                Your details are with Stripe
              </p>
              <p className="text-sm text-green-600">
                They are checked now. This usually takes 1-2 business days.
              </p>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="flex gap-1 mb-6 bg-app-surface-sunken p-1 rounded-lg w-fit max-w-full overflow-x-auto">
          {(showScheduling
            ? ["wallet", "methods", "payouts", "history", "scheduling"]
            : ["wallet", "methods", "payouts", "history"]
          ).map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`whitespace-nowrap px-4 py-2 rounded-md text-sm font-medium transition ${
                activeTab === tab
                  ? "bg-app-surface text-app-text shadow-sm"
                  : "text-app-text-secondary hover:text-app-text-strong"
              }`}
            >
              {
                {
                  wallet: "Wallet",
                  methods: "Payment Methods",
                  payouts: "Payouts",
                  history: "History",
                  scheduling: "Scheduling",
                }[tab]
              }
            </button>
          ))}
        </div>

        {/* ─── Wallet Tab ─── */}
        {activeTab === "wallet" && (
          <div className="space-y-6">
            {/* Balance Card */}
            <WalletBalanceCard
              key={walletKey}
              onWithdraw={() => setShowWithdraw(true)}
              onLoad={walletLoaded}
            />
            <PayoutSetupCard setup={payoutSetup} onReady={() => setWalletKey((key) => key + 1)} />

            {/* Quick info */}
            <div className="bg-app-surface rounded-xl border border-app-border p-5">
              <h2 className="font-semibold text-app-text mb-3">How it works</h2>
              <div className="space-y-3">
                {/* Launch cut #4 (Open Gigs): no task income to describe, so the steps stay general. */}
                {launchFeatures.openGigs ? (
                  <>
                  <div className="flex items-start gap-3">
                    <div className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center text-sm flex-shrink-0">
                      1
                    </div>
                    <div>
                      <p className="text-sm font-medium text-app-text">
                        Complete tasks
                      </p>
                      <p className="text-xs text-app-text-secondary">
                        When you finish a task, funds are released to your wallet
                        after a review period (typically up to 48 hours).
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <div className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center text-sm flex-shrink-0">
                      2
                    </div>
                    <div>
                      <p className="text-sm font-medium text-app-text">
                        Receive tips
                      </p>
                      <p className="text-xs text-app-text-secondary">
                        Tips are processed through the same review period before
                        they become withdrawable.
                      </p>
                    </div>
                  </div>
                  </>
                ) : (
                  <div className="flex items-start gap-3">
                    <div className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center text-sm flex-shrink-0">
                      1
                    </div>
                    <div>
                      <p className="text-sm font-medium text-app-text">
                        Get paid
                      </p>
                      <p className="text-xs text-app-text-secondary">
                        Payments you receive are released to your wallet after a
                        review period (typically up to 48 hours).
                      </p>
                    </div>
                  </div>
                )}
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center text-sm flex-shrink-0">
                    {launchFeatures.openGigs ? 3 : 2}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-app-text">
                      Withdraw anytime
                    </p>
                    <p className="text-xs text-app-text-secondary">
                      Once funds are available in wallet, you can withdraw to
                      bank anytime. Arrives in 2-3 business days.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Recent transactions */}
            <WalletTransactionList />

            {/* Withdraw Modal */}
            {showWithdraw && (
              <WithdrawModal
                balance={walletBalance}
                onClose={() => setShowWithdraw(false)}
                onSuccess={() => {
                  setShowWithdraw(false);
                  setWalletKey((k) => k + 1); // refresh balance
                }}
                onUnsettled={() => setWalletKey((k) => k + 1)}
              />
            )}
          </div>
        )}

        {/* ─── Payment Methods Tab ─── */}
        {activeTab === "methods" && (
          <div className="space-y-6">
            {/* Saved Cards */}
            <div className="bg-app-surface rounded-xl border border-app-border p-6">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-lg font-semibold text-app-text">
                    Payment Methods
                  </h2>
                  <p className="text-sm text-app-text-secondary">
                    Cards you use to pay for tasks and services
                  </p>
                </div>
                <button
                  onClick={() => setShowAddCard(!showAddCard)}
                  className="px-4 py-2 bg-primary-600 text-white text-sm font-medium rounded-lg hover:bg-primary-700 transition"
                >
                  {showAddCard ? "Cancel" : "+ Add Card"}
                </button>
              </div>

              <StripeProvider>
                {showAddCard && (
                  <div className="mb-6 p-4 bg-app-surface-raised rounded-lg border border-app-border">
                    <h3 className="text-sm font-medium text-app-text-strong mb-3">
                      Add a new card
                    </h3>
                    <PaymentMethodForm
                      onSuccess={() => {
                        setShowAddCard(false);
                        setSavedCardsVersion((v) => v + 1);
                      }}
                      onCancel={() => setShowAddCard(false)}
                    />
                  </div>
                )}

                <PaymentMethodList key={savedCardsVersion} />
              </StripeProvider>
            </div>
          </div>
        )}

        {/* ─── Payouts Tab ─── */}
        {activeTab === "payouts" && (
          <div className="space-y-6">
            {/* Stripe Connect Status */}
            <div className="bg-app-surface rounded-xl border border-app-border p-6">
              <h2 className="text-lg font-semibold text-app-text mb-1">
                Payout Account
              </h2>
              <p className="text-sm text-app-text-secondary mb-4">
                Stripe, our payment partner, checks who you are and pays you:
                what you earn, and what people pay you on Pantopus
              </p>

              {isOnboarded ? (
                <div className="space-y-4">
                  {/* Connected status */}
                  <div className="flex items-center gap-3 p-4 bg-green-50 border border-green-200 rounded-lg">
                    <div className="w-10 h-10 bg-green-100 rounded-full flex items-center justify-center">
                      <svg
                        className="w-5 h-5 text-green-600"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M5 13l4 4L19 7"
                        />
                      </svg>
                    </div>
                    <div className="flex-1">
                      <p className="font-medium text-green-800">
                        Your bank account is added
                      </p>
                      <p className="text-sm text-green-600">
                        Payouts are enabled. Wallet withdrawals are sent to your
                        connected bank account.
                      </p>
                    </div>
                  </div>

                  {/* Account details */}
                  <div className="grid grid-cols-2 gap-4">
                    <div className="p-4 bg-app-surface-raised rounded-lg">
                      <p className="text-xs text-app-text-secondary uppercase tracking-wider">
                        Card Payments
                      </p>
                      <p className="mt-1 font-medium text-app-text">
                        {stripeAccount?.charges_enabled
                          ? "Enabled"
                          : "Disabled"}
                      </p>
                    </div>
                    <div className="p-4 bg-app-surface-raised rounded-lg">
                      <p className="text-xs text-app-text-secondary uppercase tracking-wider">
                        Payouts
                      </p>
                      <p className="mt-1 font-medium text-app-text">
                        {stripeAccount?.payouts_enabled
                          ? "Enabled"
                          : "Disabled"}
                      </p>
                    </div>
                  </div>

                  {/* Stripe Dashboard link */}
                  <button
                    onClick={handleDashboard}
                    className="w-full flex items-center justify-center gap-2 px-4 py-3 border border-app-border rounded-lg text-sm font-medium text-app-text-strong hover:bg-app-hover transition"
                  >
                    <svg
                      className="w-4 h-4"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
                      />
                    </svg>
                    Open Stripe Dashboard
                  </button>
                </div>
              ) : (
                <StripeConnectOnboarding
                  variant="card"
                  onComplete={() => loadStripeAccount()}
                />
              )}
            </div>

            {/* Earnings overview */}
            <EarningsCard />
          </div>
        )}

        {/* ─── History Tab ─── */}
        {activeTab === "history" && (
          <div className="space-y-6">
            <TransactionHistory />
          </div>
        )}

        {/* ─── Scheduling Tab (W14) ─── */}
        {activeTab === "scheduling" && showScheduling && (
          <div className="space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-app-text">
                Scheduling payments
              </h2>
              <p className="text-sm text-app-text-secondary">
                Connect Stripe to take payments for bookings and get paid out.
              </p>
            </div>
            <SchedulingConnectPanel />
            <button
              onClick={() => router.push("/app/scheduling/payments")}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-app-business-solid px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:opacity-95"
            >
              Open payouts &amp; earnings
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────
 * Earnings Card
 * ───────────────────────────────────────────── */
function EarningsCard() {
  const [earnings, setEarnings] = useState<EarningsSummary | null>(null);
  const [spending, setSpending] = useState<SpendingSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    const [e, s] = await Promise.allSettled([
      api.payments.getEarnings(),
      api.payments.getSpending(),
    ]);
    if (e.status === "fulfilled") setEarnings(e.value);
    else setError("Failed to load earnings");
    if (s.status === "fulfilled") setSpending(s.value);
    else
      setError((prev) =>
        prev ? `${prev}; Failed to load spending` : "Failed to load spending",
      );
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const earningsSummary = ((earnings as any)?.earnings ||
    (earnings as any) ||
    {}) as Record<string, any>;
  const spendingSummary = ((spending as any)?.spending ||
    (spending as any) ||
    {}) as Record<string, any>;
  const totalEarnedCents =
    Number(
      earningsSummary?.total_earned ?? earningsSummary?.totalEarned ?? 0,
    ) || 0;
  const totalSpentCents =
    Number(spendingSummary?.total_spent ?? spendingSummary?.totalSpent ?? 0) ||
    0;
  // A figure that hasn't loaded (loading or failed) shows "—", never "$0.00".
  const earnedLabel = earnings
    ? `$${(totalEarnedCents / 100).toFixed(2)}`
    : "—";
  const spentLabel = spending ? `$${(totalSpentCents / 100).toFixed(2)}` : "—";

  return (
    <div className="bg-app-surface rounded-xl border border-app-border p-6">
      <h2 className="text-lg font-semibold text-app-text mb-4">
        Earnings & Spending
      </h2>
      {error && (
        <button
          onClick={loadData}
          className="w-full mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-left hover:bg-red-100 transition"
        >
          <p className="text-sm font-medium text-red-800">{error}</p>
          <p className="text-xs text-red-600 mt-0.5">Click to retry</p>
        </button>
      )}
      <div className="grid grid-cols-2 gap-4">
        <div className="p-4 bg-emerald-50 border border-emerald-100 rounded-lg">
          <p className="text-xs text-emerald-600 uppercase tracking-wider font-medium">
            Total Earned
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">
            {earnedLabel}
          </p>
        </div>
        <div className="p-4 bg-blue-50 border border-blue-100 rounded-lg">
          <p className="text-xs text-blue-600 uppercase tracking-wider font-medium">
            Total Spent
          </p>
          <p className="mt-1 text-2xl font-bold text-blue-700">{spentLabel}</p>
        </div>
      </div>
      <p className="mt-3 text-xs text-app-text-secondary">
        Total earned includes funds still in review/hold. Wallet balance shows
        currently withdrawable funds.
      </p>
    </div>
  );
}

/* ─────────────────────────────────────────────
 * Transaction History
 * ───────────────────────────────────────────── */
function TransactionHistory() {
  const [transactions, setTransactions] = useState<any[]>([]);
  /** What the card of whoever was signed in when it was read is held for. */
  const [heldItems, setHeldItems] = useState<api.listings.HeldItem[]>([]);
  const me = useMe().data?.id;
  const latest = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    // Only the newest read counts, and nothing of the one before stays beside it.
    const read = ++latest.current;
    setHeldItems([]);
    try {
      setError(null);
      setLoading(true);
      const result = await api.payments.getTransactionHistory();
      if (read !== latest.current) return;
      setTransactions((result as any)?.transactions || (result as any)?.payments || []);
      // Which item a held card is for, its own list says. The history is there all the same without it.
      void api.listings.getHeldItems().then(({ held }) => { if (read === latest.current) setHeldItems(held); }).catch(() => {});
    } catch (err: any) {
      if (read !== latest.current) return;
      // Only show error if we have no existing data to display.
      // Use functional updater to check current state without stale closure.
      setTransactions((prev) => {
        if (prev.length === 0) {
          setError(err?.message || "Failed to load transaction history");
        }
        return prev;
      });
    } finally {
      if (read === latest.current) setLoading(false);
    }
  }, []);

  // Another person's history is read anew, and a read that is still on its way when the page goes counts for nobody.
  // The rows of the one before go first: a read that fails leaves what was there, and that must be nobody else's.
  useEffect(() => {
    setTransactions([]);
    loadHistory();
    return () => { latest.current += 1; };
  }, [loadHistory, me]);

  // The way to a held item, by its own payment: only where the person who is signed in now is the one whose card it is.
  const held = new Map(heldItems.filter((item) => me && item.payer_id === me).map((item) => [item.id, item]));
  const wayTo = (tx: any): string | null => {
    const item = tx.payer_id === me && tx.payment_status === "authorized" ? held.get(tx.id) : null;
    return item ? handoverPath(item.listing_id, item.offer_id) : null;
  };
  // The history has the newest payments only. One that is older and still held stays in it, with its way out.
  const shown = new Set(transactions.map((tx) => tx.id));
  const older = [...held.values()].filter((item) => !shown.has(item.id))
    .map((item) => ({ ...item, entry_type: "payment", payment_status: "authorized", amount_cents: item.amount_total, direction: "debit", _isSender: true }));
  const rows = older.length ? [...transactions, ...older].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)) : transactions;

  if (loading) {
    return (
      <div className="bg-app-surface rounded-xl border border-app-border p-6 text-center text-app-text-secondary">
        Loading transactions...
      </div>
    );
  }

  if (error && transactions.length === 0) {
    return (
      <button
        onClick={loadHistory}
        className="w-full bg-app-surface rounded-xl border border-red-200 p-10 text-center hover:bg-red-50 transition"
      >
        <p className="text-4xl mb-3">&#9888;</p>
        <p className="font-medium text-red-800">{error}</p>
        <p className="text-sm text-red-600 mt-1">Click to retry</p>
      </button>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="bg-app-surface rounded-xl border border-app-border p-10 text-center">
        <p className="text-4xl mb-3">&#128176;</p>
        <p className="font-medium text-app-text-strong">No transactions yet</p>
        <p className="text-sm text-app-text-secondary mt-1">
          What you pay by card appears here: tasks, tips and money you send to somebody.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-app-surface rounded-xl border border-app-border overflow-hidden">
      <div className="p-4 border-b border-app-border-subtle">
        <h2 className="font-semibold text-app-text">Transaction History</h2>
      </div>
      <div className="divide-y divide-app-border-subtle">
        {rows.map((tx) => (
          <div
            key={tx.id}
            className="px-4 py-3 flex items-center justify-between hover:bg-app-hover"
          >
            <div className="flex items-center gap-3">
              {(() => {
                const isTip = tx.payment_type === "tip";
                const isPayout = tx.entry_type === "payout";
                const isSent =
                  isPayout || tx.direction === "debit" || tx._isSender;
                const status =
                  tx.status || tx.payment_status || tx.payout_status || "";
                // Nothing moved: no sign, no arrow, no color.
                const moved = isPayout || !NEVER_CHARGED.has(status);
                const iconWrapClass = !moved
                  ? "bg-app-surface-sunken text-app-text-muted"
                  : isTip
                  ? "bg-yellow-100 text-yellow-600"
                  : isPayout
                    ? "bg-indigo-100 text-indigo-600"
                    : isSent
                      ? "bg-red-100 text-red-600"
                      : "bg-green-100 text-green-600";
                const icon = !moved ? "–" : isTip ? "★" : isPayout ? "⤴" : isSent ? "↑" : "↓";
                const amountCents =
                  tx.amount_cents ?? tx.amount_total ?? tx.amount ?? 0;
                // A part that came back is named, as on the orders' own rows.
                const words = isPayout
                  ? PAYOUT_WORDS[status]
                  : status === "refunded_partial" && tx._isSender && Number(tx.refunded_amount) > 0
                    ? `$${(Number(tx.refunded_amount) / 100).toFixed(2)} refunded`
                    : PAYMENT_WORDS[status];
                const title = isPayout
                  ? tx.description ||
                    `Payout${tx.destination_last4 ? ` to bank ••••${tx.destination_last4}` : ""}`
                  : tx.gig?.title || tx.description || "Payment";

                return (
                  <>
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center text-sm ${iconWrapClass}`}
                    >
                      {icon}
                    </div>
                    <div>
                      <p className="text-sm font-medium text-app-text">
                        {title}
                      </p>
                      <p className="text-xs text-app-text-secondary">
                        {tx.created_at
                          ? new Date(tx.created_at).toLocaleDateString()
                          : ""}{" "}
                        {tx.refund_note ? `· ${REFUND_CAME_BACK.toLowerCase()}` : words ? `· ${words}` : ""}
                      </p>
                      <RefundNote note={tx.refund_note} className="text-xs" />
                      {wayTo(tx) && (
                        <Link href={wayTo(tx)!} className="text-xs font-semibold text-app-text underline" data-testid="history.heldItem">
                          Confirm or cancel
                        </Link>
                      )}
                    </div>
                    <span
                      className={`ml-auto text-sm font-semibold ${
                        !moved ? "text-app-text-muted" : isSent ? "text-red-600" : "text-green-600"
                      }`}
                    >
                      {!moved ? "" : isSent ? "-" : "+"}$
                      {(Number(amountCents || 0) / 100).toFixed(2)}
                    </span>
                  </>
                );
              })()}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A payment that never took money: canceled, refused or not finished. */
const NEVER_CHARGED = new Set([
  "none", "setup_pending", "ready_to_authorize", "authorize_pending", "authorized", "authorization_failed", "capture_pending", "canceled", "failed",
]);

/** What became of a payment and of a payout, for the person whose money it is. */
const PAYMENT_WORDS: Record<string, string> = {
  setup_pending: "not charged", ready_to_authorize: "not charged", authorize_pending: "not charged yet",
  authorized: "on hold, not charged yet", authorization_failed: "not charged", capture_pending: "not charged yet",
  canceled: "not charged", failed: "not charged", captured_hold: "paid", transfer_scheduled: "paid", transfer_pending: "paid",
  transferred: "paid", succeeded: "paid", refund_pending: "refund on the way", refunded_partial: "partly refunded",
  refunded_full: "refunded", disputed: "in dispute",
};
const PAYOUT_WORDS: Record<string, string> = {
  paid: "paid out", pending: "on the way", in_transit: "on the way", failed: "didn’t go through", canceled: "canceled",
};

export default function PaymentSettingsPage() {
  return (
    <Suspense>
      <PaymentSettingsPageContent />
    </Suspense>
  );
}
