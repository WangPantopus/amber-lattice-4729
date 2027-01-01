//
//  ItemGoalReader.swift
//  Pantopus
//
//  Reads a buyer's or a seller's terms back while they are written, and turns on exactly what was read
//  (`docs/product/deal-agent/07-items-contract.md`, sections 7 and 8). With other terms Pantopus may do other things, so the button
//  waits until what stands on the screen has been read.
//

import Observation
import SwiftUI

/// A buyer's or a seller's terms, for what their sheet shows of them.
protocol ItemGoalTerms: Codable, Sendable, Hashable {
    /// Without the offers that have no row under the level that is chosen; `came`: those it opened with stay as they were.
    func shown(came: Self?) -> Self
}

extension BuyerTerms: ItemGoalTerms {
    func shown(came: BuyerTerms?) -> BuyerTerms {
        guard level == DealLevel.assist.rawValue else { return self }
        let came = came?.level == level ? came : nil
        var terms = self
        (terms.targetCents, terms.lastCents, terms.sameDayCents) = (came?.targetCents, came?.lastCents, came?.sameDayCents)
        return terms
    }
}

extension SellerTerms: ItemGoalTerms {
    func shown(came: SellerTerms?) -> SellerTerms {
        var terms = self
        if level == DealLevel.assist.rawValue {
            let came = came?.level == level ? came : nil
            (terms.targetCents, terms.lastCents) = (came?.targetCents, came?.lastCents)
        } else if level == DealLevel.handle.rawValue, targetCents == nil {
            // "Handle everything" has the last offer beside a first one only.
            terms.lastCents = nil
        }
        return terms
    }
}

@Observable
@MainActor
final class ItemGoalReader<Terms: ItemGoalTerms> {
    typealias Seen = DealPreviewResponse<Terms>
    typealias Subject = DealPreviewBody<Terms>.Subject

    /// The last answer, also while a newer one is on its way.
    private(set) var seen: Seen?
    private(set) var refusal: String?
    /// As much runs as may run at a time.
    private(set) var isFull = false
    /// The one they have already with the same terms.
    private(set) var existing: String?
    /// Changed or paused elsewhere: what it says now has to be read before anything is saved over it.
    private(set) var isStale = false
    private(set) var isSaving = false
    /// The one being changed, as it was read.
    var rule: (id: String, revision: Int)?
    var subject: Subject?
    /// What the sheet opened with.
    @ObservationIgnored var came: Terms?
    /// What a request in words filled in, for the first reading.
    @ObservationIgnored var said: [String]?
    /// "Our home's" or "Just mine", once it was tapped: the server reads it back like any other change.
    var shareHome: Bool? {
        didSet {
            guard shareHome != oldValue else { return }
            edited()
            forget()
        }
    }

    /// "Repeat this": read back with the terms, and forgotten with them.
    var repeats: RepeatTerms? {
        didSet {
            guard repeats != oldValue else { return }
            edited()
            forget()
        }
    }

    /// "Our home's" was chosen, and it couldn't be shared.
    private(set) var staysMine = false
    /// What was read is about these terms.
    private var readTerms: Terms?
    @ObservationIgnored private let role: String
    @ObservationIgnored private let api: APIClient

    init(role: String, subject: Subject? = nil, api: APIClient = .shared) {
        self.role = role
        self.subject = subject
        self.api = api
    }

    func isRead(_ terms: Terms) -> Bool {
        readTerms == shown(terms)
    }

    /// As they are sent: only what stands on the sheet, since a row that isn't there can't be wrong. Without the levels on the page,
    /// what was read goes back as it came.
    func shown(_ terms: Terms) -> Terms {
        terms.shown(came: (seen?.levels ?? []).filter(\.offered).count > 1 ? nil : came)
    }

    func problem(_ field: String) -> String? {
        seen?.problems?.first { $0.field == field }?.line
    }

    func forget() {
        readTerms = nil
    }

    /// Something was changed: what was said about the last try no longer holds.
    func edited() {
        (refusal, existing, isFull) = (nil, nil, false)
    }

    func preview(_ terms: Terms) async throws -> Seen {
        let endpoint = DealEndpoints.preview(DealPreviewBody(
            role: role,
            subject: subject,
            terms: terms,
            deviceTimeZone: TimeZone.current.identifier,
            ruleId: rule?.id,
            revision: rule?.revision,
            said: said,
            shareHome: shareHome,
            repeats: repeats
        ))
        let seen: Seen = try await api.request(endpoint)
        guard seen.needsAdultAnswer, try await GigAdultAsk.confirm(seen.problems?.first?.line, api: api) else { return seen }
        return try await api.request(endpoint)
    }

    /// Takes the first answer over, which filled in what wasn't said.
    func begin(_ seen: Seen) {
        self.seen = seen
    }

    /// A moment after the last change.
    func readBack(_ terms: Terms) async {
        guard !isRead(terms), !isSaving else { return }
        if seen != nil { try? await Task.sleep(for: .milliseconds(700)) }
        guard !Task.isCancelled else { return }
        // What goes along beside the terms: an answer about another clock, or another owner, says nothing about this one.
        let (clock, owner) = (repeats, shareHome)
        do {
            var asked = shown(terms)
            var fresh = try await preview(asked)
            guard !Task.isCancelled, clock == repeats, owner == shareHome else { return }
            seen = fresh
            // Other levels came with it, so other rows stand on the sheet.
            if asked != shown(terms) {
                asked = shown(terms)
                fresh = try await preview(asked)
                guard !Task.isCancelled, clock == repeats, owner == shareHome else { return }
                seen = fresh
            }
            readTerms = asked
        } catch {
            guard !Task.isCancelled, clock == repeats, owner == shareHome else { return }
            forget()
            refuse(error, reading: true)
        }
    }

    /// Turns on what was read, and nothing else. Its id, once the server said so.
    func start(_ terms: Terms) async -> String? {
        guard !isSaving, isRead(terms), let card = seen?.cardId else { return nil }
        guard NetworkMonitor.shared.isOnline else {
            refusal = DealWords.offline
            return nil
        }
        isSaving = true
        edited()
        defer { isSaving = false }
        do {
            let saved: DealRuleResponse = try await api.request(DealEndpoints.confirm(cardId: card))
            staysMine = shareHome == true && saved.rule.homeShared == false
            return saved.rule.id
        } catch {
            refuse(error, reading: false)
            // Too old, or changed since: it is read once more, and the reason stays.
            if ["CARD_EXPIRED", "TERMS_CHANGED"].contains(DealWords.code(of: error)) { forget() }
            return nil
        }
    }

    private func refuse(_ error: any Error, reading: Bool) {
        refusal = reading ? DealWords.reading(error) : DealWords.words(for: error)
        isFull = DealWords.isFull(error)
        isStale = DealWords.code(of: error) == "DEAL_CHANGED"
        existing = DealWords.existing(error)
    }
}
