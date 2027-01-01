//
//  ChatMoneySheets.swift
//  Pantopus
//
//  Money from inside a conversation (money loop, December 3, 2026): a
//  business's "Send invoice" to the customer it is talking to (the existing
//  send sheet, that person chosen), the cards' Pay into the existing invoice
//  pay screen, and the cards reading their state again whenever money moves.
//  Kept out of `ChatConversationView`'s long modifier chain.
//

import SwiftUI

/// What the conversation's money sheets show.
@Observable
@MainActor
final class ChatMoneyPresenter {
    /// A business's "Send invoice": the send sheet, the customer chosen.
    var invoiceSend: BusinessSendViewModel?
    /// "Request money" or "Pay" between two people.
    var personMoney: PersonMoneyViewModel?
    /// An invoice, over the conversation.
    var invoice: InvoiceSheetItem?
    var toast: ToastMessage?
    /// The thread has been on screen before: coming back (from paying) reads the cards again.
    var hasAppeared = false
}

private struct OpenMoneyInvoiceKey: EnvironmentKey {
    static var defaultValue: (@MainActor (String) -> Void)? {
        nil
    }
}

extension EnvironmentValues {
    /// Opens the invoice pay screen in the stack the conversation lives in
    /// (Messages sets it); without it, the invoice opens over the conversation.
    var openMoneyInvoice: (@MainActor (String) -> Void)? {
        get { self[OpenMoneyInvoiceKey.self] }
        set { self[OpenMoneyInvoiceKey.self] = newValue }
    }
}

struct ChatMoneySheets: ViewModifier {
    @Bindable var presenter: ChatMoneyPresenter
    let chat: ChatConversationViewModel
    /// A sheet's "Set up payouts": leave the thread for the payouts screen.
    let onLeave: @MainActor () -> Void

    func body(content: Content) -> some View {
        content
            .sheet(item: $presenter.invoiceSend) { model in
                CreateBusinessInvoiceSheet(
                    viewModel: model,
                    onSent: { message in
                        presenter.invoiceSend = nil
                        presenter.toast = ToastMessage(text: message, kind: .success)
                        // The server writes the invoice's card into this thread.
                        Task { await chat.refresh() }
                    },
                    onDismiss: { presenter.invoiceSend = nil },
                    onOpenPayouts: {
                        let businessId = model.businessId
                        presenter.invoiceSend = nil
                        onLeave()
                        open("pantopus://businesses/\(businessId)/dashboard?tab=payments")
                    }
                )
                // A long editor: page-sized on an iPad.
                .presentationSizingPageOnIPad()
            }
            .sheet(item: $presenter.personMoney) { model in
                PersonMoneySheet(
                    viewModel: model,
                    onDone: { card, message in
                        presenter.personMoney = nil
                        presenter.toast = ToastMessage(text: message, kind: .success)
                        if let card { chat.noteMoneyCard(card) }
                        ToPayCountStore.shared.refresh()
                        Task { await chat.refresh() }
                    },
                    onClose: { presenter.personMoney = nil },
                    onSetUpPayouts: {
                        presenter.personMoney = nil
                        onLeave()
                        open("pantopus://wallet")
                    }
                )
                .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
            }
            .invoiceSheet($presenter.invoice)
            // A one-to-one chat between two people: may it offer "Request money" and "Pay"?
            .task { await chat.loadMoneyPeople() }
            .overlay(alignment: .bottom) {
                if let toast = presenter.toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s16)
                        .transition(.opacity)
                        .dismissToast(after: toast, minimum: 2) { presenter.toast = nil }
                        .accessibilityIdentifier("chatMoney.toast")
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: .moneyCardsChanged)) { _ in
                chat.refreshMoneyCards()
            }
            .onAppear {
                if presenter.hasAppeared { chat.refreshMoneyCards() }
                presenter.hasAppeared = true
            }
    }

    private func open(_ link: String) {
        guard let url = URL(string: link) else { return }
        DeepLinkRouter.shared.handle(url: url)
    }
}

extension ChatMoneyPresenter {
    /// "Request money" or "Pay" in a one-to-one chat between two people.
    func startPersonMoney(_ mode: PersonMoneyMode, chat: ChatConversationViewModel) {
        guard let people = chat.moneyPeople, let otherUserId = chat.profileUserId else { return }
        let name = people.them?.name?.trimmingCharacters(in: .whitespacesAndNewlines)
        personMoney = PersonMoneyViewModel(
            mode: mode,
            otherUserId: otherUserId,
            otherName: name?.isEmpty == false ? name ?? "" : chat.counterparty.displayName,
            people: people
        )
    }

    /// "Send invoice" in a business's chat with a customer.
    func startInvoice(businessId: String, customer: InvoiceRecipientDTO) {
        invoiceSend = BusinessSendViewModel(businessId: businessId, tab: .named, recipient: customer)
    }
}
