//
//  GigOfferModel.swift
//  Pantopus
//
//  An offer for discussion while it is written (`docs/product/deal-agent/06-six-screens.html`, 21): the total, the time, who does
//  and brings what, and listed extras. The server then says what it changes and comes to, and only that reading can be sent.
//  It is kept nowhere: closed, it is gone, so that it can't be sent late.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class GigOfferModel: Identifiable {
    enum About: Equatable {
        /// The discussion it goes on in.
        case talk(String)
        /// The bid it answers.
        case bid(String)
        /// A helper's first offer.
        case first
    }

    enum Page: Hashable {
        case extras, preview
    }

    let gigId: String
    let about: About
    let form: GigTalkForm
    /// "Suggest a change to Alex".
    let heading: String
    /// Under it, for a first offer.
    let line: String?
    /// What it answers: "On the table", "$85 · 10–11 AM".
    let table: DealRowDTO?
    let isPoster: Bool

    var path: [Page] = []

    var total: String {
        didSet { if total != oldValue { changed() } }
    }

    var time: DealTimeDraft {
        didSet { if time != oldValue { changed() } }
    }

    var answers: [String: String] {
        didSet { if answers != oldValue { changed() } }
    }

    var extras: [String: BidExtraDraft] {
        didSet { if extras != oldValue { changed() } }
    }

    private(set) var preview: GigTalkPreview?
    /// The terms that were read back: what is sent is what was read.
    @ObservationIgnored private var read: GigTalkTerms?
    private(set) var refusal: String?
    private(set) var needsPayouts = false
    private(set) var isLooking = false
    private(set) var isSending = false
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private var opened: GigTalkTerms?

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    init(
        gigId: String,
        about: About,
        form: GigTalkForm,
        heading: String,
        line: String? = nil,
        table: DealRowDTO? = nil,
        isPoster: Bool,
        api: APIClient = .shared
    ) {
        self.gigId = gigId
        self.about = about
        self.form = form
        self.heading = heading
        self.line = line
        self.table = table
        self.isPoster = isPoster
        self.api = api
        let terms = form.terms
        total = DealMoney.typed(cents: terms.totalCents)
        time = DealTimeDraft(terms, window: form.window, zone: form.timeZone)
        answers = Dictionary(terms.answers.map { ($0.key, $0.answer) }) { first, _ in first }
        extras = Dictionary(terms.extras.map {
            ($0.key, BidExtraDraft(quantity: $0.quantity, amount: DealMoney.typed(cents: $0.amountCents)))
        }) { first, _ in first }
        opened = self.terms
    }

    var isTouched: Bool {
        terms != opened
    }

    var totalCents: Int? {
        DealMoney.cents(typed: total)
    }

    private var chosenExtras: [GigBidScope.Extra] {
        form.extras.compactMap { option in
            guard let extra = extras[option.key], extra.quantity > 0, let cents = DealMoney.cents(typed: extra.amount) else { return nil }
            return GigBidScope.Extra(key: option.key, quantity: extra.quantity, amountCents: cents)
        }
    }

    var extrasText: String {
        chosenExtras.isEmpty ? "None" : DealMoney.text(cents: chosenExtras.map(\.amountCents).reduce(0, +))
    }

    var terms: GigTalkTerms {
        GigTalkTerms(
            scopeVersion: form.terms.scopeVersion,
            totalCents: totalCents,
            startsAt: time.starts.map(DealTimes.iso),
            endsAt: time.ends.map(DealTimes.iso),
            durationMinutes: time.starts == nil ? time.minutes : nil,
            answers: form.rows.compactMap { row in
                (answers[row.key] ?? row.choices.first?.answer).map { GigTalkTerms.Answer(key: row.key, answer: $0) }
            },
            extras: chosenExtras
        )
    }

    /// Anything changed: what was said about the last version no longer holds.
    private func changed() {
        refusal = nil
        needsPayouts = false
    }

    private var problem: String? {
        guard let totalCents, totalCents >= 100 else { return "Name a total of $1 or more." }
        guard chosenExtras.map(\.amountCents).reduce(0, +) < totalCents else {
            return "The extras are part of the total, so they have to be less than it."
        }
        return time.problem
    }

    /// "See what changes". The words when the page behind it has moved on; nil otherwise.
    func look() async -> String? {
        guard !isLooking, !isSending else { return nil }
        refusal = NetworkMonitor.shared.isOnline ? problem : DealWords.offline
        guard refusal == nil else { return nil }
        isLooking = true
        defer { isLooking = false }
        let terms = terms
        var body = GigTalkStepBody(terms: terms)
        switch about {
        case let .talk(id): body.talkId = id
        case let .bid(id): body.bidId = id
        case .first: break
        }
        do {
            let seen: GigTalkPreview = try await api.request(GigTalkEndpoints.preview(on: .gig(gigId), body: body))
            preview = seen
            read = terms
            path = [.preview]
        } catch {
            if case APIError.clientError(409, _) = error { return DealWords.words(for: error) }
            // Nothing was sent, so nothing is said of that.
            refusal = DealWords.refused(error) == nil ? "We couldn\u{2019}t check this. Try again." : DealWords.words(for: error)
        }
        return nil
    }

    /// The offer as it was read. What came of it is the opener's to handle; a refusal goes back to the form.
    func send(_ out: (GigTalkTerms) async -> GigTalkSteps.Went) async {
        guard let read, !isSending else { return }
        isSending = true
        let went = await out(read)
        isSending = false
        guard let words = went.words, !went.isStale, went.other == nil else { return }
        // What was refused is changed in the form; what may only have got lost is sent again from here.
        if went.isRefused { path = [] }
        refusal = words
        needsPayouts = went.needsPayouts
    }
}

/// A time someone picks, on the clock at the task and inside its own window.
struct DealTimeDraft: Equatable {
    var starts: Date?
    var ends: Date?
    /// How long, while no time is said.
    var minutes: Int?
    let opens: Date?
    let closes: Date?
    let zone: TimeZone
    /// How long the work takes: what was said last, also where a start near the end of the task's time leaves less.
    private var length: TimeInterval

    /// `takes`: how long an offer says it takes, in minutes, where only its time is asked for.
    init(_ terms: GigTalkTerms? = nil, takes: Int? = nil, window: GigTalkForm.Window?, zone: String?) {
        let (from, to) = (DealTimes.date(terms?.startsAt), DealTimes.date(terms?.endsAt))
        starts = from
        ends = to
        minutes = terms?.durationMinutes
        opens = DealTimes.date(window?.opensAt)
        closes = DealTimes.date(window?.closesAt)
        self.zone = zone.flatMap(TimeZone.init(identifier:)) ?? .current
        let said = from.flatMap { from in to.map { $0.timeIntervalSince(from) } }
        length = said ?? TimeInterval((terms?.durationMinutes ?? takes ?? 60) * 60)
    }

    /// The days and hours to choose from; what stands there is always among them.
    var range: ClosedRange<Date> {
        let first = max(opens ?? Date(), Date())
        let last = max(closes ?? first.addingTimeInterval(180 * 24 * 3600), first)
        return min(first, starts ?? first)...max(last, starts ?? last)
    }

    /// The task has one day: there is none to choose.
    var hasOneDay: Bool {
        guard let opens, let closes else { return false }
        return DealTimes.calendar(zone).isDate(opens, inSameDayAs: closes)
    }

    var isSaid: Bool {
        starts != nil && ends != nil
    }

    var problem: String? {
        guard let starts, let ends else { return nil }
        if ends <= starts { return "It has to end after it starts." }
        if starts <= Date() { return "That time has passed. Choose another one." }
        if let opens, let closes, starts < opens || ends > closes {
            let day = DealTimes.day(opens, zone: zone)
            return "That\u{2019}s outside the task\u{2019}s time: \(day) · \(DealTimes.range(opens, closes, zone: zone))."
        }
        return nil
    }

    mutating func propose() {
        guard !isSaid else { return }
        if let minutes { length = TimeInterval(minutes * 60) }
        let time = DealTimes.proposed(opens: opens, closes: closes, length: length)
        (starts, ends) = (time.starts, time.ends)
    }

    /// Another start, or another day, keeps how long it takes.
    mutating func start(at date: Date) {
        starts = date
        ends = min(date.addingTimeInterval(max(length, 300)), closes ?? .distantFuture)
    }

    mutating func end(at date: Date) {
        ends = date
        if let starts, date > starts { length = date.timeIntervalSince(starts) }
    }

    mutating func clear() {
        starts = nil
        ends = nil
    }
}
