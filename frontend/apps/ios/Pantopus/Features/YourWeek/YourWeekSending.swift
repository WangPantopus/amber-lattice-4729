//
//  YourWeekSending.swift
//  Pantopus
//
//  What "Your week" knows about a tap it sent: what it was, whether the server said no, and the answers to a plan's
//  requests, which go to the plan's own routes.
//

import Foundation

/// A tap on its way, kept while nobody knows whether it went through: the connection dropped, or the server's answer was
/// lost.
struct YourWeekSent {
    let spot: YourWeekModel.Spot
    /// The question it answered.
    var about: WeekDTO.Question?
    /// Who was asked with it.
    var asks: String?
    /// The jobs that were to be added.
    var rows: [String] = []
    /// What Undo was to take back.
    var added: WeekDTO.Added?
    /// Said once it is known that it didn't go through.
    var words = YourWeekSentences.failed
}

enum YourWeekSending {
    struct PartlyAnswered: Error {
        let through: Int
        let of: Int
    }

    /// One tap answers everyone it names, one request each.
    @MainActor
    static func answerPlan(_ planId: String, requests: [String], accepts: Bool, api: APIClient) async throws {
        var through = 0
        defer { if through > 0 { PlansStoreReads.changed() } }
        for request in requests {
            let endpoint = accepts
                ? PlansEndpoints.accept(planId: planId, requestId: request)
                : PlansEndpoints.decline(planId: planId, requestId: request)
            do {
                try await api.request(endpoint)
                through += 1
            } catch {
                throw through == 0 ? error : PartlyAnswered(through: through, of: requests.count)
            }
        }
    }

    /// The server answered and said no. Anything else (no connection, a timeout, a fault while it answered) leaves open
    /// whether it went through.
    static func isNo(_ error: any Error) -> Bool {
        switch error {
        case APIError.forbidden, APIError.notFound, APIError.clientError, APIError.unauthorized: true
        default: false
        }
    }

    /// Waiting out a limit changes nothing on the page; every other no does.
    static func isLimit(_ error: any Error) -> Bool {
        if case APIError.clientError(429, _) = error { true } else { false }
    }

    static func words(for error: any Error) -> String {
        switch error {
        case let partly as PartlyAnswered: YourWeekSentences.partly(partly.through, of: partly.of)
        case let APIError.forbidden(message): message ?? YourWeekSentences.failed
        case let APIError.clientError(_, body): APIError.friendlyClientMessage(body) ?? YourWeekSentences.failed
        default: YourWeekSentences.failed
        }
    }
}

extension YourWeekModel {
    /// Who was asked and hasn't answered yet, by the server; else whoever was just asked.
    var waitingFor: [WeekDTO.Asked] {
        week?.asked ?? asked.map {
            [WeekDTO.Asked(id: $0, title: YourWeekSentences.asked($0), line: YourWeekSentences.stillYours($0), link: nil)]
        } ?? []
    }
}
