//
//  BookAgainModel.swift
//  Pantopus
//
//  The form that asks a helper a person already had for one new visit, in private. It starts from the finished task and holds
//  what the person changed until it was sent.
//

import Foundation
import Observation

@Observable
@MainActor
final class BookAgainModel {
    enum Stage: Equatable {
        case reading, ready, gone
        case unread(String)
    }

    let gigId: String
    private(set) var stage = Stage.reading
    private(set) var page: BookAgainPage?
    private(set) var refusal: String?
    /// It didn't go because of the card: another one is chosen next.
    private(set) var wantsCard = false
    private(set) var isSending = false
    var title = ""
    var words = ""
    /// Nobody guesses a day: it is chosen here.
    var start: Date?
    var minutes = 60
    /// In dollars, as typed. Nothing is asked about it until a visit can have a price.
    var price = ""
    /// Nil: their default one.
    private(set) var cardId: String?
    var note = ""
    @ObservationIgnored private var firstPrice = ""
    @ObservationIgnored private var reads = 0
    @ObservationIgnored private var sent: VisitAskBody?
    @ObservationIgnored private let session = AuthManager.shared.requestSessionGeneration
    @ObservationIgnored private let api: APIClient

    init(gigId: String, api: APIClient = .shared) {
        self.gigId = gigId
        self.api = api
    }

    /// Another account signed in, or this one signed out: nothing read for the one before is shown or sent.
    private var isCurrent: Bool {
        session == AuthManager.shared.requestSessionGeneration
    }

    var name: String {
        page?.helper?.name ?? "your helper"
    }

    var zone: TimeZone {
        VisitWords.zone(page?.timeZone)
    }

    var isTouched: Bool {
        guard let from = page?.startFrom else { return false }
        return start != nil || !note.isEmpty || title != from.title || words != (from.description ?? "") || price != firstPrice
    }

    /// What a new public task doesn't take along.
    var hasPriceOrNote: Bool {
        !Self.trimmed(note).isEmpty || price != firstPrice
    }

    /// The work as it stands here, for a new public task.
    var publicTask: PublicTaskStart {
        PublicTaskStart(
            title: title,
            words: words,
            category: page?.startFrom.category,
            includes: page?.startFrom.includes,
            minutes: minutes,
            start: start
        )
    }

    /// What is still missing, said under the button.
    var missing: String? {
        missingWork ?? missingMoney
    }

    private var missingWork: String? {
        if Self.trimmed(title).count < 5 { return "Say what the work is, in 5 letters or more." }
        if page?.startFrom.description != nil || !words.isEmpty, Self.trimmed(words).count < 10 {
            return "Describe the work in a few more words."
        }
        guard let start else { return "Choose a day and time." }
        return start <= Date() ? "Choose a time that is still ahead." : nil
    }

    // MARK: The money

    private var missingMoney: String? {
        guard let amount else { return VisitMoneyWords.enterPrice }
        guard amount > 0 else { return nil }
        guard let card else { return VisitMoneyWords.chooseCard }
        return terms.map { VisitMoneyWords.lasts(card, for: $0) } == false ? VisitMoneyWords.endsFirst : nil
    }

    var canHavePrice: Bool {
        page?.paid.allowed == true
    }

    /// 0 for a free visit; nil for what is no price.
    var amount: Double? {
        canHavePrice ? VisitMoneyWords.amount(typed: price) : 0
    }

    /// The cards that are still good, the default one first.
    private var cards: [VisitCard] {
        (page?.paid.cards ?? []).filter { $0.expired != true }
    }

    /// What the money is held on.
    var card: VisitCard? {
        guard let cardId else { return cards.first }
        return cards.first { $0.id == cardId }
    }

    /// A price needs a card, and there is none that can be used: that comes before everything else.
    var needsCard: Bool {
        canHavePrice && cards.isEmpty
    }

    /// The one they had, where all of them have expired.
    var expiredCard: VisitCard? {
        needsCard ? page?.paid.cards?.first : nil
    }

    /// What the price comes to, once the server said it of this very price.
    var sums: VisitSums? {
        guard let amount, amount > 0, page?.sums?.total == amount else { return nil }
        return page?.sums
    }

    /// The visit as it is filled in, once a day is chosen.
    var terms: VisitTerms? {
        start.map { VisitTerms(start: DealTimes.iso($0), minutes: minutes, price: amount ?? 0) }
    }

    /// Chosen or just added: what the page knows of it is read where it doesn't know it yet.
    func choose(_ id: String) async {
        cardId = id
        forgetRefusal()
        if card == nil { await read() }
    }

    func forgetRefusal() {
        refusal = nil
        wantsCard = false
    }

    /// The sums of another price, a moment after the last key.
    func readSums() async {
        guard let amount, amount > 0, sums == nil else { return }
        try? await Task.sleep(for: .milliseconds(500))
        if !Task.isCancelled { await read() }
    }

    func range(now: Date = Date()) -> ClosedRange<Date> {
        var last = now.addingTimeInterval(Double(page?.rules.furthestDays ?? 180) * 86400)
        // No day is offered that the card won't last for.
        if (amount ?? 0) > 0, let good = DealTimes.date(card?.goodUntil) {
            last = max(now, min(last, good.addingTimeInterval(Double(-minutes) * 60)))
        }
        return min(now, start ?? now)...max(last, start ?? last)
    }

    /// Tomorrow at 9, by the clock where the visit is, for who opens the row.
    func proposeStart() {
        guard start == nil else { return }
        let calendar = DealTimes.calendar(zone)
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: Date())) ?? Date()
        start = calendar.date(bySettingHour: 9, minute: 0, second: 0, of: tomorrow) ?? tomorrow
    }

    func read() async {
        if page == nil { stage = .reading }
        reads += 1
        let mine = reads
        let asked = canHavePrice ? amount : nil
        do {
            let read: BookAgainPage = try await api.request(VisitRequestEndpoints.page(gigId: gigId, price: asked))
            guard isCurrent else { return retire() }
            // Another price was typed meanwhile, or another card added.
            guard mine == reads else { return }
            if page == nil {
                title = read.startFrom.title
                words = read.startFrom.description ?? ""
                let rules = read.rules
                minutes = min(max(read.startFrom.minutes ?? 60, rules.shortestMinutes), rules.longestMinutes)
                firstPrice = VisitMoneyWords.typed(read.startFrom.price ?? 0)
                price = firstPrice
            }
            page = read
            stage = .ready
        } catch {
            guard isCurrent else { return retire() }
            guard mine == reads else { return }
            // Closed meanwhile; words that were typed stay through a failed read.
            if case APIError.notFound = error {
                stage = .gone
            } else if page == nil {
                stage = .unread(DealWords.reading(error))
            }
        }
    }

    /// The request as it stands once it was sent, or the one that waited already; nil where it wasn't.
    func send() async -> String? {
        guard !isSending, missing == nil, let start, let amount, isCurrent else { return nil }
        isSending = true
        forgetRefusal()
        defer { isSending = false }
        let text = Self.trimmed(words)
        let extra = Self.trimmed(note)
        var body = VisitAskBody(
            requestId: "",
            start: DealTimes.iso(start),
            minutes: minutes,
            price: amount,
            title: Self.trimmed(title),
            description: text.isEmpty ? nil : text,
            note: extra.isEmpty ? nil : extra,
            cardId: amount > 0 ? card?.id : nil
        )
        // The same form again after a lost answer is the same request; a changed one is another.
        body.requestId = sent?.requestId ?? ""
        if body != sent { body.requestId = UUID().uuidString.lowercased() }
        sent = body
        do {
            let reply = try await GigAdultAsk.send(
                VisitRequestEndpoints.ask(gigId: gigId, body: body), api: api, as: VisitRequestReply.self
            )
            guard isCurrent else {
                retire()
                return nil
            }
            return reply.request.id
        } catch {
            guard isCurrent else {
                retire()
                return nil
            }
            if DealWords.code(of: error) == "ALREADY_ASKED", let waiting = Self.waiting(error) { return waiting }
            refusal = VisitWords.refusal(error)
            if case APIError.notFound = error { stage = .gone }
            wantsCard = VisitMoneyWords.isAboutCard(DealWords.code(of: error))
            if wantsCard || DealWords.code(of: error) == "UNAVAILABLE" { await read() }
            return nil
        }
    }

    private func retire() {
        page = nil
        title = ""
        words = ""
        note = ""
        price = ""
        cardId = nil
        start = nil
        stage = .gone
    }

    private static func waiting(_ error: any Error) -> String? {
        guard case let APIError.clientError(_, body) = error, let data = body?.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return json["request_id"] as? String
    }

    private static func trimmed(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
