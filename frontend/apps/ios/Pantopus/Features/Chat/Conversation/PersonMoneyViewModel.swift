//
//  PersonMoneyViewModel.swift
//  Pantopus
//
//  Money between two people, from their one-to-one chat (money loop, step 3,
//  December 3, 2026): "Request money" (I ask you) and "Pay" (I pay you), both
//  for a named thing and by card. The server checks every rule and answers
//  every figure; this only reads what is typed, says the server's words, and
//  runs the existing card sheet for a Pay.
//    POST /api/money/requests/quote   what reaches me (the request's fee lines)
//    POST /api/money/requests         I ask you → the card
//    POST /api/money/pay              I pay you → the card sheet, then
//    POST /api/businesses/invoices/:id/confirm, GET /api/money/cards/:id
//    POST /api/money/adult-confirm    "I'm 18 or older", once
//  Mirrors Android `PersonMoneyViewModel` (same tags and states).
//

import Foundation
import Observation

public enum PersonMoneyMode: String, Sendable, Hashable, Identifiable {
    /// "Request money": I ask you.
    case request
    /// "Pay": I pay you.
    case pay

    public var id: String {
        rawValue
    }
}

@Observable
@MainActor
public final class PersonMoneyViewModel: Identifiable {
    public let id = UUID()
    public let mode: PersonMoneyMode
    public let otherUserId: String
    public let otherName: String
    public private(set) var people: MoneyPeopleDTO

    /// Dollars as typed.
    public var amountText = ""
    public var whatFor = ""
    /// "I'm 18 or older", asked once when the server has no answer yet.
    public var confirmsAdult = false

    public private(set) var quote: MoneySendQuoteDTO?
    public private(set) var isSending = false
    /// The server's sentence (or the form's), under the field it is about when it names one.
    public private(set) var error: String?
    public private(set) var errorField: String?
    /// A Pay's card sheet was closed without paying: the same payment resumes on the next try.
    public private(set) var canceledNote: String?

    private let api: APIClient
    private let checkout: CheckoutCoordinator
    private var quoteTask: Task<Void, Never>?
    /// One id per draft, so a retry (a lost answer, a second tap, a Pay
    /// resumed after the card sheet closed) is the same request. It outlives
    /// the sheet: a Pay nobody could confirm, closed to look at the chat and
    /// made again, is still that payment and never a second charge.
    private static var pending: (draft: PersonMoneyRequest, id: String)?
    /// The payment may have gone through, so nothing is claimed either way. The same words as Android's.
    private static let unconfirmedText = "We couldn't confirm this payment yet. Check the chat before paying again."

    public convenience init(mode: PersonMoneyMode, otherUserId: String, otherName: String, people: MoneyPeopleDTO) {
        self.init(mode: mode, otherUserId: otherUserId, otherName: otherName, people: people, api: .shared, checkout: CheckoutCoordinator())
    }

    init(
        mode: PersonMoneyMode,
        otherUserId: String,
        otherName: String,
        people: MoneyPeopleDTO,
        api: APIClient,
        checkout: CheckoutCoordinator
    ) {
        self.mode = mode
        self.otherUserId = otherUserId
        self.otherName = otherName
        self.people = people
        self.api = api
        self.checkout = checkout
    }

    // MARK: - What the sheet shows

    /// My payouts aren't set up: a request can't go out yet ("Set up payouts first").
    public var needsPayouts: Bool {
        // The server may answer `can_request: true` beside this refusal: the refusal wins.
        mode == .request && people.requestBlocked?.code == "PAYOUTS_NOT_READY"
    }

    /// They can't take payments yet: the server's "Sam can't take payments yet."
    public var cannotReceiveText: String? {
        guard mode == .pay, people.payBlocked?.code == "THEY_CANNOT_RECEIVE" else { return nil }
        return people.payBlocked?.error ?? "\(otherName) can't take payments yet."
    }

    /// Anything else the server refused for this pair.
    public var blockedText: String? {
        switch mode {
        case .request: people.canRequest || needsPayouts ? nil : people.requestBlocked?.error
        case .pay: people.canPay || cannotReceiveText != nil ? nil : people.payBlocked?.error
        }
    }

    public var asksAdult: Bool {
        people.me?.adultConfirmed == false
    }

    public var title: String {
        mode == .request ? "Request money" : "Pay \(otherName)"
    }

    public var buttonTitle: String {
        mode == .request ? "Send request" : "Continue to pay"
    }

    public var canSubmit: Bool {
        !isSending && !needsPayouts && cannotReceiveText == nil && blockedText == nil && (!asksAdult || confirmsAdult)
    }

    /// The typed amount, in cents; nil while it isn't a valid dollar amount.
    public var amountCents: Int? {
        BusinessMoneyFormat.cents(fromDollars: amountText.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// The payer pays what they typed and nothing more.
    public var payNote: String? {
        guard mode == .pay, let cents = amountCents, cents > 0 else { return nil }
        return "No fee is added. You pay \(BusinessMoneyFormat.money(cents))."
    }

    // MARK: - Quote (a request: what reaches me)

    public func scheduleQuote() {
        quoteTask?.cancel()
        guard mode == .request, let cents = amountCents,
              (people.limits.minCents...people.limits.maxCents).contains(cents)
        else {
            quote = nil
            return
        }
        quoteTask = Task { [weak self, api] in
            do {
                try await Task.sleep(nanoseconds: 300_000_000)
                let answer: MoneySendQuoteResponse = try await api.request(MoneyEndpoints.requestQuote(amountCents: cents))
                guard !Task.isCancelled else { return }
                self?.quote = answer.quote
            } catch {
                guard !Task.isCancelled else { return }
                self?.quote = nil
            }
        }
    }

    // MARK: - Send

    public enum Outcome: Sendable, Equatable {
        /// The request went out, or the payment went through: the chat shows the card.
        case done(card: MoneyCardDTO?, message: String)
        case stay
    }

    public func submit() async -> Outcome {
        guard canSubmit else { return .stay }
        error = nil
        errorField = nil
        canceledNote = nil
        guard let draft = validatedDraft() else { return .stay }
        isSending = true
        defer { isSending = false }
        if asksAdult {
            do {
                _ = try await api.request(MoneyEndpoints.adultConfirm(), as: JSONValue.self)
                people = await (try? api.request(MoneyEndpoints.people(userId: otherUserId), as: MoneyPeopleDTO.self)) ?? people
            } catch {
                show(error, fallback: "Couldn't confirm your age. Try again.")
                return .stay
            }
        }
        switch mode {
        case .request: return await sendRequest(draft)
        case .pay: return await pay(draft)
        }
    }

    private func validatedDraft() -> PersonMoneyRequest? {
        let what = whatFor.trimmingCharacters(in: .whitespacesAndNewlines)
        let limits = people.limits
        guard let cents = amountCents, (limits.minCents...limits.maxCents).contains(cents) else {
            error = "Choose an amount from \(BusinessMoneyFormat.money(limits.minCents)) to \(BusinessMoneyFormat.money(limits.maxCents))."
            errorField = "amount_cents"
            return nil
        }
        guard (limits.whatForMin...limits.whatForMax).contains(what.count) else {
            error = "Say what it's for (\(limits.whatForMin) to \(limits.whatForMax) characters)."
            errorField = "what_for"
            return nil
        }
        let draft = PersonMoneyRequest(toUserId: otherUserId, amountCents: cents, whatFor: what, clientRequestId: "")
        if Self.pending?.draft != draft { Self.pending = (draft, UUID().uuidString) }
        return PersonMoneyRequest(
            toUserId: otherUserId,
            amountCents: cents,
            whatFor: what,
            clientRequestId: Self.pending?.id ?? UUID().uuidString
        )
    }

    private func sendRequest(_ body: PersonMoneyRequest) async -> Outcome {
        do {
            let made: PersonRequestCreatedResponse = try await api.request(MoneyEndpoints.createRequest(body))
            Self.pending = nil
            return .done(card: made.card, message: "Request sent to \(otherName).")
        } catch {
            show(error, fallback: "Couldn't send this request. Try again.")
            return .stay
        }
    }

    private func pay(_ body: PersonMoneyRequest) async -> Outcome {
        let started: PersonPayStartResponse
        do {
            started = try await api.request(MoneyEndpoints.startPay(body))
        } catch {
            // That payment is over (it went through after all, or was closed): the next one is new.
            if ["ALREADY_PAID", "ALREADY_CLOSED"].contains(MoneyErrorBody.from(error)?.code ?? "") { Self.pending = nil }
            show(error, fallback: "Couldn't start this payment. Try again.")
            return .stay
        }
        switch await checkout.present(started.sheetParams) {
        case .paid:
            // The server marks it paid and writes the card into the chat. It
            // may refuse at this moment (a total would be passed): nothing was
            // taken then, and its sentence says so. Any other failed confirm
            // leaves the answer open (Stripe's webhook also reconciles): it
            // was paid only if the card, read once more, says so.
            var isUnheard = false
            do {
                _ = try await api.request(
                    BusinessInvoicesEndpoints.confirmInvoicePayment(id: started.invoiceId),
                    as: BusinessInvoiceResponse.self
                )
            } catch {
                if case let .refused(message) = MoneyErrorBody.confirmAnswer(for: error) {
                    self.error = message
                    return .stay
                }
                isUnheard = true
            }
            let card = await (try? api.request(MoneyEndpoints.card(invoiceId: started.invoiceId), as: MoneyCardResponse.self))?.card
            if isUnheard, card?.state != "paid" {
                error = Self.unconfirmedText
                return .stay
            }
            Self.pending = nil
            return .done(card: card, message: "You paid \(otherName).")
        case .canceled:
            canceledNote = "Payment canceled. Nothing was charged."
            return .stay
        case let .declined(message), let .failed(message):
            error = message
            return .stay
        }
    }

    private func show(_ error: any Error, fallback: String) {
        let body = MoneyErrorBody.from(error)
        self.error = MoneyErrorBody.message(for: error, fallback: fallback)
        errorField = body?.field
    }
}
