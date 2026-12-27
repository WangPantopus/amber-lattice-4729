//
//  BidFormModel.swift
//  Pantopus
//
//  A bid with answers (`docs/product/deal-agent/02-pilot-contract.md`, sections 4 and 5): when the helper comes, the whole
//  price, whether each thing the poster asked for is part of it, paid extras inside that price, and a note. The server
//  then says what they would take home, and only after that is it sent. A yes to a set price answers the same rows.
//

import Observation
import SwiftUI

/// Which task's bid form opens, and how its price works.
struct BidFormTarget: Identifiable, Equatable {
    enum Kind: Equatable {
        /// The helper names the price.
        case bid
        /// "I'll do it for $40".
        case yes
        /// The one other price a helper may suggest on a set price, with a reason.
        case suggest
    }

    let gigId: String
    var kind = Kind.bid
    /// The task as it stood on the page that opened the form (`read_key`). It stays, also when the task changes behind it.
    var readKey: String?

    var id: String {
        "\(gigId)|\(kind)"
    }
}

@Observable
@MainActor
final class BidFormModel {
    enum Stage: Equatable {
        case reading, ready, unread(String)
    }

    enum Page: Hashable {
        case requirement(String)
        case extras
        case review
        case trip
    }

    let target: BidFormTarget
    private(set) var stage = Stage.reading
    private(set) var gig: GigDTO?
    /// The helper's own bid, when they have one on this task.
    private(set) var bid: BidDTO?
    private(set) var extraOptions: [GigExtraOption] = []
    /// What the poster sees where the helper leaves something out, by its row.
    private(set) var excludedLines: [String: String] = [:]

    var path: [Page] = []

    var total = "" {
        didSet { if total != oldValue { changed() } }
    }

    var starts: Date? {
        didSet { if starts != oldValue { changed() } }
    }

    var ends: Date? {
        didSet { if ends != oldValue { changed() } }
    }

    var answers: [String: GigScopeAnswer] = [:] {
        didSet { if answers != oldValue { changed() } }
    }

    var extras: [String: BidExtraDraft] = [:] {
        didSet { if extras != oldValue { changed() } }
    }

    var note = "" {
        didSet { if note != oldValue { changed() } }
    }

    var opensTime = false

    /// "The task changed. Check what it includes now."
    private(set) var taskChanged: String?
    private(set) var timeProblem: String?
    private(set) var refusal: String?
    /// The server's no to sending it, where it was a clear one.
    private(set) var refused: DealWords.Refused?
    private(set) var needsPayouts = false
    private(set) var preview: GigBidPreviewResponse?
    private(set) var isLooking = false
    private(set) var isSending = false
    @ObservationIgnored private var opened: BidDraft?
    @ObservationIgnored private var trip: GigBidTrip?
    @ObservationIgnored private let api: APIClient

    init(target: BidFormTarget, api: APIClient = .shared) {
        self.target = target
        self.api = api
    }

    // MARK: Reading

    func read() async {
        guard stage != .ready else { return }
        stage = .reading
        do {
            try await readTask()
            fill()
            stage = .ready
        } catch {
            guard !Task.isCancelled else { return }
            stage = .unread(DealWords.reading(error))
        }
    }

    private func readTask() async throws {
        async let detail: GigDetailResponse = api.request(GigsEndpoints.detail(id: target.gigId))
        async let mine: GigMyBidResponse = api.request(GigViewerBidEndpoints.myBid(gigId: target.gigId))
        let gig = try await detail.gig
        bid = try await mine.bid
        self.gig = gig
        if let category = gig.category {
            // Its extras are part of the bid: without them an edit would take them out.
            let list: GigRequirementsResponse = try await api.request(GigScopeEndpoints.requirements(category: category))
            extraOptions = list.extras
            let said = list.items.compactMap { item in item.excludedLine.map { (item.key, $0) } }
            excludedLines = Dictionary(said) { first, _ in first }
        }
    }

    /// From the bid that is waiting, else from the draft on this phone, else empty: nothing is answered for the helper.
    private func fill() {
        let live = isEditing ? bid : nil
        // A draft of the bid as it was before it changed is no longer one of it.
        let kept = BidDraftStore.draft(for: target.gigId).flatMap { $0.bidUpdatedAt == live?.updatedAt ? $0 : nil }
        if let live, kept == nil {
            total = DealMoney.typed(cents: live.bidAmount.map { Int(($0 * 100).rounded()) })
            starts = DealTimes.date(live.startsAt)
            ends = DealTimes.date(live.endsAt)
            note = live.message ?? ""
            answers = keep(Dictionary((live.scope?.answers ?? []).map { ($0.key, $0.answer) }) { first, _ in first })
            extras = Dictionary((live.scope?.extras ?? []).map {
                ($0.key, BidExtraDraft(quantity: $0.quantity, amount: DealMoney.typed(cents: $0.amountCents)))
            }) { first, _ in first }
        } else if let kept {
            total = kept.total
            starts = DealTimes.date(kept.startsAt)
            ends = DealTimes.date(kept.endsAt)
            note = kept.note
            answers = keep(kept.answers)
            extras = kept.extras
        }
        if let price = gig?.price, target.kind == .yes { total = DealMoney.typed(cents: Int((price * 100).rounded())) }
        // A time that has passed can't be sent again.
        if let starts, starts <= Date() {
            self.starts = nil
            ends = nil
        }
        if live?.scopeOutdated == true { taskChanged = "The task changed. Check your \(noun)." }
        opened = draft
        changed()
    }

    /// Answers for what the task still asks.
    private func keep(_ given: [String: GigScopeAnswer]) -> [String: GigScopeAnswer] {
        let asked = Set(rows.map(\.key))
        return given.filter { asked.contains($0.key) }
    }

    // MARK: What is on the form

    var isTouched: Bool {
        stage == .ready && opened != nil && draft != opened
    }

    /// Anything changed: what was said about the last version no longer holds.
    private func changed() {
        preview = nil
        refusal = nil
        timeProblem = nil
        needsPayouts = false
    }

    // MARK: Taking home

    /// "Review $85 bid": what the helper would take home. Nothing is stored and nobody is told.
    func review() async {
        guard canReview else { return }
        if await look(with: trip) { path.append(.review) }
    }

    /// "Use for this bid": the same bid with the helper's own numbers for the trip.
    func use(_ trip: GigBidTrip) async {
        if await look(with: trip) {
            self.trip = trip
            path.removeAll { $0 == .trip }
        }
    }

    private func look(with trip: GigBidTrip?) async -> Bool {
        guard let totalCents, !isLooking else { return false }
        guard NetworkMonitor.shared.isOnline else {
            refusal = DealWords.offline
            return false
        }
        isLooking = true
        refusal = nil
        refused = nil
        defer { isLooking = false }
        do {
            let answer: GigBidPreviewResponse = try await api.request(GigScopeEndpoints.bidPreview(
                gigId: target.gigId,
                body: GigBidPreviewBody(
                    bidAmount: Double(totalCents) / 100,
                    startsAt: starts.map(DealTimes.iso),
                    endsAt: ends.map(DealTimes.iso),
                    scope: scope,
                    trip: trip
                )
            ))
            refusal = nil
            timeProblem = nil
            preview = answer
            return true
        } catch {
            await handle(error)
            return false
        }
    }

    // MARK: Sending

    /// True once the server has it.
    func send() async -> Bool {
        guard let totalCents, !isSending else { return false }
        guard NetworkMonitor.shared.isOnline else {
            refusal = DealWords.offline
            return false
        }
        isSending = true
        refusal = nil
        refused = nil
        defer { isSending = false }
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let body = PlaceBidBody(
            bidAmount: Double(totalCents) / 100,
            message: words.isEmpty ? nil : words,
            atPostedPrice: target.kind == .yes ? true : nil,
            startsAt: starts.map(DealTimes.iso),
            endsAt: ends.map(DealTimes.iso),
            scope: scope,
            readKey: target.readKey
        )
        let before = bid?.updatedAt
        do {
            if isEditing, let bidId = bid?.id {
                let _: PlaceBidResponse = try await api.request(GigsEndpoints.updateBid(gigId: target.gigId, bidId: bidId, body: body))
            } else {
                let _: PlaceBidResponse = try await GigAdultAsk.send(GigsEndpoints.placeBid(gigId: target.gigId, body: body), api: api)
            }
        } catch {
            // The answer got lost on the way: whether it was sent is looked up, never guessed.
            let isSent = Self.mayHaveArrived(error) ? await isThere(totalCents, changedSince: before) : false
            guard isSent else {
                refused = DealWords.refused(error)
                await handle(error)
                return false
            }
        }
        BidDraftStore.remove(for: target.gigId)
        opened = draft
        return true
    }

    private static func mayHaveArrived(_ error: any Error) -> Bool {
        switch error as? APIError {
        case let .transport(underlying): !DealWords.isOffline(underlying)
        case .server, .retriesExhausted, .decoding, .invalidResponse: true
        default: false
        }
    }

    private func isThere(_ cents: Int, changedSince before: String?) async -> Bool {
        guard let mine: GigMyBidResponse = try? await api.request(GigViewerBidEndpoints.myBid(gigId: target.gigId)),
              let found = mine.bid, found.status == "pending", let amount = found.bidAmount else { return false }
        return Int((amount * 100).rounded()) == cents && found.updatedAt != before
    }

    /// The task and the bid as they are now. False when they couldn't be read.
    private func rereads() async -> Bool {
        do {
            try await readTask()
            return true
        } catch {
            return false
        }
    }

    private func handle(_ error: any Error) async {
        let code = DealWords.code(of: error)
        switch code {
        case "SCOPE_CHANGED":
            // The task is read again; what was answered for the rows that are still there stays.
            let given = answers
            if await rereads() {
                answers = keep(given)
                path = []
            }
            taskChanged = DealWords.words(for: error)
        case "TIME_OUTSIDE_TASK", "TIME_INVALID":
            // The poster may have moved the task: its window is read again, and a time outside it is proposed anew.
            let given = answers
            if await rereads() {
                answers = keep(given)
                if let window, let from = starts, let to = ends, from < window.lowerBound || to > window.upperBound {
                    clearTime()
                    proposeTime()
                }
            }
            path = []
            opensTime = true
            timeProblem = DealWords.words(for: error)
        case "PRICE_CHANGED":
            // "The price is now $45. Check it before you say yes."
            if await rereads(), let price = gig?.price { total = DealMoney.typed(cents: Int((price * 100).rounded())) }
            path = []
            refusal = DealWords.words(for: error)
        case "payout_onboarding_required":
            needsPayouts = true
            refusal = DealWords.words(for: error)
        default:
            if case APIError.notFound = error { await GigScopeFlags.shared.recheck() }
            refusal = DealWords.words(for: error)
        }
    }

    // MARK: Draft

    func saveDraft() {
        BidDraftStore.keep(draft, for: target.gigId)
    }
}
