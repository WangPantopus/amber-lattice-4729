//
//  BusinessInvoicesView.swift
//  Pantopus
//
import SwiftUI

/// Invoicing surface for a single business (finance.view).
public struct BusinessInvoicesView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.isHiddenSubTab) private var hidden
    @State private var viewModel: BusinessInvoicesViewModel
    @State private var sendModel: BusinessSendViewModel?
    @State private var voidTarget: BusinessInvoiceRow?
    @State private var paymentTarget: MoneyPaymentTarget?
    /// The one open beside the list, on a big screen, and the filter it was listed under.
    @State private var opened: BusinessInvoiceRow?
    @State private var openedUnder = BusinessInvoiceFilter.all
    /// Its payment has a refund in flight: it stays open until the answer is in.
    @State private var isRefunding = false
    /// There was something to list: from then on the list keeps its place, whatever a filter finds.
    @State private var hasHadRows = false
    @State private var pageHeight: CGFloat = 0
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
        ListBesideDetail(opened: openedId, isNew: isNew) { beside in
            VStack(spacing: Spacing.s0) {
                EmbeddedTopAction(action: embeddedAction)
                    .disabled(isRefunding)
                    .accessibilityIdentifier("businessInvoices.new")
                if isNew, WideLayout.isBigScreen {
                    noteAlone
                } else {
                    list(beside: beside)
                }
            }
        } detail: { _ in
            if let opened { detail(opened).readableColumn() }
        } placeholder: {
            placeholder
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Theme.Color.appBg)
        .navigationTitle(viewModel.showsPayLinks ? "Invoices & links" : "Invoices")
        .navigationBarTitleDisplayMode(.inline)
        // Beside the list too a refund finishes before its payment can be left, as in its sheet.
        .navigationBarBackButtonHidden(isRefunding)
        .swipeBackDisabled(isRefunding)
        .toolbar {
            if viewModel.canManage {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { openSend() } label: {
                        Icon(.plus, size: 18, strokeWidth: 2.4, color: Theme.Color.business)
                    }
                    .disabled(isRefunding)
                    .accessibilityLabel("New invoice")
                    .accessibilityIdentifier("businessInvoices.new")
                }
            }
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("businessInvoices.screen")
        .task(id: isActive) {
            if isActive { await viewModel.load() }
        }
        .onChange(of: hidden || scenePhase == .background, initial: true) { _, leave in
            if leave { leaveInvoices() }
        }
        .onChange(of: viewModel.currentAccount) { _, current in if !current { leaveInvoices() } }
        .onChange(of: viewModel.canManage) { _, allowed in if !allowed { voidTarget = nil } }
        .onChange(of: viewModel.state) { _, state in follow(state) }
        .onChange(of: rows.isEmpty, initial: true) { _, isEmpty in if !isEmpty { hasHadRows = true } }
        .sheet(item: $sendModel, onDismiss: refreshAfterSheet) { model in
            CreateBusinessInvoiceSheet(
                viewModel: model,
                onSent: { message in
                    sendModel = nil
                    viewModel.didSend(message)
                },
                onDismiss: { sendModel = nil },
                onOpenPayouts: onOpenPayouts.map { open in
                    {
                        sendModel = nil
                        open()
                    }
                }
            )
        }
        .sheet(item: $paymentTarget, onDismiss: refreshAfterSheet) { target in
            BusinessPaymentDetailSheet(
                businessId: viewModel.businessId,
                paymentId: target.id,
                canRefund: viewModel.canRefund
            )
        }
        .overlay(alignment: .bottom) { actionToast }
    }
}

private extension BusinessInvoicesView {
    var isActive: Bool {
        !hidden && scenePhase == .active && viewModel.currentAccount
    }

    func leaveInvoices() {
        viewModel.leave()
        voidTarget = nil
        if !viewModel.currentAccount {
            sendModel = nil
            paymentTarget = nil
            isRefunding = false
        }
        if !isRefunding { opened = nil }
    }

    func refreshAfterSheet() {
        guard isActive else { return }
        Task { await viewModel.refresh() }
    }

    /// What Void asks first, at the card's button.
    func voidQuestion(_ place: DialogPlace) -> BusinessInvoiceVoidQuestion {
        BusinessInvoiceVoidQuestion(target: $voidTarget, place: place) { id in
            Task {
                // Not in what was read again: it has left this filter, or is on a later page. Nothing left to do with it.
                if await viewModel.voidInvoice(id: id), opened?.id == id, !isListed(id) { opened = nil }
            }
        }
    }

    /// The list's cards ask only while none is open: in a window too narrow for both, the list waits behind the opened
    /// invoice, and that one's own card asks.
    var listVoidQuestion: (@MainActor (DialogPlace) -> BusinessInvoiceVoidQuestion)? {
        guard opened == nil else { return nil }
        return { place in voidQuestion(place) }
    }

    /// Void follows the server's `finance.manage`.
    var voidAction: (@MainActor (BusinessInvoiceRow) -> Void)? {
        guard viewModel.canManage else { return nil }
        return { row in voidTarget = row }
    }

    /// A paid row opens its payment only while the server can show one.
    var openPaymentAction: (@MainActor (String) -> Void)? {
        guard viewModel.opensPayments else { return nil }
        return { paymentId in paymentTarget = MoneyPaymentTarget(id: paymentId) }
    }

    func openSend() {
        guard isActive, viewModel.canManage, !isRefunding else { return }
        sendModel = BusinessSendViewModel(businessId: viewModel.businessId, access: viewModel.access)
    }

    // MARK: - Filter chips

    var filterRail: some View {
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
                            .pointerLift(cornerRadius: Radii.pill)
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
    func list(beside: Bool) -> some View {
        ScrollView {
            VStack(spacing: Spacing.s3) {
                filterRail
                stateBody(beside: beside)
            }
            .padding(.bottom, Spacing.s10)
        }
        // Its own task: the iOS 18 SDK cancels a refresh task when the list redraws (PR 4536).
        .refreshable { await Task { await viewModel.refresh() }.value }
        .accessibilityIdentifier("businessInvoices.list")
        // Elsewhere a card opens nothing: its buttons are on it.
        .listKeys(rows, opened: opened?.id, isOn: beside) { open($0) }
        .offersKeys(create: createKey)
    }

    var createKey: AppCommandAction? {
        viewModel.canManage && !isRefunding ? AppCommandAction(title: "New Invoice") { openSend() } : nil
    }

    /// Nothing sent or paid yet, or the first read failed: there is nothing to filter or pick.
    var isNew: Bool {
        guard !hasHadRows else { return false }
        return switch viewModel.state {
        case .loading, .loaded: false
        case .empty: viewModel.filter == .all
        case .error: true
        }
    }

    /// Until the first one a big screen has the note alone, in the middle of the page.
    var noteAlone: some View {
        ScrollView {
            stateBody(beside: false)
                .centeredClearOfFold(minHeight: pageHeight)
        }
        .refreshable { await Task { await viewModel.refresh() }.value }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { pageHeight = $0 }
        .offersKeys(create: createKey)
    }

    @ViewBuilder func stateBody(beside: Bool) -> some View {
        switch viewModel.state {
        case .loading:
            loadingSkeleton
        case let .loaded(rows):
            LazyVStack(spacing: Spacing.s3) {
                ForEach(rows) { row in
                    card(row, beside: beside)
                        .listKeyHighlight(row.id)
                        .onAppear {
                            if row.id == rows.last?.id {
                                Task { await viewModel.loadMoreIfNeeded() }
                            }
                        }
                }
            }
            .padding(.horizontal, Spacing.s4)
        case .empty:
            // Beside the list it has the other side to itself (`placeholder`), unless something is still open there.
            if !beside || opened != nil { nothingYet }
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

    /// Beside the list a tap opens it, with its lines and actions; elsewhere the card has them.
    func card(_ row: BusinessInvoiceRow, beside: Bool) -> BusinessInvoiceCard {
        if beside {
            return BusinessInvoiceCard(
                row: row,
                showsPayLinks: viewModel.showsPayLinks,
                onOpen: { open(row) },
                isOpen: opened?.id == row.id
            )
        }
        return BusinessInvoiceCard(
            row: row,
            showsPayLinks: viewModel.showsPayLinks,
            showsExtras: viewModel.showsExtras,
            onVoid: voidAction,
            voidQuestion: listVoidQuestion,
            onOpenPayment: openPaymentAction
        ) { viewModel.didCopyLink() }
    }

    var nothingYet: some View {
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
    }

    var loadingSkeleton: some View {
        VStack(spacing: Spacing.s3) {
            ForEach(0..<4, id: \.self) { _ in
                Shimmer(height: 132, cornerRadius: Radii.lg)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .accessibilityIdentifier("businessInvoices.loading")
    }

    // MARK: - Action toast

    @ViewBuilder var actionToast: some View {
        switch viewModel.action {
        case let .succeeded(message):
            toast(message, background: Theme.Color.successSolid)
        case let .failed(message):
            toast(message, background: Theme.Color.errorSolid)
        case .idle, .working:
            EmptyView()
        }
    }

    func toast(_ message: String, background: Color) -> some View {
        Text(message)
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Theme.Color.appTextInverse)
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            // Across a phone; no wider than any toast on a big screen, and on one side of the Duo's fold.
            .frame(maxWidth: ToastView.maximumWidth, alignment: .leading)
            .background(background)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .besideFold()
            .padding(Spacing.s4)
            .accessibilityIdentifier("businessInvoices.actionToast")
            .onTapGesture { viewModel.clearAction() }
            .task(id: message) {
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                viewModel.clearAction()
            }
    }
}

// MARK: - Beside the list

private extension BusinessInvoicesView {
    var openedId: Binding<String?> {
        Binding(get: { opened?.id }, set: { if $0 == nil, !isRefunding { opened = nil } })
    }

    func open(_ row: BusinessInvoiceRow) {
        guard !isRefunding else { return }
        // A question left open by a card that became an opener doesn't come up at this one.
        voidTarget = nil
        opened = row
        openedUnder = viewModel.filter
    }

    var rows: [BusinessInvoiceRow] {
        if case let .loaded(rows) = viewModel.state { rows } else { [] }
    }

    func isListed(_ id: String) -> Bool {
        rows.contains { $0.id == id }
    }

    /// The list was read again: the open one shows as it is now. One another filter leaves out closes, and so does an
    /// invoice this one no longer has, once there is no later page it could be on (reading again brings the first). A
    /// payment stays, with what its refund answered, though a refund can take it out of "Paid".
    func follow(_ state: BusinessInvoicesState) {
        guard let open = opened, !isRefunding else { return }
        let listed: [BusinessInvoiceRow]
        switch state {
        case let .loaded(rows): listed = rows
        case .empty: listed = []
        case .loading: return
        case .error:
            opened = nil
            return
        }
        if let now = listed.first(where: { $0.id == open.id }) {
            opened = now
            openedUnder = viewModel.filter
        } else if openedUnder != viewModel.filter || (open.paymentId == nil && !viewModel.hasMore) {
            opened = nil
        }
    }

    /// A paid one's payment, with its refund; any other with its lines and what can be done with it.
    @ViewBuilder func detail(_ row: BusinessInvoiceRow) -> some View {
        if let paymentId = row.paymentId, viewModel.opensPayments || isRefunding {
            BusinessPaymentDetailSheet(
                businessId: viewModel.businessId,
                paymentId: paymentId,
                canRefund: viewModel.canRefund,
                isBesideList: true,
                items: row.lineItems,
                onChanged: { Task { await viewModel.refresh() } },
                onRefunding: { working in
                    isRefunding = working
                    if !working {
                        if isActive { follow(viewModel.state) } else { opened = nil }
                    }
                }
            )
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    Text("\(row.kindLabel) · \(row.recipientName)")
                        .scaledFont(22, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    BusinessInvoiceCard(
                        row: row,
                        showsPayLinks: viewModel.showsPayLinks,
                        showsExtras: viewModel.showsExtras,
                        onVoid: voidAction,
                        voidQuestion: voidQuestion,
                        onOpenPayment: nil
                    ) { viewModel.didCopyLink() }
                }
                .padding(Spacing.s4)
            }
            .accessibilityIdentifier("businessInvoices.opened")
        }
    }

    /// Beside the list while none is open.
    @ViewBuilder var placeholder: some View {
        switch viewModel.state {
        case .loaded:
            BesideListNote(
                icon: .receiptText,
                line: viewModel.showsPayLinks
                    ? "Pick an invoice, a pay-link or a payment to see it here."
                    : "Pick an invoice to see it here.",
                identifier: "businessInvoices.besidePlaceholder"
            )
        case .empty:
            nothingYet
        case .loading, .error:
            EmptyView()
        }
    }
}

#Preview("Invoices") {
    NavigationStack {
        let row = BusinessInvoiceRow(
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
        BusinessInvoicesView(viewModel: BusinessInvoicesViewModel(businessId: "biz", rows: [row]))
    }
}
