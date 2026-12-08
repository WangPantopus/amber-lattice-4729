//
//  ChatQuoteSheets.swift
//  Pantopus
//
//  A quote from inside a conversation (business Wave C): the quote sheet, the
//  whole quote, the final bill and the calendar, and what a card's buttons
//  open. Kept out of `ChatConversationView`'s long modifier chain, beside
//  `ChatMoneySheets`.
//

import EventKit
import EventKitUI
import SwiftUI

/// What the conversation's quote sheets show.
@Observable
@MainActor
final class ChatQuotePresenter {
    var detail: QuoteDetailTarget?
    var send: QuoteSendViewModel?
    var bill: QuoteBillViewModel?
    var calendar: BusinessQuoteCardDTO?
    var toast: ToastMessage?
    /// What this person may do with the business's money; read once in a business's thread.
    private(set) var access: BusinessMoneyAccessDTO?
    /// A quote typed and not sent: closing the sheet keeps it for this customer.
    @ObservationIgnored private var unsent: QuoteSendViewModel?
    /// What opens once the full quote has closed.
    @ObservationIgnored private var next: (@MainActor () -> Void)?

    /// "Send quote" shows in a business's thread for someone who may send one.
    var offersQuote: Bool {
        access?.canQuote == true
    }

    func loadAccess(businessId: String, api: APIClient = .shared) async {
        guard access == nil else { return }
        access = try? await api.request(BusinessMoneyEndpoints.money(businessId: businessId))
    }

    func startQuote(businessId: String, customer: InvoiceRecipientDTO) {
        if let unsent, unsent.customer.id == customer.id {
            send = unsent
            return
        }
        let model = QuoteSendViewModel(businessId: businessId, customer: customer, offersTax: offersTax)
        unsent = model
        send = model
    }

    func sent(_ model: QuoteSendViewModel) {
        if unsent === model { unsent = nil }
        send = nil
    }

    private var offersTax: Bool {
        access?.switches.invoiceTips == true
    }

    // MARK: - A card's buttons

    func open(_ card: BusinessQuoteCardDTO) {
        detail = QuoteDetailTarget(id: card.id)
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
        case .done:
            run(openInvoice) { await book.markDone(card, businessId: businessId) }
        case .revise:
            guard let customer = chat.businessCustomer ?? card.customerRecipient else { return }
            let offersTax = offersTax
            show {
                self.send = QuoteSendViewModel(
                    businessId: businessId, customer: customer, replacing: card, offersTax: offersTax
                )
            }
        case .bill:
            let offersTax = offersTax
            show { self.bill = QuoteBillViewModel(businessId: businessId, card: card, offersTax: offersTax) }
        case .calendar:
            show { self.calendar = card }
        case .seeNewQuote:
            guard let id = card.replacedByMessageId else { return }
            show { self.detail = QuoteDetailTarget(id: id) }
        }
    }

    /// Opens it now, or once the full quote has closed.
    private func show(_ open: @escaping @MainActor () -> Void) {
        guard detail != nil else { return open() }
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
            .sheet(item: $presenter.detail, onDismiss: { presenter.detailClosed() }, content: { target in
                QuoteDetailSheet(
                    quoteId: target.id,
                    book: chat.quotes,
                    toast: $presenter.toast,
                    onAction: { action, card in presenter.act(action, on: card, chat: chat, openInvoice: openInvoice) },
                    onClose: { presenter.detail = nil }
                )
                .id(target.id)
            })
            .sheet(item: $presenter.send) { model in
                QuoteSendSheet(
                    viewModel: model,
                    onSent: { sent in
                        presenter.sent(model)
                        if let card = sent.card { chat.quotes.note(card) }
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

/// The job in the system's event editor (no calendar access needed).
private struct QuoteCalendarEditor: UIViewControllerRepresentable {
    let card: BusinessQuoteCardDTO
    let onDone: @MainActor () -> Void

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        let store = EKEventStore()
        let event = EKEvent(eventStore: store)
        let start = QuoteTime.date(card.startAt) ?? Date()
        let other = card.isCustomer ? card.business?.displayName : card.customer?.displayName
        event.title = [card.title, other].compactMap { $0 }.joined(separator: " · ")
        event.startDate = start
        event.endDate = start.addingTimeInterval(TimeInterval((card.durationMin ?? 60) * 60))
        let controller = EKEventEditViewController()
        controller.eventStore = store
        controller.event = event
        controller.editViewDelegate = context.coordinator
        return controller
    }

    func updateUIViewController(_: EKEventEditViewController, context _: Context) {}

    func makeCoordinator() -> Coordinator {
        Coordinator(onDone: onDone)
    }

    @MainActor
    final class Coordinator: NSObject, @preconcurrency EKEventEditViewDelegate {
        let onDone: @MainActor () -> Void

        init(onDone: @escaping @MainActor () -> Void) {
            self.onDone = onDone
        }

        func eventEditViewController(_: EKEventEditViewController, didCompleteWith _: EKEventEditViewAction) {
            onDone()
        }
    }
}
