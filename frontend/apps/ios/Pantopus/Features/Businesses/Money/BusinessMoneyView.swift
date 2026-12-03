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
            .refreshable { await viewModel.refresh() }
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
                "Void it?",
                isPresented: Binding(get: { voidTarget != nil }, set: { if !$0 { voidTarget = nil } }),
                titleVisibility: .visible,
                presenting: voidTarget
            ) { row in
                Button("Void \(row.totalLabel) \(row.kindLabel.lowercased())", role: .destructive) {
                    let id = row.id
                    voidTarget = nil
                    Task { await viewModel.voidInvoice(id: id) }
                }
                Button("Keep it", role: .cancel) { voidTarget = nil }
            } message: { row in
                Text("It can't be collected once voided. This cannot be undone.")
                    .accessibilityLabel("The \(row.totalLabel) \(row.kindLabel) can't be collected once voided.")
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
                    overview
                        .padding(.top, 14)
                    if viewModel.access?.payoutsReady == false {
                        payoutsBanner
                            .padding(.top, Spacing.s3)
                    }
                    invoicesSection
                    if viewModel.showsPayments {
                        BusinessMoneyPaymentsSection(viewModel: viewModel) { paymentTarget = MoneyPaymentTarget(id: $0) }
                    }
                    moreSection
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.bottom, Spacing.s10)
            }
        }
    }

    // MARK: - Overview

    private var overview: some View {
        VStack(spacing: Spacing.s0) {
            if viewModel.showsStatement {
                HStack {
                    Text(viewModel.statement.map { BusinessMoneyFormat.monthTitle($0.month) } ?? "This month")
                        .font(.system(size: 11, weight: .bold))
                        .tracking(0.3)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Spacer()
                }
                .padding(.horizontal, 14)
                .padding(.top, 9)
                .padding(.bottom, 7)
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                if let totals = viewModel.statement?.totals {
                    HStack(spacing: Spacing.s0) {
                        tile(BusinessMoneyFormat.money(totals.paidOutCents), label: "Paid out this month", id: "paidOut")
                        divider
                        tile(BusinessMoneyFormat.money(totals.waitingCents), label: "On its way", id: "onItsWay")
                        divider
                        tile(BusinessMoneyFormat.money(totals.tipsCents), label: "Tips", id: "tips")
                    }
                    .fixedSize(horizontal: false, vertical: true)
                } else if let error = viewModel.statementError {
                    Text(error)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .padding(Spacing.s3)
                } else {
                    Shimmer(height: 52, cornerRadius: Radii.sm).padding(Spacing.s3)
                }
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            }
            quickActions
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessMoney.overview")
    }

    private var divider: some View {
        Rectangle().fill(Theme.Color.appBorderSubtle).frame(width: 1).frame(maxHeight: .infinity)
    }

    private func tile(_ value: String, label: String, id: String) -> some View {
        VStack(spacing: 2) {
            Text(value)
                .font(.system(size: 15, weight: .bold))
                .tracking(-0.3)
                .foregroundStyle(Theme.Color.appText)
                .monospacedDigit()
                .minimumScaleFactor(0.7)
                .lineLimit(1)
            Text(label.uppercased())
                .font(.system(size: 9.5, weight: .semibold))
                .tracking(0.3)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 11)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("businessMoney.tile.\(id)")
    }

    @ViewBuilder private var quickActions: some View {
        let showsSend = viewModel.canManage
        let showsCounter = viewModel.access?.switches.payLinks == true
        if showsSend || showsCounter {
            HStack(spacing: Spacing.s2) {
                if showsSend {
                    quickButton("Send", icon: .send, identifier: "businessMoney.send") { openSend(.named) }
                }
                if showsCounter {
                    quickButton("Counter QR", icon: .qrCode, identifier: "businessMoney.counterQR") {
                        openSend(.counterQR)
                    }
                }
            }
            .padding(Spacing.s3)
        }
    }

    private func quickButton(
        _ title: String,
        icon: PantopusIcon,
        identifier: String,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button { action() } label: {
            HStack(spacing: Spacing.s2) {
                Icon(icon, size: 16, strokeWidth: 2, color: Theme.Color.business)
                Text(title)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.business)
            }
            .frame(maxWidth: .infinity, minHeight: 40)
            .background(Theme.Color.businessBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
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
                title: "Invoices & links",
                actionLabel: "See all",
                onAction: onOpenInvoices
            )
            if let error = viewModel.invoicesError, viewModel.invoices.isEmpty {
                Text(error)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else if viewModel.invoices.isEmpty {
                Text(viewModel.canManage ? "Nothing sent yet. Send an invoice or make a pay-link." : "Nothing sent yet.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("businessMoney.invoices.empty")
            } else {
                VStack(spacing: Spacing.s2) {
                    ForEach(viewModel.invoices) { row in
                        BusinessInvoiceCard(
                            row: row,
                            showsLineItems: false,
                            onVoid: voidAction,
                            onOpenPayment: { paymentTarget = MoneyPaymentTarget(id: $0) },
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
                            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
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
