//
//  ChatQuoteBook.swift
//  Pantopus
//
//  The quotes in one conversation (business Wave C): the newest card known
//  for each, and what its buttons do. A card comes with its message, from
//  `GET /api/quotes/:id` (a message that came by socket carries none), or
//  from an action's answer; the server says every state and every word.
//  Accepting a quote that asks for a deposit goes straight on to the invoice
//  payment the rest of the app uses, and the quote is accepted only once the
//  server says so. One action at a time, so a second tap does nothing.
//  Calling a job off gives its deposit back first; a refund that doesn't go
//  through leaves the job on and its sentence on the card.
//

import Foundation
import Logging
import Observation

/// A quote's card in the thread, on the business's side of it.
public struct ChatQuoteCardRow: Sendable, Hashable, Identifiable {
    /// The message's id.
    public let id: String
    public let side: ChatMessageSide
    public let card: BusinessQuoteCardDTO
    public let stamp: String?
    /// One of its buttons is going through.
    public let isBusy: Bool
    /// Calling the job off stopped at its refund: what the server said.
    var problem: QuoteRefundProblem?
}

/// A job that wasn't called off because its deposit's refund didn't go through, in the server's words: drawn under
/// the card's buttons until the next try.
public struct QuoteRefundProblem: Sendable, Hashable {
    public let message: String
    /// What "Contact Pantopus support" in `message` opens (`support_url`).
    public let supportUrl: URL?
    /// "Try again" sends the same request: the refund is only late (`refund_pending`), and is never made twice.
    public let retry: BusinessQuoteAction?
}

/// What a button on a quote does.
public enum BusinessQuoteAction: Sendable, Hashable {
    case accept
    case decline(reason: String?)
    case withdraw
    case done
    case revise
    case bill
    case calendar
    case seeNewQuote
    /// The business: a time for a job with no visit on the calendar.
    case bookVisit
    /// The customer: call off a job whose visit was unscheduled.
    case cancelJob
    /// The customer: the message that asks for another visit, after one whose quote offered repeats.
    case askNextVisit(String)
    /// The business: a new quote, from the terms of a finished one.
    case quoteNextVisit(QuoteRepeatOffer, note: String)
}

/// How an action on a quote went, for the screen to say.
enum BusinessQuoteOutcome: Equatable {
    case done(message: String)
    /// Nothing changed, and that is fine (the payment sheet was closed).
    case unchanged(message: String)
    case failed(message: String)
    /// The server's sentence is drawn on the card (a refund that didn't go through).
    case onCard(message: String)
    /// The payment has a choice of its own (a tip): its own screen takes it.
    case openInvoice(id: String)
    /// A second tap while the first is going through.
    case ignored
}

@Observable
@MainActor
final class ChatQuoteBook {
    private let api: APIClient
    private let logger = Logger(label: "app.pantopus.ios.ChatQuotes")
    /// A card changed: the thread draws its rows again.
    @ObservationIgnored var onChange: (() -> Void)?

    private var cards: [String: BusinessQuoteCardDTO] = [:]
    /// Each message's last `quote`, so a newer one replaces the known card.
    @ObservationIgnored private var embedded: [String: BusinessQuoteCardDTO] = [:]
    /// Cards being read, and those the server would not show this viewer.
    @ObservationIgnored private var reads: Set<String> = []
    @ObservationIgnored private var misses: Set<String> = []
    /// Changed again while being read: read once more after.
    @ObservationIgnored private var readsAgain: Set<String> = []
    /// Which answer each card is from, so an older one that arrives late never replaces a newer one.
    @ObservationIgnored private var lastAsk = 0
    @ObservationIgnored private var shownAsk: [String: Int] = [:]
    private(set) var busyQuoteId: String?
    /// The whole quote open from this thread on a big screen. It belongs to the thread, not to one screen of it: in
    /// Messages a fold or a narrower window rebuilds the screen, which shows it again.
    @ObservationIgnored var openDetail: QuoteDetailTarget?
    /// Per quote, a job that wasn't called off because its refund didn't go through.
    private var problems: [String: QuoteRefundProblem] = [:]

    init(api: APIClient) {
        self.api = api
    }

    // MARK: - Cards

    /// The quote a server-written message names (`metadata.kind == "quote"`).
    /// A socket copy's keys may arrive camel-cased.
    static func quoteId(of message: ChatMessageDTO) -> String? {
        guard message.messageType == "system", let meta = message.metadata?.dictValue,
              meta["kind"]?.stringValue == "quote" else { return nil }
        let id = meta["quote_id"]?.stringValue ?? meta["quoteId"]?.stringValue
        return id?.isEmpty == false ? id : nil
    }

    /// The card to draw for a message, or nil for the message's own line
    /// (not a quote, or its card isn't known yet; it is read once then).
    func card(for message: ChatMessageDTO) -> BusinessQuoteCardDTO? {
        guard let id = Self.quoteId(of: message) else { return nil }
        if let fresh = message.quote, embedded[message.id] != fresh {
            embedded[message.id] = fresh
            if shownAsk[id] == nil {
                cards[id] = fresh
            } else if cards[id] != fresh {
                // An answer about this quote is already drawn, and a message's copy can be older than it (a read
                // sent before the answer): the known card stays, and the server says which it is.
                read([id])
            }
        }
        if let known = cards[id] { return known }
        if !misses.contains(id) { read([id]) }
        return nil
    }

    func card(id: String) -> BusinessQuoteCardDTO? {
        cards[id]
    }

    func problem(for id: String) -> QuoteRefundProblem? {
        problems[id]
    }

    /// The card an action just answered.
    func note(_ card: BusinessQuoteCardDTO) {
        lastAsk += 1
        show(card, ask: lastAsk)
    }

    /// Draws a card, unless a later answer is already drawn.
    private func show(_ card: BusinessQuoteCardDTO, ask: Int) {
        guard ask >= shownAsk[card.id] ?? 0 else { return }
        shownAsk[card.id] = ask
        misses.remove(card.id)
        // A job that is no longer on, or a card that changed since (a new visit booked) or no longer offers what Try
        // again would send, has no refund left to try here: Try again never resends without asking.
        let changed = cards[card.id] != nil && cards[card.id] != card
        let stale = card.state != "accepted" || changed || !Self.offers(problems[card.id]?.retry, on: card)
        let solved = stale && problems.removeValue(forKey: card.id) != nil
        guard cards[card.id] != card || solved else { return }
        cards[card.id] = card
        onChange?()
        NotificationCenter.default.post(name: .quoteCardChanged, object: nil)
    }

    /// Whether the card still offers what a Try again would send (nothing to send: true).
    private static func offers(_ action: BusinessQuoteAction?, on card: BusinessQuoteCardDTO) -> Bool {
        switch action {
        case .withdraw: card.actions.withdraw
        case .cancelJob: card.actions.cancelJob
        default: true
        }
    }

    /// The server touched this quote's message (`message:edited`): reads its
    /// card again. False for any other message.
    func reread(_ message: ChatMessageDTO) -> Bool {
        guard let id = Self.quoteId(of: message) else { return false }
        read([id])
        return true
    }

    /// Reads the thread's newest quotes that can still change: a kept thread
    /// opened again, back on screen, or when a notice says money moved.
    func refresh(in messages: [ChatMessageDTO]) {
        let ids = messages.reversed().compactMap(Self.quoteId(of:)).filter { cards[$0]?.isSettled != true }
        read(Array(ids.prefix(5)))
    }

    private func read(_ ids: [String]) {
        readsAgain.formUnion(ids.filter { reads.contains($0) })
        let wanted = ids.filter { !reads.contains($0) }
        guard !wanted.isEmpty else { return }
        reads.formUnion(wanted)
        // Together: each answer is drawn by its own asking order (`show`), so none waits for another.
        for id in wanted {
            Task { [weak self] in
                await self?.readOne(id)
                self?.readEnded(id)
            }
        }
    }

    private func readEnded(_ id: String) {
        reads.remove(id)
        if readsAgain.remove(id) != nil { read([id]) }
    }

    /// The whole quote: every line and the note. Its card replaces the known one.
    func detail(_ id: String) async throws -> BusinessQuoteDetailResponse {
        lastAsk += 1
        let ask = lastAsk
        let answer: BusinessQuoteDetailResponse = try await api.request(BusinessQuotesEndpoints.quote(id: id))
        show(answer.card, ask: ask)
        return answer
    }

    private func readOne(_ id: String) async {
        do {
            _ = try await detail(id)
        } catch {
            // Not one of its two sides (404): the readable line stays.
            if case .notFound = error as? APIError { misses.insert(id) }
        }
    }

    // MARK: - The customer

    /// Accepts the quote at the total on the card. With a deposit, the payment sheet comes next.
    func accept(_ card: BusinessQuoteCardDTO) async -> BusinessQuoteOutcome {
        await perform(card, wants: ["accepted", "done"], saying: "Quote accepted.") {
            let answer: BusinessQuoteAcceptResponse = try await self.api.request(
                BusinessQuotesEndpoints.accept(id: card.id, expectedTotalCents: card.totalCents)
            )
            self.note(answer.card)
            guard let invoiceId = answer.pay?.invoiceId else { return .done(message: "Quote accepted.") }
            return await self.payDeposit(invoiceId: invoiceId, quoteId: card.id)
        }
    }

    func decline(_ card: BusinessQuoteCardDTO, reason: String?) async -> BusinessQuoteOutcome {
        let words = reason?.trimmingCharacters(in: .whitespacesAndNewlines)
        return await perform(card, wants: ["declined"], saying: "Quote declined.") {
            let answer: BusinessQuoteCardResponse = try await self.api.request(
                BusinessQuotesEndpoints.decline(id: card.id, reason: words?.isEmpty == false ? words : nil)
            )
            self.note(answer.card)
            return .done(message: "Quote declined.")
        }
    }

    /// The deposit is an ordinary invoice, paid as any invoice is. The quote
    /// is accepted when the server hears the payment, a moment later.
    private func payDeposit(invoiceId: String, quoteId: String) async -> BusinessQuoteOutcome {
        let payment = InvoiceDetailViewModel(invoiceId: invoiceId, api: api)
        await payment.load()
        if case let .error(message) = payment.state { return .failed(message: message) }
        await payment.payNow()
        switch payment.paymentStatus {
        case .paid, .unconfirmed:
            // Accepted only when the server has said so.
            return await isAcceptedSoon(quoteId)
                ? .done(message: "Deposit paid. Quote accepted.")
                : .unchanged(message: "Payment sent. This quote will update in a moment.")
        case .canceled:
            return .unchanged(message: "Payment canceled. Nothing was charged.")
        case let .declined(message):
            await readOne(quoteId)
            return .failed(message: message)
        case .idle, .paying:
            return .openInvoice(id: invoiceId)
        }
    }

    /// Reads the card until it says accepted, for a few seconds. The card's
    /// buttons stay off meanwhile; if it takes longer, the change arrives by itself.
    private func isAcceptedSoon(_ quoteId: String) async -> Bool {
        for seconds in [0.0, 1, 2, 3] {
            if seconds > 0 { try? await Task.sleep(for: .seconds(seconds)) }
            await readOne(quoteId)
            if let state = cards[quoteId]?.state, ["accepted", "done"].contains(state) { return true }
        }
        return false
    }

    /// Calls off a job whose visit was unscheduled: its deposit comes back in full first, with no yes from the business.
    func cancelJob(_ card: BusinessQuoteCardDTO) async -> BusinessQuoteOutcome {
        await perform(card, wants: ["withdrawn"], saying: "Job cancelled.", retry: .cancelJob) {
            let answer: BusinessQuoteCardResponse = try await self.api.request(BusinessQuotesEndpoints.cancelJob(id: card.id))
            self.note(answer.card)
            return .done(message: "Job cancelled.")
        }
    }

    // MARK: - The business

    /// Takes back a quote still out, or calls off an accepted job, giving a paid deposit back in full first.
    func withdraw(_ card: BusinessQuoteCardDTO, businessId: String) async -> BusinessQuoteOutcome {
        let message = card.state == "sent" ? "Quote withdrawn." : "Cancelled."
        let retry: BusinessQuoteAction? = card.state == "accepted" ? .withdraw : nil
        return await perform(card, wants: ["withdrawn"], saying: message, retry: retry) {
            let answer: BusinessQuoteCardResponse = try await self.api.request(
                BusinessQuotesEndpoints.withdraw(businessId: businessId, id: card.id, expectedState: card.state)
            )
            self.note(answer.card)
            return .done(message: message)
        }
    }

    func markDone(_ card: BusinessQuoteCardDTO, businessId: String) async -> BusinessQuoteOutcome {
        await perform(card, wants: ["done"], saying: "Marked as done.") {
            let answer: BusinessQuoteCardResponse = try await self.api.request(
                BusinessQuotesEndpoints.done(businessId: businessId, id: card.id)
            )
            self.note(answer.card)
            return .done(message: "Marked as done.")
        }
    }

    // MARK: - One at a time

    /// `wants` are the states it ends in and `saying` what is said then: when the answer is lost but it went through,
    /// that is what is said. `retry` is what Try again does when a refund is only late.
    private func perform(
        _ card: BusinessQuoteCardDTO,
        wants: Set<String>,
        saying done: String,
        retry: BusinessQuoteAction? = nil,
        _ work: () async throws -> BusinessQuoteOutcome
    ) async -> BusinessQuoteOutcome {
        guard busyQuoteId == nil else { return .ignored }
        busyQuoteId = card.id
        problems[card.id] = nil
        onChange?()
        defer {
            busyQuoteId = nil
            onChange?()
        }
        do {
            return try await work()
        } catch {
            logger.warning("quote action failed: \(error)")
            // It may have moved on (replaced, withdrawn, accepted elsewhere): show what it is now.
            let refusal = BusinessQuoteRefusalBody.from(error)
            if let now = refusal?.card {
                note(now)
            } else {
                await readOne(card.id)
            }
            if let state = cards[card.id]?.state, state != card.state, wants.contains(state) { return .done(message: done) }
            let message = MoneyErrorBody.message(for: error, fallback: "Couldn't change this quote. Try again.")
            // The job is still on: its sentence stays on the card, with Try again while the refund is only late.
            if let refusal, refusal.isRefundProblem {
                let again = refusal.code == "refund_pending" ? retry : nil
                problems[card.id] = QuoteRefundProblem(message: message, supportUrl: refusal.supportUrl, retry: again)
                return .onCard(message: message)
            }
            return .failed(message: message)
        }
    }
}

extension Notification.Name {
    /// A quote's card in a conversation is new or changed: the business's list of quotes beside it reads its rows again.
    static let quoteCardChanged = Notification.Name("pantopus.quotes.cardChanged")
}
