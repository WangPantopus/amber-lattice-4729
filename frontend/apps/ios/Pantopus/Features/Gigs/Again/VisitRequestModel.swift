//
//  VisitRequestModel.swift
//  Pantopus
//
//  One private request, for the one of its two people who is signed in. What can be done comes from the server's `can` alone, and
//  every answer names the version that was read.
//

import Foundation
import Observation

@Observable
@MainActor
final class VisitRequestModel {
    enum Stage: Equatable {
        case reading, ready, gone
        case unread(String)
    }

    enum Answer: String {
        case yes, no, suggest, pay
        case takeBack = "take_back"
    }

    let id: String
    private(set) var stage = Stage.reading
    private(set) var request: VisitRequest?
    private(set) var busy: Answer?
    /// Why the last answer didn't go.
    private(set) var refusal: String?
    /// It didn't go because of the card: another one is chosen next.
    private(set) var wantsCard = false
    /// Another card than the one the poster chose when they asked.
    private(set) var chosen: VisitCard?
    /// The last read failed: what stands here may have changed.
    private(set) var isStale = false
    /// Counts each time the request went on by itself, without an answer from here: a choice of a card for it is over then.
    private(set) var wentOn = 0
    @ObservationIgnored private var reads = 0
    @ObservationIgnored private let session = AuthManager.shared.requestSessionGeneration
    @ObservationIgnored private let api: APIClient

    init(id: String, api: APIClient = .shared) {
        self.id = id
        self.api = api
    }

    private var isCurrent: Bool {
        session == AuthManager.shared.requestSessionGeneration
    }

    func can(_ answer: Answer) -> Bool {
        request?.isKnown == true && request?.can.contains(answer.rawValue) == true
    }

    /// The card that pays. Another one that was chosen here counts only until the yes it is chosen for: from then on, also when
    /// that yes came from another device, it is the request's own.
    var card: VisitCard? {
        (can(.yes) && !can(.pay) ? chosen : nil) ?? request?.card
    }

    func choose(_ card: VisitCard) {
        chosen = card
        forgetRefusal()
    }

    func read() async {
        reads += 1
        let mine = reads
        if request == nil { stage = .reading }
        do {
            let reply: VisitRequestReply = try await api.request(VisitRequestEndpoints.request(id: id))
            guard isCurrent else { return retire() }
            // An answer that was sent meanwhile knows more.
            guard mine == reads else { return }
            // It went on meanwhile: why an answer didn't go is no longer so.
            let isNews = reply.request.version != request?.version || reply.request.state != request?.state
            if isNews { forgetRefusal() }
            if isNews, request != nil, busy == nil { wentOn += 1 }
            show(reply.request)
        } catch {
            guard isCurrent else { return retire() }
            guard mine == reads else { return }
            if case APIError.notFound = error {
                request = nil
                stage = .gone
            } else if request == nil {
                stage = .unread(DealWords.reading(error))
            } else {
                isStale = true
            }
        }
    }

    /// True once the server has it. `card`: the one the poster's yes to a price is for.
    func send(
        _ answer: Answer, reason: String? = nil, note: String? = nil, change: VisitTerms? = nil, card: String? = nil
    ) async -> Bool {
        guard busy == nil, isCurrent, let request, can(answer) else { return false }
        busy = answer
        forgetRefusal()
        reads += 1
        defer { busy = nil }
        let words = note?.trimmingCharacters(in: .whitespacesAndNewlines)
        let body = VisitAnswerBody(
            version: request.version,
            answer: answer.rawValue,
            reason: reason,
            note: words?.isEmpty == false ? words : nil,
            start: change?.start,
            minutes: change?.minutes,
            price: change?.price,
            cardId: card
        )
        do {
            let endpoint = VisitRequestEndpoints.answer(id: id, body: body)
            let reply = try await GigAdultAsk.send(endpoint, api: api, as: VisitRequestReply.self)
            guard isCurrent else {
                retire()
                return false
            }
            chosen = nil
            show(reply.request)
            return true
        } catch {
            guard isCurrent else {
                retire()
                return false
            }
            refusal = VisitWords.refusal(error)
            wantsCard = !request.isHelpers && VisitMoneyWords.isAboutCard(DealWords.code(of: error))
            if let newest = Self.newest(error) {
                show(newest)
            } else if case APIError.notFound = error {
                self.request = nil
                stage = .gone
            } else if [.yes, .pay].contains(answer), refusal != DealWords.offline {
                // The bank may have been asked, and only the answer got lost: what stands now says it.
                await read()
                return self.request?.version != request.version
            }
            return false
        }
    }

    func forgetRefusal() {
        refusal = nil
        wantsCard = false
    }

    /// Its time runs out while the page is open: what that came to is read then.
    func readWhenTimeIsUp() async {
        guard request?.isWaiting == true, let until = DealTimes.date(request?.answerBy) else { return }
        let left = until.timeIntervalSinceNow
        guard left > 0, left < 86400 * 2 else { return }
        try? await Task.sleep(for: .seconds(left + 1))
        if !Task.isCancelled { await read() }
    }

    /// Both said yes, and the bank is being asked: nobody can do anything until its answer is there.
    func readWhileHolding() async {
        while request?.state == "holding" {
            try? await Task.sleep(for: .seconds(5))
            if Task.isCancelled { return }
            await read()
        }
    }

    private func show(_ newest: VisitRequest) {
        request = newest
        isStale = false
        stage = .ready
    }

    private func retire() {
        request = nil
        refusal = nil
        stage = .gone
    }

    /// A refused answer brings the request as it stands now.
    private static func newest(_ error: any Error) -> VisitRequest? {
        guard case let APIError.clientError(_, body) = error, let data = body?.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(VisitRequestReply.self, from: data).request
    }
}
