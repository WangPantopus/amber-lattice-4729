//
//  BusinessMoneyView.swift
//  Pantopus
//
//  The business Money hub, reached from the owner screen's "Money & legal"
//  section when `GET /api/businesses/:id/money` says `can_view`:
//    · Overview — Counter QR, Pay link and Send invoice, then paid out this
//      month, on its way and tips (from the statement, while it's on).
//    · Invoices & links — the latest few; "See all" opens the full list.
//    · Latest payments — each opens its payment and refund sheet.
//    · Statement, People you know and Payouts (the Stripe Connect screen).
//  Sending, voiding and refunding follow the server's `finance.manage`.
//

import SwiftUI

public struct BusinessMoneyView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.isHiddenSubTab) private var hidden
    @State private var viewModel: BusinessMoneyViewModel
    @State private var sendModel: BusinessSendViewModel?
    @State private var paymentTarget: MoneyPaymentTarget?
    @State private var voidTarget: BusinessInvoiceRow?
    /// A sheet can only open from a page that is on screen: another tab may be while a link is on its way here.
    @State private var isOnScreen = false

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
            .task(id: !hidden && scenePhase == .active && viewModel.currentAccount) {
                if !hidden, scenePhase == .active, viewModel.currentAccount {
                    await viewModel.load()
                } else if hidden || scenePhase == .background || !viewModel.currentAccount {
                    viewModel.clearAccess()
                }
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .background { viewModel.clearAccess() }
            }
            .onChange(of: viewModel.state) { _, state in
                if state != .loaded { voidTarget = nil }
                switch state {
                case .noAccess, .off:
                    paymentTarget = nil
                    BusinessPaymentWanted.shared.payment = nil
                default: break
                }
            }
            .onAppear {
                isOnScreen = true
                openWantedPayment()
            }
            .onDisappear { isOnScreen = false }
            .onChange(of: viewModel.access != nil) { _, _ in openWantedPayment() }
            .onChange(of: BusinessPaymentWanted.shared.payment) { _, _ in openWantedPayment() }
            .onChange(of: viewModel.currentAccount) { _, current in
                if !current {
                    paymentTarget = nil
                    sendModel = nil
                    voidTarget = nil
                }
            }
            // Its own task: the iOS 18 SDK cancels a refresh task when the hub redraws (PR 4536), which would drop
            // the statement, invoice and payment reads half way.
            .refreshable { await Task { await viewModel.refresh() }.value }
            .sheet(item: $sendModel, onDismiss: recheckMoney) { model in
                CreateBusinessInvoiceSheet(
                    viewModel: model,
                    onSent: { message in
                        sendModel = nil
                        viewModel.toast = ToastMessage(text: message, kind: .success)
                    },
                    onDismiss: { sendModel = nil },
                    onOpenPayouts: {
                        sendModel = nil
                        onOpenPayouts()
                    }
                )
            }
            .sheet(item: $paymentTarget, onDismiss: recheckMoney) { target in
                BusinessPaymentDetailSheet(
                    businessId: viewModel.businessId,
                    paymentId: target.id,
                    canRefund: viewModel.canRefund
                )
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

    /// A sheet can discover a changed grant without making a payment. Swipe and Done both come through here.
    private func recheckMoney() {
        viewModel.clearAccess()
        guard !hidden, scenePhase == .active, viewModel.currentAccount else { return }
        Task { await viewModel.load() }
    }

    /// What Void asks first, at the card's button.
    private func voidQuestion(_ place: DialogPlace) -> BusinessInvoiceVoidQuestion {
        BusinessInvoiceVoidQuestion(target: $voidTarget, place: place) { id in
            Task { await viewModel.voidInvoice(id: id) }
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

    /// A link named a payment here (`?tab=money&payment=`): it opens once the server says this person may see it.
    private func openWantedPayment() {
        guard isOnScreen, !hidden, viewModel.access != nil, let wanted = BusinessPaymentWanted.shared.payment,
              wanted.businessId == viewModel.businessId.lowercased() else { return }
        BusinessPaymentWanted.shared.payment = nil
        openPaymentAction?(wanted.paymentId)
    }

    private func openSend(_ tab: BusinessSendTab) {
        sendModel = BusinessSendViewModel(businessId: viewModel.businessId, access: viewModel.access, tab: tab)
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            WideColumns {
                VStack(spacing: Spacing.s3) {
                    Shimmer(height: 132, cornerRadius: Radii.lg)
                    Shimmer(height: 110, cornerRadius: Radii.lg)
                }
                .placeColumn(.leading, order: 0)
                Shimmer(height: 110, cornerRadius: Radii.lg)
                    .padding(.top, Spacing.s3)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
            }
            .wideColumnsMargins(Spacing.s4)
            .padding(.vertical, Spacing.s4)
            .wideColumnsScreen()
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
                // On a wide window: the ways to be paid and the invoices they made in one column; this month, the payments
                // and the rest beside them. Elsewhere one column, in this order, as on a phone.
                WideColumns {
                    BusinessMoneyOverview(viewModel: viewModel) { openSend($0) }
                    if viewModel.access?.payoutsReady == false {
                        payoutsBanner
                            .padding(.top, Spacing.s3)
                            .placeColumn(.leading, order: 2, trimsTop: Spacing.s3)
                    }
                    // A section's title keeps 18 pt above it, left out where it starts its column.
                    invoicesSection
                        .placeColumn(.leading, order: 3, trimsTop: 18)
                    VStack(alignment: .leading, spacing: Spacing.s0) {
                        if viewModel.showsPayments {
                            BusinessMoneyPaymentsSection(viewModel: viewModel) { paymentTarget = MoneyPaymentTarget(id: $0) }
                        }
                        moreSection
                    }
                    .placeColumn(.trailing, order: 4, trimsTop: 18)
                }
                .padding(.top, 14)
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
            .pointerCardHover(cornerRadius: Radii.md)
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
                            voidQuestion: voidQuestion,
                            onOpenPayment: openPaymentAction
                        ) { viewModel.toast = ToastMessage(text: "Link copied.", kind: .success) }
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
                                .pointerRowHover(cornerRadius: Radii.md)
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
                        .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                    Text([
                        BusinessMoneyFormat.dateTime(payment.capturedAt),
                        BusinessMoneyFormat.payoutLabel(payment.payout),
                        payment.refundedCents > 0 && payment.payout != "refunded" ? "refunded in part" : nil
                    ].compactMap { $0 }.joined(separator: " · "))
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(WideLayout.isBigScreen ? 2 : 1)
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
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessMoney.payment.\(payment.id)")
    }
}

// MARK: - A payment a link named

/// The payment a link asked Money to open. Money takes it as soon as it is there, or at once where it is open already.
@Observable
@MainActor
final class BusinessPaymentWanted {
    static let shared = BusinessPaymentWanted()

    struct Wanted: Equatable {
        let businessId: String
        let paymentId: String
    }

    var payment: Wanted?

    private init() {}
}
