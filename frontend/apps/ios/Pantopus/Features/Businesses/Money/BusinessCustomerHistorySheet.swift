//
//  BusinessCustomerHistorySheet.swift
//  Pantopus
//
//  One person from "People you know": their dealings with the business,
//  newest first (`GET …/customers/:userId/history`), quotes included (Wave F).
//  A paid row opens its payment and refund sheet; a quote opens its chat.
//  Message, Send quote and Send invoice show by permission (Send invoice opens
//  the Send sheet with this person already picked as the named customer), and
//  the team's private tags and note sit above the history. Dollar figures show
//  only with `finance.view`.
//

import SwiftUI

@MainActor
struct BusinessCustomerHistorySheet: View {
    @State private var viewModel: BusinessCustomerHistoryViewModel
    @State private var sendModel: BusinessSendViewModel?
    @State private var quoteModel: QuoteSendViewModel?
    @State private var paymentTarget: MoneyPaymentTarget?
    @State private var toast: ToastMessage?
    /// A tag or a note typed here isn't saved yet.
    @State private var holdsTyping = false
    @Environment(\.dismiss) private var dismiss
    /// Open beside the customer list on a big screen (`ListBesideDetail`): no sheet of its own to close.
    @Environment(\.isOpenedBesideList) private var isBesideList
    private let access: BusinessMoneyAccessDTO?
    private let canEditMeta: Bool
    private let onOpenPayouts: (@MainActor () -> Void)?
    /// Opens a chat as the business (the sheet closes first); nil hides Message, Send quote and quotes' chats.
    private let onOpenChat: (@MainActor (InboxConversationDestination) -> Void)?
    private let onUpdated: @MainActor (BusinessCustomerDTO) -> Void
    private let onGone: @MainActor (String) -> Void

    init(
        businessId: String,
        customer: BusinessCustomerDTO,
        access: BusinessMoneyAccessDTO?,
        canEditMeta: Bool = false,
        onOpenPayouts: (@MainActor () -> Void)?,
        onOpenChat: (@MainActor (InboxConversationDestination) -> Void)? = nil,
        onUpdated: @escaping @MainActor (BusinessCustomerDTO) -> Void = { _ in },
        onGone: @escaping @MainActor (String) -> Void = { _ in }
    ) {
        _viewModel = State(initialValue: BusinessCustomerHistoryViewModel(businessId: businessId, customer: customer))
        self.access = access
        self.canEditMeta = canEditMeta
        self.onOpenPayouts = onOpenPayouts
        self.onOpenChat = onOpenChat
        self.onUpdated = onUpdated
        self.onGone = onGone
    }

    private var canManage: Bool {
        access?.canManage == true
    }

    /// Dollar figures: `finance.view` only.
    private var canSeeMoney: Bool {
        access?.canView == true
    }

    /// The iPad card's height for this form at the default text size.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 680

    var body: some View {
        page
            .frame(idealHeight: cardHeight)
            .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
            .accessibilityIdentifier("customerHistory.sheet")
            .task { await viewModel.load() }
            .onChange(of: viewModel.isGone) { _, gone in
                if gone { onGone(viewModel.customer.userId) }
            }
            .sheet(item: $sendModel) { model in
                CreateBusinessInvoiceSheet(
                    viewModel: model,
                    onSent: { message in
                        sendModel = nil
                        toast = ToastMessage(text: message, kind: .success)
                        Task { await viewModel.load() }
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
            .sheet(item: $quoteModel) { model in
                QuoteSendSheet(
                    viewModel: model,
                    onSent: { _ in
                        quoteModel = nil
                        toast = ToastMessage(text: "Quote sent.", kind: .success)
                        Task { await viewModel.load() }
                    },
                    onDismiss: { quoteModel = nil },
                    onOpenPayouts: {
                        quoteModel = nil
                        onOpenPayouts?()
                    }
                )
            }
            .sheet(item: $paymentTarget) { target in
                BusinessPaymentDetailSheet(
                    businessId: viewModel.businessId,
                    paymentId: target.id,
                    canRefund: canManage && access?.switches.invoiceRefunds == true
                ) { Task { await viewModel.load() } }
            }
    }

    /// As a sheet: in its own stack with the person's name and Done. Beside the list: the same page under the name,
    /// in the screen's own stack.
    @ViewBuilder private var page: some View {
        if isBesideList {
            content
        } else {
            NavigationStack {
                content
                    .navigationTitle(viewModel.customer.firstName)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button("Done") { dismiss() }
                                .accessibilityIdentifier("customerHistory.done")
                        }
                    }
                    .followsUnsavedChanges($holdsTyping)
            }
            // Done drops a note being written without asking, so Esc is Done only while nothing waits to be saved.
            .closesOnEscape("Done", enabled: !holdsTyping) { dismiss() }
            .keepsTypedWords(holdsTyping)
        }
    }

    private var content: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                if isBesideList {
                    Text(viewModel.customer.firstName)
                        .scaledFont(22, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                }
                header
                if viewModel.isGone {
                    goneNote
                } else {
                    actions
                    if isBesideList {
                        // Side by side where the page beside the list has room for both, else one under the other as in
                        // the sheet.
                        WideColumns {
                            tagsAndNote
                                .placeColumn(.leading, order: 0)
                            history
                                .padding(.top, Spacing.s4)
                                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                        }
                    } else {
                        tagsAndNote
                        history
                    }
                }
            }
            .padding(Spacing.s4)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.Color.appBg)
        .overlay(alignment: .bottom) {
            if let toast {
                ToastView(message: toast)
                    .padding(.bottom, Spacing.s8)
                    .dismissToast(after: toast, minimum: 2.5) { self.toast = nil }
            }
        }
    }
}

// MARK: - The person, the buttons and the history

extension BusinessCustomerHistorySheet {
    private var header: some View {
        let customer = viewModel.customer
        let money = canSeeMoney && customer.paidCount > 0 ? customer.paidText.map { "\($0) in all" } : nil
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(["\(customer.paidCount) paid", money].compactMap { $0 }.joined(separator: " · "))
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(spacing: Spacing.s2) {
                CustomerBadge(broughtBy: customer.broughtBy, wayIn: customer.wayIn, wayText: customer.wayText)
                if let since = BusinessMoneyFormat.shortMonth(customer.firstMet) {
                    Text("since \(since)")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("customerHistory.header")
    }

    private var tagsAndNote: some View {
        BusinessCustomerMetaEditor(viewModel: viewModel, canEdit: canEditMeta) { saved in
            onUpdated(saved)
            toast = ToastMessage(text: "Saved for your team.", kind: .success)
        }
    }

    private var goneNote: some View {
        Text("\(viewModel.customer.firstName) is no longer on your list. People can hide themselves from a business at any time.")
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("customerHistory.gone")
    }

    // MARK: - Message · Send quote · Send invoice

    @ViewBuilder private var actions: some View {
        let canQuote = access?.canQuote == true && onOpenChat != nil
        let canInvoice = canManage && viewModel.customer.canInvoice
        if onOpenChat != nil || canQuote || canInvoice {
            BizInsightsFlowRow(spacing: Spacing.s2) {
                if onOpenChat != nil {
                    BizInsightsCardButton(title: "Message", icon: .messageCircle, identifier: "customerHistory.message") {
                        Task { await openChat(roomId: nil) }
                    }
                }
                if canQuote {
                    BizInsightsCardButton(title: "Send quote", icon: .fileText, identifier: "customerHistory.sendQuote") {
                        quoteModel = QuoteSendViewModel(
                            businessId: viewModel.businessId,
                            customer: viewModel.invoiceRecipient,
                            offersTax: access?.switches.invoiceTips == true
                        )
                    }
                }
                if canInvoice {
                    BizInsightsCardButton(title: "Send invoice", icon: .receiptText, identifier: "customerHistory.sendInvoice") {
                        sendModel = BusinessSendViewModel(
                            businessId: viewModel.businessId,
                            access: access,
                            tab: .named,
                            recipient: viewModel.invoiceRecipient
                        )
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func openChat(roomId: String?) async {
        guard let onOpenChat else { return }
        switch await viewModel.chatDestination(roomId: roomId) {
        case let .success(destination):
            // Beside the list there is no sheet to close: `dismiss` there would leave the list's own screen.
            if !isBesideList { dismiss() }
            onOpenChat(destination)
        case let .failure(failure):
            if let message = failure.message { toast = ToastMessage(text: message, kind: .error) }
        }
    }

    // MARK: - History

    @ViewBuilder private var history: some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: Spacing.s2) {
                ForEach(0..<3, id: \.self) { _ in Shimmer(height: 56, cornerRadius: Radii.md) }
            }
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load their history",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.load() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
        case let .loaded(entries) where entries.isEmpty:
            CustomerNothingYet(name: viewModel.customer.firstName)
        case let .loaded(entries):
            VStack(spacing: Spacing.s0) {
                ForEach(Array(entries.enumerated()), id: \.offset) { index, entry in
                    if index > 0 {
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, Spacing.s4)
                    }
                    historyRow(entry)
                }
            }
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("customerHistory.list")
        }
    }

    @ViewBuilder
    private func historyRow(_ entry: BusinessCustomerHistoryEntryDTO) -> some View {
        let opensPayment = canSeeMoney && entry.paymentId != nil && ["paid", "refunded"].contains(entry.status ?? "")
        let opensChat = entry.kind == "quote" && entry.chatRoomId != nil && onOpenChat != nil
        let content = HStack(spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.what)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(detailLine(entry))
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: Spacing.s2)
            VStack(alignment: .trailing, spacing: Spacing.s1) {
                if canSeeMoney, let amount = entry.amountText {
                    Text(amount)
                        .scaledFont(15, weight: .semibold)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appText)
                }
                if let status = entry.status {
                    StatusChip(Self.statusLabel(status, kind: entry.kind), variant: Self.statusVariant(status, kind: entry.kind))
                }
            }
            if opensPayment || opensChat {
                Icon(.chevronRight, size: 14, color: Theme.Color.appTextMuted)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .contentShape(Rectangle())

        if opensPayment, let paymentId = entry.paymentId {
            Button { paymentTarget = MoneyPaymentTarget(id: paymentId) } label: { content.pointerRowHover() }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isButton)
                .accessibilityIdentifier("customerHistory.payment.\(paymentId)")
        } else if opensChat, let roomId = entry.chatRoomId {
            Button { Task { await openChat(roomId: roomId) } } label: { content.pointerRowHover() }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isButton)
                .accessibilityHint("Opens the quote's chat")
                .accessibilityIdentifier("customerHistory.quote.\(entry.quoteId ?? roomId)")
        } else {
            content
                .accessibilityElement(children: .combine)
        }
    }

    /// The day, and with `finance.view` any refund or tip.
    private func detailLine(_ entry: BusinessCustomerHistoryEntryDTO) -> String {
        [
            BusinessMoneyFormat.shortDay(entry.at),
            canSeeMoney && (entry.refundedCents ?? 0) > 0 ? "\(BusinessMoneyFormat.money(entry.refundedCents ?? 0)) refunded" : nil,
            canSeeMoney && (entry.tipCents ?? 0) > 0 ? "\(BusinessMoneyFormat.money(entry.tipCents ?? 0)) tip" : nil
        ].compactMap { $0 }.joined(separator: " · ")
    }

    /// A quote's statuses in words; everything else as the money screens say it.
    static func statusLabel(_ status: String, kind: String?) -> String {
        guard kind == "quote" else { return BusinessMoneyFormat.statusLabel(status) }
        switch status {
        case "requested": return "Asked"
        case "sent": return "Sent"
        case "accepted": return "Accepted"
        case "declined": return "Declined"
        case "expired": return "Expired"
        case "withdrawn", "cancelled", "canceled": return "Withdrawn"
        default: return BusinessMoneyFormat.statusLabel(status)
        }
    }

    static func statusVariant(_ status: String, kind: String?) -> StatusChipVariant {
        guard kind == "quote" else { return BusinessMoneyFormat.statusVariant(status) }
        switch status {
        case "accepted": return .success
        case "declined", "expired", "withdrawn", "cancelled", "canceled": return .neutral
        default: return .info
        }
    }
}

/// No history yet: one word under the page, or a note as wide as the column it has beside the tags.
private struct CustomerNothingYet: View {
    let name: String
    @Environment(\.wideColumnsSplit) private var hasColumn

    var body: some View {
        if hasColumn {
            EmptyBlock(icon: .receiptText, title: "Nothing yet", message: "What \(name) pays, books or asks for shows up here.")
        } else {
            Text("Nothing yet.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }
}
