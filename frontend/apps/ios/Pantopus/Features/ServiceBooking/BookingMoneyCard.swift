//
//  BookingMoneyCard.swift
//  Pantopus
//
//  The money on a booking (business Wave C), in the server's one line: what
//  was paid and what is left. The customer pays a bill from here; the business
//  marks the visit done and collects what's left.
//

import SwiftUI

/// The customer's "Pay $60.00" for a booking that was left unpaid.
struct BookingPayNow {
    let title: String
    let isPaying: Bool
    /// Instead of the money's line, which is a step behind once the card was accepted.
    var words: String?
    let pay: @MainActor () async -> Void
}

struct BookingMoneyCard: View {
    let money: BookingMoneyDTO
    var payNow: BookingPayNow?
    /// The customer's bill to pay, opened in the invoice screen.
    var onPay: (@MainActor (String) -> Void)?

    @Environment(\.openURL) private var openURL

    var body: some View {
        if let text = payNow?.words ?? money.text {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Icon(.creditCard, size: 15, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    Text(text)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let payNow {
                    PrimaryButton(title: payNow.title, isLoading: payNow.isPaying) { await payNow.pay() }
                        .accessibilityIdentifier("bookingMoney.payNow")
                } else if let bill = money.billToPay, let onPay {
                    payButton { onPay(bill) }
                } else if onPay != nil, let link = money.payPlace {
                    payButton { openURL(link) }
                }
            }
            .quotePanel()
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("bookingMoney")
        }
    }

    private func payButton(_ pay: @escaping @MainActor () -> Void) -> some View {
        PrimaryButton(title: money.balanceText.map { "Pay \($0)" } ?? "Pay") { pay() }
            .accessibilityIdentifier("bookingMoney.pay")
    }
}

/// Under a booking in My bookings that waits to be paid: what it is, and Pay.
struct BookingPayFooter: View {
    let money: BookingMoneyDTO
    let identifier: String
    /// Pays to keep the time; nil for a bill.
    var payNow: (@MainActor () -> Void)?
    /// Opens the bill, an invoice, over the list it is in.
    var onBill: (@MainActor (String) -> Void)?

    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(spacing: 0) {
            Rectangle()
                .fill(Theme.Color.appBorder)
                .frame(height: 1)
            HStack(spacing: Spacing.s3) {
                Text(money.text ?? "To pay")
                    .scaledFont(12, weight: .semibold)
                    .foregroundStyle(Theme.Color.warning)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s0)
                Button { pay() } label: {
                    Text((payNow == nil ? money.balanceText : money.payNow).map { "Pay \($0)" } ?? "Pay")
                        .scaledFont(13, weight: .bold)
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .padding(.horizontal, Spacing.s4)
                        .frame(minHeight: 36)
                        .background(Theme.Color.primarySolid, in: Capsule())
                        .pointerLift(cornerRadius: Radii.pill)
                        .hitArea(vertical: 4)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier(identifier)
            }
            .padding(.horizontal, 13)
            .padding(.vertical, Spacing.s2)
        }
    }

    /// The invoice and a payment link both open in the app.
    private func pay() {
        if let payNow { return payNow() }
        if let bill = money.billToPay, let onBill { return onBill(bill) }
        guard let place = money.payPlace else { return }
        if CheckoutLinks.open(place) { return }
        if place.scheme == "pantopus" {
            DeepLinkRouter.shared.handle(url: place)
        } else {
            openURL(place)
        }
    }
}

/// The business's side of the same booking.
struct BookingHostMoney: View {
    let detail: BookingDetailResponse
    /// The business the signed-in person runs; a payment link is made as it.
    let businessId: String?
    /// Something changed: the booking is read again.
    let onChanged: @MainActor () async -> Void

    @State private var isWorking = false
    @State private var error: String?
    /// One id for this booking's bill, so a second tap or a lost answer is the same bill; a new one once it is sent.
    @State private var requestId = UUID().uuidString.lowercased()
    /// "Collect $160.00?": a bill goes to the customer only once the business says so, as on the web.
    @State private var asksCollect = false
    /// What is left by now, when it changed after they said yes: they are asked again, and nothing was sent.
    @State private var changedMoney: BookingMoneyDTO?
    @State private var linkForm: BusinessSendViewModel?
    /// The form that was open last: the booking is read again if it did anything.
    @State private var lastForm: BusinessSendViewModel?
    /// The bookings list this one is open beside: while the question or the form is up, the booking is in use.
    @Environment(BookingsInboxViewModel.self) private var inbox: BookingsInboxViewModel?

    private var bookingId: String {
        detail.booking.id
    }

    private var money: BookingMoneyDTO? {
        detail.money
    }

    private var actions: BookingHostActionsDTO? {
        detail.actions
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let money { BookingMoneyCard(money: money) }
            if actions?.complete == true {
                GhostButton(title: "Mark as done", isEnabled: !isWorking) {
                    await run {
                        _ = try await APIClient.shared.request(
                            ServiceBookingEndpoints.complete(bookingId: bookingId),
                            as: JSONValue.self
                        )
                    }
                }
                .accessibilityIdentifier("bookingMoney.complete")
            }
            if actions?.collectBalance == true {
                PrimaryButton(title: collectTitle, isLoading: isWorking) { asksCollect = true }
                    .accessibilityIdentifier("bookingMoney.collect")
            } else if actions?.payLink == true, let link = detail.payLink, let businessId {
                PrimaryButton(title: link.atShop ? "Show a payment code" : "Send a payment link") {
                    let form = BusinessSendViewModel.forBooking(link, guest: detail.booking, businessId: businessId)
                    lastForm = form
                    linkForm = form
                }
                .accessibilityIdentifier("bookingMoney.payLink")
            }
            if let error {
                Text(error)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("bookingMoney.error")
            }
        }
        .alert("\(collectTitle)?", isPresented: $asksCollect) {
            Button("Send the bill") { Task { await collect() } }
            Button("Not yet", role: .cancel) { leaveChanged() }
        } message: {
            Text(collectWords)
        }
        .sheet(item: $linkForm, onDismiss: linkFormClosed) { form in
            CreateBusinessInvoiceSheet(
                viewModel: form,
                onSent: { _ in linkForm = nil },
                onDismiss: { linkForm = nil }
            )
        }
        .onChange(of: asksCollect || linkForm != nil) { _, isOpen in
            if isOpen { inbox?.openedIsUsed(bookingId) }
        }
    }

    private func linkFormClosed() {
        guard let form = lastForm, form.madePayLink != nil || form.sendError != nil else { return }
        lastForm = nil
        Task { await onChanged() }
    }

    private var collectTitle: String {
        (changedMoney ?? money)?.balanceText.map { "Collect \($0)" } ?? "Collect what's left"
    }

    private var collectWords: String {
        let bill = "\(detail.booking.inviteeName ?? "The customer") gets a bill to pay by card."
        return changedMoney == nil ? bill : "What\u{2019}s left to pay just changed. Nothing was sent yet. \(bill)"
    }

    /// The bill for the sum they said yes to. Once it is sent, the next one (a later balance) is a new bill.
    private func collect() async {
        let shown = changedMoney ?? money
        var now: BookingMoneyDTO?
        let sent = await run {
            do {
                _ = try await APIClient.shared.request(
                    ServiceBookingEndpoints.collectBalance(
                        bookingId: bookingId,
                        clientRequestId: requestId,
                        expectedBalanceCents: shown?.balanceCents
                    ),
                    as: CollectBalanceResponse.self
                )
            } catch {
                now = BalanceChangedBody.money(from: error)
                throw error
            }
        }
        changedMoney = now
        if sent { requestId = UUID().uuidString.lowercased() }
        if now != nil {
            error = nil
            asksCollect = true
        }
    }

    /// "Not yet" to the new sum: the page shows it.
    private func leaveChanged() {
        guard changedMoney != nil else { return }
        Task {
            await onChanged()
            changedMoney = nil
        }
    }

    /// True once the work went through.
    @discardableResult
    private func run(_ work: () async throws -> Void) async -> Bool {
        guard !isWorking else { return false }
        isWorking = true
        error = nil
        defer { isWorking = false }
        do {
            try await work()
        } catch {
            self.error = SchedulingErrorWords.message(for: error)
            return false
        }
        await onChanged()
        return true
    }
}

extension BusinessSendViewModel {
    /// The payment link form for a booking whose guest has no account, filled in; the person still sends it.
    static func forBooking(_ link: BookingPayLinkDTO, guest: BookingDTO, businessId: String) -> BusinessSendViewModel {
        let form = BusinessSendViewModel(businessId: businessId, tab: .payLink)
        form.bookingId = link.bookingId ?? guest.id
        form.isAtShop = link.atShop
        form.lineItems = [
            InvoiceLineItemDraft(description: link.label ?? "", amount: link.amountCents.map(QuoteDraft.typed) ?? "")
        ]
        form.customerLabel = guest.inviteeName ?? ""
        form.recipientEmail = guest.inviteeEmail ?? ""
        return form
    }
}

/// `/api/scheduling` refusals say `{ error: CODE, message }`; the sentence is `message`.
enum SchedulingErrorWords {
    static func message(for error: any Error) -> String {
        guard let apiError = error as? APIError else { return "Something went wrong. Try again." }
        return SchedulingError.from(apiError).userMessage ?? "Something went wrong. Try again."
    }
}
