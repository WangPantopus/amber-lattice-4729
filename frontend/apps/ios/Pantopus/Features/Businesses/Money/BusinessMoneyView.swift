//
//  BusinessMoneyView.swift
//  Pantopus
//
//  The business Money hub, reached from the owner screen's "Money & legal"
//  section when `GET /api/businesses/:id/money` says `can_view`:
//    · Overview — paid out this month, on its way and tips (from the
//      statement, while it's on), with Send and the Counter QR.
//    · Invoices & links — the latest few; "See all" opens the full list.
//    · Latest payments — each opens its payment and refund sheet.
//    · Statement, People you know and Payouts (the Stripe Connect screen).
//  Sending, voiding and refunding follow the server's `finance.manage`.
//

import SwiftUI

public struct BusinessMoneyView: View {
    @State private var viewModel: BusinessMoneyViewModel
    @State private var sendModel: BusinessSendViewModel?
    @State private var paymentTarget: MoneyPaymentTarget?
    @State private var voidTarget: BusinessInvoiceRow?
    @State private var shareItem: MoneyShareItem?

    private let onOpenInvoices: @MainActor () -> Void
    private let onOpenStatement: @MainActor () -> Void
    private let onOpenCustomers: @MainActor () -> Void
    private let onOpenPayouts: @MainActor () -> Void

    public init(
        businessId: String,
        onOpenInvoices: @escaping @MainActor () -> Void,
        onOpenStatement: @escaping @MainActor () -> Void,
        onOpenCustomers: @escaping @MainActor () -> Void,
        onOpenPayouts: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: BusinessMoneyViewModel(businessId: businessId))
        self.onOpenInvoices = onOpenInvoices
        self.onOpenStatement = onOpenStatement
        self.onOpenCustomers = onOpenCustomers
        self.onOpenPayouts = onOpenPayouts
    }

    public var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(Theme.Color.appBg)
            .navigationTitle("Money")
            .navigationBarTitleDisplayMode(.inline)
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .accessibilityIdentifier("businessMoney.screen")
            .task { await viewModel.load() }
            // Its own task: the iOS 18 SDK cancels a refresh task when the hub redraws (PR 4536), which would drop
            // the statement, invoice and payment reads half way.
            .refreshable { await Task { await viewModel.refresh() }.value }
            .sheet(item: $sendModel) { model in
                CreateBusinessInvoiceSheet(
                    viewModel: model,
                    onSent: { message in
                        sendModel = nil
                        Task { await viewModel.didSend(message) }
                    },
                    onDismiss: {
                        sendModel = nil
                        Task { await viewModel.refresh() }
                    },
                    onOpenPayouts: {
                        sendModel = nil
                        onOpenPayouts()
                    }
                )
                // A long editor: a page-sized sheet on an iPad; phones keep their sheet.
                .presentationSizingPageOnIPad()
            }
            .sheet(item: $paymentTarget) { target in
                BusinessPaymentDetailSheet(
                    businessId: viewModel.businessId,
                    paymentId: target.id,
                    canRefund: viewModel.canRefund
                ) { Task { await viewModel.refresh() } }
            }
            .sheet(item: $shareItem) { item in
                SystemShareSheet(items: item.items)
            }
            .confirmationDialog(
                voidTarget?.voidWords.title ?? "Void invoice?",
                isPresented: Binding(get: { voidTarget != nil }, set: { if !$0 { voidTarget = nil } }),
                titleVisibility: .visible,
                presenting: voidTarget
            ) { row in
                Button(row.voidWords.confirm, role: .destructive) {
                    let id = row.id
                    voidTarget = nil
                    Task { await viewModel.voidInvoice(id: id) }
                }
                Button(row.voidWords.keep, role: .cancel) { voidTarget = nil }
            } message: { row in
                Text(row.voidWords.message)
            }
            .overlay(alignment: .bottom) {
                if let toast = viewModel.toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s8)
                        .transition(.opacity)
                        .accessibilityIdentifier("businessMoney.toast")
                        .dismissToast(after: toast, minimum: 2.5) { viewModel.toast = nil }
                }
            }
    }

    /// Void follows the server's `finance.manage`.
    private var voidAction: (@MainActor (BusinessInvoiceRow) -> Void)? {
        guard viewModel.canManage else { return nil }
        return { row in voidTarget = row }
    }

    /// A paid row opens its payment only while the server can show one.
    private var openPaymentAction: (@MainActor (String) -> Void)? {
        guard viewModel.opensPayments else { return nil }
        return { paymentId in paymentTarget = MoneyPaymentTarget(id: paymentId) }
    }

    private func openSend(_ tab: BusinessSendTab) {
        sendModel = BusinessSendViewModel(businessId: viewModel.businessId, access: viewModel.access, tab: tab)
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: Spacing.s3) {
                Shimmer(height: 132, cornerRadius: Radii.lg)
                Shimmer(height: 110, cornerRadius: Radii.lg)
                Shimmer(height: 110, cornerRadius: Radii.lg)
            }
            .padding(Spacing.s4)
            .accessibilityIdentifier("businessMoney.loading")
        case let .noAccess(message):
            EmptyState(
                icon: .lock,
                headline: "Money is for the team's finance people",
                subcopy: message,
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .accessibilityIdentifier("businessMoney.noAccess")
        case .off:
            EmptyState(
                icon: .wallet,
                headline: "Money isn't on yet",
                subcopy: "Money isn't on for this business yet. Invoices and Payments stay where they were.",
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .accessibilityIdentifier("businessMoney.off")
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load your money",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.refresh() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .accessibilityIdentifier("businessMoney.error")
        case .loaded:
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    BusinessMoneyOverview(
                        viewModel: viewModel,
                        onSend: { openSend(.named) },
                        onCounterQR: { openSend(.counterQR) }
                    )
                    .padding(.top, 14)
                    if viewModel.access?.payoutsReady == false {
                        payoutsBanner
                            .padding(.top, Spacing.s3)
                    }
                    // On a wide window: invoices in one column, payments and the rest beside them, under the overview.
                    // Elsewhere one column, in this order, as on a phone.
                    WideColumns {
                        invoicesSection
                            .placeColumn(.leading, order: 0)
                        VStack(alignment: .leading, spacing: Spacing.s0) {
                            if viewModel.showsPayments {
                                BusinessMoneyPaymentsSection(viewModel: viewModel) { paymentTarget = MoneyPaymentTarget(id: $0) }
                            }
                            moreSection
                        }
                        .placeColumn(.trailing, order: 1)
                    }
                }
                .wideColumnsMargins(Spacing.s4)
                .padding(.bottom, Spacing.s10)
            }
            // On a window that holds two columns the hub takes the window's whole width (`WideColumns`).
            .wideColumnsScreen()
        }
    }

    private var payoutsBanner: some View {
        Button { onOpenPayouts() } label: {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(.alertTriangle, size: 16, color: Theme.Color.warningDeep)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Set up payouts first")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text("Before you send invoices or pay-links, connect the account your money is paid into.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.s0)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(Spacing.s3)
            .background(Theme.Color.warningBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessMoney.payoutsNotReady")
    }

    // MARK: - Invoices & links

    private var invoicesSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            OwnerSectionHeader(
                title: viewModel.showsPayLinks ? "Invoices & links" : "Invoices",
                actionLabel: "See all",
                onAction: onOpenInvoices
            )
            if let error = viewModel.invoicesError, viewModel.invoices.isEmpty {
                Text(error)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else if viewModel.invoices.isEmpty {
                Text(viewModel.canManage ? "Nothing sent yet. Send an invoice to get paid." : "Nothing sent yet.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("businessMoney.invoices.empty")
            } else {
                VStack(spacing: Spacing.s2) {
                    ForEach(viewModel.invoices) { row in
                        BusinessInvoiceCard(
                            row: row,
                            showsLineItems: false,
                            showsPayLinks: viewModel.showsPayLinks,
                            showsExtras: true,
                            onVoid: voidAction,
                            onOpenPayment: openPaymentAction,
                            onCopied: { viewModel.toast = ToastMessage(text: "Link copied.", kind: .success) },
                            onShare: { shareItem = $0 }
                        )
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessMoney.invoices")
    }

    // MARK: - More

    private var moreSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            OwnerSectionHeader(title: "More")
            VStack(spacing: Spacing.s2) {
                if viewModel.showsStatement {
                    OwnerNavRow(
                        icon: .fileSpreadsheet,
                        title: "Statement",
                        subtitle: "What you sold and what was paid out, by month",
                        identifier: "businessMoney.statementRow",
                        onOpen: onOpenStatement
                    )
                }
                if viewModel.showsCustomers {
                    OwnerNavRow(
                        icon: .usersRound,
                        title: "People you know",
                        subtitle: "Everyone who has paid or booked with you",
                        identifier: "businessMoney.customersRow",
                        onOpen: onOpenCustomers
                    )
                }
                OwnerNavRow(
                    icon: .creditCard,
                    title: "Payouts",
                    subtitle: "The Stripe account your money is paid into",
                    identifier: "businessMoney.payoutsRow",
                    onOpen: onOpenPayouts
                )
            }
        }
    }
}

/// The latest payments, ten at a time; each opens its payment sheet.
@MainActor
struct BusinessMoneyPaymentsSection: View {
    let viewModel: BusinessMoneyViewModel
    let onOpen: @MainActor (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            OwnerSectionHeader(title: "Latest payments")
            if let error = viewModel.paymentsError, viewModel.payments.isEmpty {
                Text(error)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else if viewModel.payments.isEmpty {
                Text("No payments yet.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("businessMoney.payments.empty")
            } else {
                VStack(spacing: Spacing.s0) {
                    ForEach(Array(viewModel.payments.enumerated()), id: \.element.id) { index, payment in
                        if index > 0 {
                            Rectangle()
                                .fill(Theme.Color.appBorderSubtle)
                                .frame(height: 1)
                                .padding(.leading, 14)
                        }
                        row(payment)
                    }
                    if viewModel.hasMorePayments {
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                        Button { Task { await viewModel.loadMorePayments() } } label: {
                            Text(viewModel.isLoadingMorePayments ? "Loading…" : "Show more")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(Theme.Color.business)
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("businessMoney.payments.more")
                    }
                }
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessMoney.payments")
    }

    private func row(_ payment: BusinessPaymentSummaryDTO) -> some View {
        Button { onOpen(payment.id) } label: {
            HStack(spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    Text([payment.customer?.name, payment.kindText].compactMap { $0 }.joined(separator: " · "))
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    Text([
                        BusinessMoneyFormat.dateTime(payment.capturedAt),
                        BusinessMoneyFormat.payoutLabel(payment.payout),
                        payment.refundedCents > 0 && payment.payout != "refunded" ? "refunded in part" : nil
                    ].compactMap { $0 }.joined(separator: " · "))
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
                Spacer(minLength: Spacing.s2)
                VStack(alignment: .trailing, spacing: 2) {
                    Text(payment.paidText ?? BusinessMoneyFormat.money(payment.paidCents))
                        .font(.system(size: 14, weight: .semibold))
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appText)
                    if let yours = payment.yoursText {
                        Text("yours \(yours)")
                            .font(.system(size: 11.5))
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                Icon(.chevronRight, size: 14, color: Theme.Color.appTextMuted)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, Spacing.s3)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessMoney.payment.\(payment.id)")
    }
}
