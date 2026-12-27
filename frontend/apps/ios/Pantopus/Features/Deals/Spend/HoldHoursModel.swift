//
//  HoldHoursModel.swift
//  Pantopus
//
//  "Change hours" (`docs/product/deal-agent/20-hold-hours-contract.md`, section 3): the hours of a permission that stands, changed as it
//  was allowed: the exact words, a proof, and the yes. Card, limits and search stay as they were.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class HoldHoursModel {
    enum Stage: Equatable {
        case reading, ready, unread(String)
    }

    enum Step {
        case hours, words
    }

    enum Busy {
        case words, changing
    }

    /// No permission stands, as opposed to a search or a switch that isn't there.
    private enum HoursGone: Error {
        case over
    }

    /// Nothing is left to do here: said on the page behind, which reads again.
    struct End: Equatable {
        let words: String
        let isChanged: Bool
    }

    let dealId: String
    private(set) var stage = Stage.reading
    private(set) var now: HoldHoursNow?
    var step = Step.hours
    /// What they are choosing, while it is not theirs yet.
    var draft = HoldHoursDraft.usual {
        didSet { if draft != oldValue { edited() } }
    }

    private(set) var words: HoldPermissionWords?
    private var chosen: HoldHoursBody?
    private(set) var busy: Busy?
    private(set) var refusal: String?
    /// The one of the two that a refusal is about.
    private(set) var refusedDay: String?
    private(set) var end: End?
    /// An answer to these very hours got lost: they may count already.
    private var isUnsure = false
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let prove: @MainActor () async throws -> HoldProof

    init(
        dealId: String,
        api: APIClient = .shared,
        prove: @escaping @MainActor () async throws -> HoldProof = { try await AuthManager.shared.proveForHold() }
    ) {
        self.dealId = dealId
        self.api = api
        self.prove = prove
    }

    // MARK: Reading

    func read() async {
        if now == nil { stage = .reading }
        do {
            try await take(fresh())
        } catch HoursGone.over {
            end = End(words: Self.over, isChanged: false)
        } catch APIError.notFound {
            end = End(words: DealWords.gone, isChanged: false)
        } catch {
            guard !Task.isCancelled else { return }
            if now == nil { stage = .unread(DealWords.reading(error)) }
        }
    }

    /// A 404 says by its code whether only the permission is over. Any other one is the switch, as everywhere.
    private func fresh() async throws -> HoldHoursNow {
        let answer = try await api.requestDataResponse(DealEndpoints.holdHours(dealId: dealId), includingNotFound: true)
        guard answer.response.statusCode == 404 else { return try JSONDecoder().decode(HoldHoursNow.self, from: answer.data) }
        let code = String(data: answer.data, encoding: .utf8).flatMap { APIError.code(in: $0) }
        if code == "PERMISSION_NOT_FOUND" { throw HoursGone.over }
        throw APIError.notFound
    }

    /// It opens with the hours that they have. Read again, what they chose stays.
    private func take(_ fresh: HoldHoursNow) {
        if now == nil { draft = HoldHoursDraft(fresh.hours.hours) }
        now = fresh
        stage = .ready
    }

    private static func isGone(_ error: any Error) -> Bool {
        if case APIError.notFound = error { return true }
        return false
    }

    /// Taken back, or ended with a pause or a change.
    private static let over = "This permission is over. You can allow a new one."

    func edited() {
        (refusal, refusedDay) = (nil, nil)
    }

    // MARK: The words

    func readWords() async {
        guard busy == nil, let now else { return }
        let hours = draft.value
        edited()
        busy = .words
        defer { busy = nil }
        let body = HoldHoursBody(revision: now.revision, textVersion: now.textVersion, hours: hours)
        do {
            words = try await api.request(DealEndpoints.holdHoursWords(dealId: dealId, body: body))
            if chosen?.hours != hours { isUnsure = false }
            chosen = body
            step = .words
        } catch {
            await refused(error)
        }
    }

    func goBack() {
        edited()
        step = .hours
    }

    // MARK: The yes

    func change() async {
        guard busy == nil, let words, var body = chosen else { return }
        guard NetworkMonitor.shared.isOnline else {
            refusal = DealWords.offline
            return
        }
        edited()
        busy = .changing
        defer { busy = nil }
        do {
            // One proof for one try, also when the last one came to nothing.
            let proof = try await prove()
            body.textKey = words.textKey
            body.verifiedBy = proof.verifiedBy
            let _: HoldPermissionResponse = try await api.request(
                DealEndpoints.changeHoldHours(dealId: dealId, body: body, stepUpToken: proof.token)
            )
            end = Self.changed
        } catch {
            if HoldProofWords.isAbout(error) {
                refusal = HoldProofWords.said(error, nothingDone: "Your hours are as they were.")
            } else {
                await afterYes(error)
            }
        }
    }

    private static let changed = End(words: "Your hours are changed.", isChanged: true)

    /// The answer was lost, or it was a no. What stands now is read before anything is said.
    private func afterYes(_ error: any Error) async {
        // A proof is good once: a request that arrives twice is refused the second time, although the first counted.
        let isAboutProof = DealWords.refused(error) == .person
        guard DealWords.refused(error) == nil || isAboutProof, !Self.isGone(error) else {
            return await refused(error)
        }
        isUnsure = true
        do {
            let fresh = try await fresh()
            take(fresh)
            // The hours they had were others, or there would have been nothing to change. They stand here also when a card
            // was held with them a moment later.
            if fresh.hours.hours == chosen?.hours {
                end = Self.changed
                return
            }
            refusal = isAboutProof ? "I couldn\u{2019}t tell that it\u{2019}s you. Try again."
                : "That didn\u{2019}t go through. Your hours are as they were. Try again."
        } catch HoursGone.over {
            end = End(words: Self.over, isChanged: false)
        } catch APIError.notFound {
            end = End(words: DealWords.gone, isChanged: false)
        } catch {
            refusal = DealWords.unsure
        }
    }

    /// Said where it belongs. What changed under them is read again first.
    private func refused(_ error: any Error) async {
        let said = DealWords.words(for: error)
        let code = DealWords.code(of: error)
        // Tried again after a lost answer, they are theirs already.
        if code == "HOURS_SAME", isUnsure, draft.value == chosen?.hours {
            end = Self.changed
            return
        }
        if code == "HOURS_INVALID" {
            step = .hours
            (refusal, refusedDay) = (said, HoldPermissionModel.field(of: error, "day"))
            return
        }
        guard DealWords.refused(error) != nil || Self.isGone(error) else {
            refusal = said
            return
        }
        do {
            try await take(fresh())
        } catch HoursGone.over {
            end = End(words: Self.isGone(error) ? Self.over : said, isChanged: false)
            return
        } catch APIError.notFound {
            end = End(words: DealWords.gone, isChanged: false)
            return
        } catch {
            refusal = said
            return
        }
        step = .hours
        // Why they can't be changed now stands in place of the button then, and that they are theirs already under it.
        refusal = now?.blocked == nil && now?.hours.hours != draft.value ? said : nil
    }
}
