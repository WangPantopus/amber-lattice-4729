//
//  BusinessInvoicesView.swift
//  Pantopus
//
//  A10.7 owner surface — "Invoices & links". Status-filter chips over a
//  paged list of invoice, pay-link and counter-payment cards (who · dates ·
//  total · kind badge · status pill · line items · platform fee), the Send
//  sheet (named invoice · pay-link · counter QR), a paid row's payment and
//  refund sheet, and a destructive Void behind a confirm. Sending, voiding
//  and refunding follow the server's `finance.manage`.
//
//  Mirrors RN `src/components/business/tabs/InvoicesTab.tsx` and Android
//  `BusinessInvoicesScreen.kt`.
//

import SwiftUI

/// Invoicing surface for a single business (finance.view).
public struct BusinessInvoicesView: View {
    @State private var viewModel: BusinessInvoicesViewModel
    @State private var sendModel: BusinessSendViewModel?
    @State private var voidTarget: BusinessInvoiceRow?
    @State private var paymentTarget: MoneyPaymentTarget?
    @State private var shareItem: MoneyShareItem?
    private let onOpenPayouts: (@MainActor () -> Void)?
    /// Drawn as Business Mode's Money · Invoices: the tab's header replaces the bar, "New invoice" stays as a row.
    private let embedded: Bool

    public init(businessId: String, embedded: Bool = false, onOpenPayouts: (@MainActor () -> Void)? = nil) {
        _viewModel = State(initialValue: BusinessInvoicesViewModel(businessId: businessId))
        self.embedded = embedded
        self.onOpenPayouts = onOpenPayouts
    }

    /// Preview / test seam.
    init(viewModel: BusinessInvoicesViewModel) {
        _viewModel = State(initialValue: viewModel)
        embedded = false
        onOpenPayouts = nil
    }

    /// The bar's + under Business Mode's header.
    private var embeddedAction: ContentDetailTopBarAction? {
        guard embedded, viewModel.canManage else { return nil }
        return ContentDetailTopBarAction(icon: .plus, accessibilityLabel: "New invoice") {
            Task { @MainActor in openSend() }
        }
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            EmbeddedTopAction(action: embeddedAction)
                .accessibilityIdentifier("businessInvoices.new")
            content
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Theme.Color.appBg)
        .navigationTitle(viewModel.showsPayLinks ? "Invoices & links" : "Invoices")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if viewModel.canManage {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { openSend() } label: {
                        Icon(.plus, size: 18, strokeWidth: 2.4, color: Theme.Color.business)
                    }
                    .accessibilityLabel("New invoice")
                    .accessibilityIdentifier("businessInvoices.new")
                }
            }
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("businessInvoices.screen")
        .task { await viewModel.load() }
        // Its own task: the iOS 18 SDK cancels a refresh task when the list redraws (PR 4536).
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
                onOpenPayouts: onOpenPayouts.map { open in
                    {
                        sendModel = nil
                        open()
                    }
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
            voidTarget?.voidWords.title ?? "Void invoice?",
            isPresented: voidBinding,
            titleVisibility: .visible,
            presenting: voidTarget
        ) { row in
            Button(row.voidWords.confirm, role: .destructive) {
                let id = row.id
                voidTarget = nil
                Task { await viewModel.voidInvoice(id: id) }
            }
            .accessibilityIdentifier("businessInvoices_voidConfirm")
            Button(row.voidWords.keep, role: .cancel) { voidTarget = nil }
        } message: { row in
            Text(row.voidWords.message)
        }
        .overlay(alignment: .bottom) { actionToast }
    }

    private var voidBinding: Binding<Bool> {
        Binding(
            get: { voidTarget != nil },
            set: { if !$0 { voidTarget = nil } }
        )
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

    private func openSend() {
        sendModel = BusinessSendViewModel(businessId: viewModel.businessId, access: viewModel.access)
    }

    // MARK: - Filter chips

    private var filterRail: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(BusinessInvoiceFilter.allCases) { option in
                    Button { viewModel.filter = option } label: {
                        Text(option.label)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(
                                viewModel.filter == option
                                    ? Theme.Color.appTextInverse
                                    : Theme.Color.appTextSecondary
                            )
                            .padding(.horizontal, Spacing.s3)
                            .padding(.vertical, 6)
                            .background(
                                viewModel.filter == option
                                    ? Theme.Color.business
                                    : Theme.Color.appSurface
                            )
                            .clipShape(Capsule())
                            .overlay(
                                Capsule().stroke(
                                    viewModel.filter == option ? Color.clear : Theme.Color.appBorder,
                                    lineWidth: 1
                                )
                            )
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("businessInvoices.filter.\(option.rawValue)")
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
        }
        .background(Theme.Color.appBg)
    }

    // MARK: - States

    /// The chips and every state sit in one vertical scroll view, so the chips scroll with the list. Pinned above the
    /// list in a horizontal scroll view of their own they were the first scroll view under the navigation bar and
    /// were laid out (the accessibility tree lists them) but never painted on iOS 26.
    private var content: some View {
        ScrollView {
            VStack(spacing: Spacing.s3) {
                filterRail
                stateBody
            }
            .padding(.bottom, Spacing.s10)
        }
        .accessibilityIdentifier("businessInvoices.list")
    }

    @ViewBuilder private var stateBody: some View {
        switch viewModel.state {
        case .loading:
            loadingSkeleton
        case let .loaded(rows):
            LazyVStack(spacing: Spacing.s3) {
                ForEach(rows) { row in
                    BusinessInvoiceCard(
                        row: row,
                        showsPayLinks: viewModel.showsPayLinks,
                        showsExtras: viewModel.showsExtras,
                        onVoid: voidAction,
                        onOpenPayment: openPaymentAction,
                        onCopied: { viewModel.didCopyLink() },
                        onShare: { shareItem = $0 }
                    )
                    .onAppear {
                        if row.id == rows.last?.id {
                            Task { await viewModel.loadMoreIfNeeded() }
                        }
                    }
                }
            }
            .padding(.horizontal, Spacing.s4)
        case .empty:
            EmptyState(
                icon: .receiptText,
                headline: viewModel.filter == .all
                    ? "No invoices yet"
                    : "No \(viewModel.filter.label.lowercased()) invoices",
                subcopy: viewModel.showsPayLinks
                    ? "Send an invoice or a pay-link to get paid for your work."
                    : "Create an invoice to bill a customer after service delivery.",
                cta: viewModel.canManage
                    ? EmptyState.CTA(title: "New invoice") { await MainActor.run { openSend() } }
                    : nil,
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .accessibilityIdentifier("businessInvoices.empty")
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load invoices",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.refresh() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .accessibilityIdentifier("businessInvoices.error")
        }
    }

    private var loadingSkeleton: some View {
        VStack(spacing: Spacing.s3) {
            ForEach(0..<4, id: \.self) { _ in
                Shimmer(height: 132, cornerRadius: Radii.lg)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .accessibilityIdentifier("businessInvoices.loading")
    }

    // MARK: - Action toast

    @ViewBuilder private var actionToast: some View {
        switch viewModel.action {
        case let .succeeded(message):
            toast(message, background: Theme.Color.successSolid)
        case let .failed(message):
            toast(message, background: Theme.Color.errorSolid)
        case .idle, .working:
            EmptyView()
        }
    }

    private func toast(_ message: String, background: Color) -> some View {
        Text(message)
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Theme.Color.appTextInverse)
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(background)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .padding(Spacing.s4)
            .accessibilityIdentifier("businessInvoices.actionToast")
            .onTapGesture { viewModel.clearAction() }
            .task(id: message) {
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                viewModel.clearAction()
            }
    }
}

#Preview("Invoices") {
    NavigationStack {
        BusinessInvoicesView(
            viewModel: BusinessInvoicesViewModel(
                businessId: "biz",
                rows: [
                    BusinessInvoiceRow(
                        id: "1",
                        recipientName: "Jamal T.",
                        createdLabel: "Mar 4, 2026",
                        dueLabel: "Due Mar 18, 2026",
                        totalLabel: "$180.00",
                        feeLabel: "$9.00",
                        status: "sent",
                        memo: "Deep clean, 2 bedrooms",
                        lineItems: [
                            BusinessInvoiceRow.LineItem(id: 0, title: "Deep clean ×2", amountLabel: "$180.00")
                        ],
                        canVoid: true
                    )
                ]
            )
        )
    }
}
