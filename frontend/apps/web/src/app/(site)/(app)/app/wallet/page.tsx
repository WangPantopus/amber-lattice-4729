"use client";

import { Suspense, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  CalendarCheck,
  ChevronRight,
  CreditCard,
  FileText,
} from "lucide-react";
import { getAuthToken } from "@pantopus/api";
import { useQueryClient } from "@tanstack/react-query";
import WalletBalanceCard from "@/components/wallet/WalletBalanceCard";
import WalletTransactionList from "@/components/wallet/WalletTransactionList";
import WithdrawModal from "@/components/wallet/WithdrawModal";
import EarnWalletSection from "@/components/wallet/EarnWalletSection";
import { launchFeatures, webFeatureFlags } from "@/lib/featureFlags";

function WalletContent() {
  const router = useRouter();
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [walletBalance, setWalletBalance] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!getAuthToken()) router.push("/login");
  }, [router]);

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
          <h1 className="text-xl font-bold text-app-text">Wallet</h1>
        </div>
        <button
          onClick={() => router.push("/app/settings/payments")}
          className="flex items-center gap-1.5 text-sm text-emerald-600 font-medium hover:text-emerald-700"
        >
          <CreditCard className="w-4 h-4" /> Payment Settings
        </button>
      </div>

      {/* Balance card */}
      <div className="mb-6">
        <WalletBalanceCard
          key={refreshKey}
          showActions
          onLoad={(wallet) => setWalletBalance(wallet.balance)}
          onWithdraw={() => setShowWithdraw(true)}
        />
      </div>

      {/* Earn (Wave E, Tier E3): drawn only where the server's Earn summary answers for this person. */}
      <EarnWalletSection key={`earn-${refreshKey}`} onCashOut={() => setShowWithdraw(true)} />

      {/* What you pay businesses: the way back to an invoice, a booking or a receipt once its notification is gone. */}
      <Link
        href="/app/invoices"
        data-testid="wallet-invoices"
        className="mb-6 flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface px-4 py-3 shadow-sm transition hover:bg-app-hover"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-app-business-bg text-app-business">
          <FileText className="w-5 h-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-app-text">Orders &amp; payments</p>
          <p className="text-xs text-app-text-secondary">
            Invoices, bookings, quotes and receipts from businesses.
          </p>
        </div>
        <ChevronRight className="w-4 h-4 text-app-text-muted" />
      </Link>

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
          Transaction History
        </h2>
        <WalletTransactionList key={refreshKey} refreshKey={walletBalance} />
      </div>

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
