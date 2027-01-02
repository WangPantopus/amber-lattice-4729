//
//  ChatQuoteSheets.swift
//  Pantopus
//
//  A quote from inside a conversation (business Wave C): the quote sheet, the
//  whole quote, the final bill, a job's visit and the calendar, and what a
//  card's buttons open. Kept out of `ChatConversationView`'s long modifier
//  chain, beside `ChatMoneySheets`.
//

import SwiftUI

/// What the conversation's quote sheets show.
@Observable
@MainActor
final class ChatQuotePresenter {
    /// The whole quote: beside the conversation where it has room, else over it.
    var detail: QuoteDetailTarget? {
        didSet { if let detail { lastDetail = detail } }
    }

    /// What a panel or sheet that is closing still draws.
    private(set) var lastDetail: QuoteDetailTarget?
    /// The whole quote is in a panel beside the conversation: what a button opens comes over it, and it stays.
    var detailIsBeside = false
    var send: QuoteSendViewModel?
    var bill: QuoteBillViewModel?
    var visit: QuoteVisitViewModel?
    var calendar: BusinessQuoteCardDTO?
    var toast: ToastMessage?
    /// What this person may do with the business's money; read once in a business's thread.
    private(set) var access: BusinessMoneyAccessDTO?
    /// A quote typed and not sent: closing the sheet keeps it for this customer.
    @ObservationIgnored private var unsent: QuoteSendViewModel?
    /// The same for the next visit after a finished quote, kept apart from a blank one's.
    @ObservationIgnored private var unsentNext: (after: String, model: QuoteSendViewModel)?
    /// What opens once the full quote has closed.
    @ObservationIgnored private var next: (@MainActor () -> Void)?

    /// "Send quote" shows in a business's thread for someone who may send one.
    var offersQuote: Bool {
        access?.canQuote == true
    }

    /// "Send invoice" goes once the server has said this person can't send one (`can_manage`, finance). While that
    /// isn't known (the read hasn't answered, or failed) it stays, as on Android, and the server decides.
    var offersInvoice: Bool {
        access?.canManage != false
    }

    func loadAccess(businessId: String, api: APIClient = .shared) async {
        guard access == nil else { return }
        access = try? await api.request(BusinessMoneyEndpoints.money(businessId: businessId))
    }

    func startQuote(businessId: String, customer: InvoiceRecipientDTO) {
        if let unsent, unsent.customer?.id == customer.id {
            send = unsent
            return
        }
        let model = QuoteSendViewModel(businessId: businessId, customer: customer, offersTax: offersTax)
        unsent = model
        send = model
    }

    func sent(_ model: QuoteSendViewModel) {
        if unsent === model { unsent = nil }
        if unsentNext?.model === model { unsentNext = nil }
        send = nil
    }

    private var offersTax: Bool {
        access?.switches.invoiceTips == true
    }

    // MARK: - A card's buttons

    func open(_ card: BusinessQuoteCardDTO) {
        detail = QuoteDetailTarget(id: card.id)
    }

    /// A note can hold what the price leaves out: the first visit only, what's excluded, how to cancel. The card in the
    /// chat doesn't show it, so the whole quote opens, unless it stands beside the chat. So it does when it can't be read.
    func termsAreRead(_ card: BusinessQuoteCardDTO, in book: ChatQuoteBook) async -> Bool {
        if let whole = try? await book.detail(card.id) {
            if (whole.note ?? "").isEmpty || (detailIsBeside && detail?.id == card.id) { return true }
        }
        open(card)
        return false
    }

    /// A changed quote is a new one: where the old one stands beside the conversation, the new one takes its place.
    func follow(from old: BusinessQuoteCardDTO?, to new: BusinessQuoteCardDTO) {
        guard let old, detail?.id == old.id else { return }
        detail = QuoteDetailTarget(id: new.id)
    }

    /// Opens what comes after the full quote, once it has closed.
    func detailClosed() {
        let open = next
        next = nil
        open?()
    }

    func act(
        _ action: BusinessQuoteAction,
        on card: BusinessQuoteCardDTO,
        chat: ChatConversationViewModel,
        openInvoice: @escaping @MainActor (String) -> Void
    ) {
        let book = chat.quotes
        let businessId = chat.actingBusinessId ?? card.business?.id ?? ""
        switch action {
        case .accept:
            run(openInvoice) { await book.accept(card) }
        case let .decline(reason):
            run(openInvoice) { await book.decline(card, reason: reason) }
        case .withdraw:
            run(openInvoice) { await book.withdraw(card, businessId: businessId) }
        case .cancelJob:
            run(openInvoice) { await book.cancelJob(card) }
        case .bookVisit:
            show { self.visit = QuoteVisitViewModel(businessId: businessId, card: card) { book.note($0) } }
        case .done:
            run(openInvoice) { await book.markDone(card, businessId: businessId) }
        case .revise:
            write(chat.businessCustomer ?? card.customerRecipient) {
                QuoteSendViewModel(businessId: businessId, customer: $0, replacing: card, offersTax: self.offersTax)
            }
        case .bill:
            let offersTax = offersTax
            show { self.bill = QuoteBillViewModel(businessId: businessId, card: card, offersTax: offersTax) }
        case .calendar:
            show { self.calendar = card }
        case .seeNewQuote:
            showQuote(card.replacedByMessageId)
        case let .askNextVisit(words):
            // An ordinary message in this conversation: it shows there as it goes out, and can be tried again there.
            show { Task { await chat.sendRichMessage(messageText: words, messageType: "text", metadata: [:]) } }
        case let .quoteNextVisit(offer, note):
            write(chat.businessCustomer ?? card.customerRecipient) {
                self.nextVisit(businessId: businessId, customer: $0, after: card, offer: offer, note: note)
            }
        }
    }

    private func showQuote(_ id: String?) {
        guard let id else { return }
        show { self.detail = QuoteDetailTarget(id: id) }
    }

    /// Opens the quote form for this customer; nothing to open without one.
    private func write(_ customer: InvoiceRecipientDTO?, _ model: (InvoiceRecipientDTO) -> QuoteSendViewModel) {
        guard let customer else { return }
        let model = model(customer)
        show { self.send = model }
    }

    private func nextVisit(
        businessId: String, customer: InvoiceRecipientDTO, after card: BusinessQuoteCardDTO, offer: QuoteRepeatOffer, note: String
    ) -> QuoteSendViewModel {
        if let unsentNext, unsentNext.after == card.id { return unsentNext.model }
        let model = QuoteSendViewModel(businessId: businessId, customer: customer, offersTax: offersTax)
        model.startNextVisit(after: card.title, offer: offer, note: note)
        unsentNext = (card.id, model)
        return model
    }

    /// Opens it now, or once the full quote's sheet has closed.
    private func show(_ open: @escaping @MainActor () -> Void) {
        guard detail != nil, !detailIsBeside else { return open() }
        next = open
        detail = nil
    }

    private func run(
        _ openInvoice: @escaping @MainActor (String) -> Void,
        _ work: @escaping @MainActor () async -> BusinessQuoteOutcome
    ) {
        Task {
            switch await work() {
            case let .done(message): toast = ToastMessage(text: message, kind: .success)
            case let .unchanged(message): toast = ToastMessage(text: message, kind: .neutral)
            case let .failed(message): toast = ToastMessage(text: message, kind: .error)
            // The sentence stays on the card; heard once, as a toast would be.
            case let .onCard(message): AccessibilityNotification.Announcement(message).post()
            case let .openInvoice(id): show { openInvoice(id) }
            case .ignored: break
            }
        }
    }
}

private extension BusinessQuoteCardDTO {
    /// The customer, as the quote sheet names them.
    var customerRecipient: InvoiceRecipientDTO? {
        guard let id = customer?.id else { return nil }
        return InvoiceRecipientDTO(id: id, name: customer?.displayName ?? "your customer", username: "", relation: "messaged")
    }
}

struct ChatQuoteSheets: ViewModifier {
    @Bindable var presenter: ChatQuotePresenter
    let chat: ChatConversationViewModel
    /// The invoice's own pay screen, in the stack the conversation lives in.
    let openInvoice: @MainActor (String) -> Void
    /// A sheet's "Set up payouts": leave the thread for the payouts screen.
    let onLeave: @MainActor () -> Void

    func body(content: Content) -> some View {
        content
            .modifier(ChatQuoteDetail(presenter: presenter, chat: chat, openInvoice: openInvoice))
            .sheet(item: $presenter.send) { model in
                QuoteSendSheet(
                    viewModel: model,
                    onSent: { sent in
                        presenter.sent(model)
                        if let card = sent.card {
                            chat.quotes.note(card)
                            presenter.follow(from: model.replacing, to: card)
                        }
                        presenter.toast = ToastMessage(text: "Quote sent.", kind: .success)
                        // The server writes the quote's card into this thread.
                        Task { await chat.refresh() }
                    },
                    onDismiss: { presenter.send = nil },
                    onOpenPayouts: {
                        presenter.send = nil
                        openPayouts(model.businessId)
                    }
                )
            }
            .sheet(item: $presenter.bill) { model in
                QuoteBillSheet(
                    viewModel: model,
                    onSent: { card in
                        presenter.bill = nil
                        chat.quotes.note(card)
                        presenter.toast = ToastMessage(text: "Bill sent.", kind: .success)
                        Task { await chat.refresh() }
                    },
                    onDismiss: { presenter.bill = nil },
                    onOpenPayouts: {
                        presenter.bill = nil
                        openPayouts(model.businessId)
                    }
                )
            }
            .sheet(item: $presenter.visit) { model in
                QuoteVisitSheet(
                    viewModel: model,
                    onBooked: { card in
                        presenter.visit = nil
                        chat.quotes.note(card)
                        presenter.toast = ToastMessage(text: "Visit booked.", kind: .success)
                    },
                    onDismiss: { presenter.visit = nil }
                )
            }
            .sheet(item: $presenter.calendar) { card in
                QuoteCalendarEditor(card: card) { presenter.calendar = nil }
                    .ignoresSafeArea()
            }
            .task(id: chat.actingBusinessId) {
                if let businessId = chat.actingBusinessId { await presenter.loadAccess(businessId: businessId) }
            }
            .overlay(alignment: .bottom) {
                if presenter.detail == nil, let toast = presenter.toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s16)
                        .transition(.opacity)
                        .dismissToast(after: toast, minimum: 2) { presenter.toast = nil }
                        .accessibilityIdentifier("chatQuote.toast")
                }
            }
    }

    private func openPayouts(_ businessId: String) {
        onLeave()
        guard let url = URL(string: "pantopus://businesses/\(businessId)/dashboard?tab=payments") else { return }
        DeepLinkRouter.shared.handle(url: url)
    }
}

extension EnvironmentValues {
    /// The quote in the panel beside the conversation: its card there is outlined.
    @Entry var quoteOpenBeside: String?
}

/// The whole quote: a sheet over the conversation on a phone; on a big screen a panel beside it where both fit, so
/// what was said stays in view while the price is weighed, else a card or a sheet over it.
private struct ChatQuoteDetail: ViewModifier {
    @Bindable var presenter: ChatQuotePresenter
    let chat: ChatConversationViewModel
    let openInvoice: @MainActor (String) -> Void

    /// One panel beside the conversation at a time: its own details, or a quote. It makes room for the details in the
    /// same step, so they are laid out in the whole width.
    private var isPresented: Binding<Bool> {
        Binding(
            get: { presenter.detail != nil && !chat.isShowingDetails },
            set: { if !$0 { presenter.detail = nil } }
        )
    }

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content
                .panelBesideOrSheet(
                    isPresented: isPresented,
                    // With the 375 pt a conversation keeps, 725: what a 13-inch iPad has beside the quotes and the side
                    // menu.
                    idealWidth: 350,
                    onSheetDismiss: { presenter.detailClosed() },
                    panel: { inPanel in
                        if let target = presenter.lastDetail {
                            sheet(target, inPanel: inPanel)
                                .onAppear { presenter.detailIsBeside = inPanel }
                        }
                    }
                )
                .environment(\.quoteOpenBeside, presenter.detailIsBeside ? presenter.detail?.id : nil)
                .onAppear {
                    if presenter.detail == nil { presenter.detail = chat.quotes.openDetail }
                }
                .onChange(of: presenter.detail) { _, detail in
                    chat.quotes.openDetail = detail
                    if detail != nil { chat.isShowingDetails = false }
                }
                .onChange(of: chat.isShowingDetails) { _, isShowing in
                    if isShowing { presenter.detail = nil }
                }
        } else {
            content.sheet(item: $presenter.detail, onDismiss: { presenter.detailClosed() }, content: { target in
                sheet(target, inPanel: false)
            })
        }
    }

    private func sheet(_ target: QuoteDetailTarget, inPanel: Bool) -> some View {
        QuoteDetailSheet(
            quoteId: target.id,
            inPanel: inPanel,
            book: chat.quotes,
            toast: $presenter.toast,
            offersNextVisit: chat.actingBusinessId == nil ? chat.roomClosedNote == nil && !chat.isSending : presenter.offersQuote,
            onAction: { action, card in presenter.act(action, on: card, chat: chat, openInvoice: openInvoice) },
            onClose: { presenter.detail = nil }
        )
        .id(target.id)
    }
}

/// The job in the system's event editor (no calendar access needed).
private struct QuoteCalendarEditor: View {
    let card: BusinessQuoteCardDTO
    let onDone: @MainActor () -> Void

    var body: some View {
        let start = QuoteTime.date(card.startAt) ?? Date()
        let other = card.isCustomer ? card.business?.displayName : card.customer?.displayName
        CalendarEventEditor(
            title: [card.title, other].compactMap { $0 }.joined(separator: " · "),
            start: start,
            end: start.addingTimeInterval(TimeInterval((card.durationMin ?? 60) * 60)),
            onDone: onDone
        )
    }
}
