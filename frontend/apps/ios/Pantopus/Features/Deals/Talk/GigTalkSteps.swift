//
//  GigTalkSteps.swift
//  Pantopus
//
//  Sends one step of a discussion, once (`docs/product/deal-agent/05-negotiation-contract.md`, section 4). A step has a number of
//  its own, kept for another try of the same tap, so it can never count twice. When its answer got lost, the page is read
//  before anything is said. Nothing is ever kept to be sent later.
//

import Foundation

@MainActor
final class GigTalkSteps {
    /// What became of one.
    struct Went {
        /// The page as the server has it now.
        var page: GigTalkPage?
        /// Why it didn't go; nil once the server has it.
        var words: String?
        /// The page has moved on: what was being written answers an older one.
        var isStale = false
        /// The server read it and said no.
        var isRefused = false
        /// What stands in the way is how they get paid.
        var needsPayouts = false
        /// There is a discussion with this person already: it is opened instead.
        var other: String?
    }

    /// What comes with a refusal.
    private struct Refusal: Decodable {
        let talk: GigTalkPage?
        let talkId: String?

        private enum CodingKeys: String, CodingKey {
            case talk
            case talkId = "talk_id"
        }
    }

    private let api: APIClient
    private var kept: (what: String, id: String)?

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// `lookUp` finds the discussion when the answer got lost: the one that is open or, for a first offer, the one it may have
    /// begun.
    func send(
        _ body: GigTalkStepBody, to endpoint: (GigTalkStepBody) -> Endpoint, lookUp: () async throws -> GigTalkPage?
    ) async -> Went {
        guard NetworkMonitor.shared.isOnline else { return Went(words: DealWords.offline) }
        var body = body
        let what = Self.key(of: body, path: endpoint(body).path)
        let id = kept?.what == what ? kept?.id ?? UUID().uuidString : UUID().uuidString
        kept = (what, id)
        body.requestId = id.lowercased()
        do {
            let page: GigTalkPage = try await GigAdultAsk.send(endpoint(body), api: api)
            kept = nil
            return Went(page: page)
        } catch {
            return await said(error, since: body.revision ?? 0, lookUp: lookUp)
        }
    }

    private func said(_ error: any Error, since revision: Int, lookUp: () async throws -> GigTalkPage?) async -> Went {
        switch error as? APIError {
        case let .clientError(status, message) where status != 408:
            kept = nil
            let refusal = message?.data(using: .utf8).flatMap { try? JSONDecoder().decode(Refusal.self, from: $0) }
            return Went(
                page: refusal?.talk,
                words: DealWords.words(for: error),
                isStale: status == 409,
                isRefused: true,
                needsPayouts: DealWords.code(of: error) == "payout_onboarding_required",
                // Every refusal names its discussion. Only this one is about another one.
                other: DealWords.code(of: error) == "TALK_EXISTS" ? refusal?.talkId : nil
            )
        case .forbidden, .unauthorized, .invalidURL:
            kept = nil
            return Went(words: DealWords.words(for: error), isRefused: true)
        case .notFound:
            // It is gone, or the switch went off meanwhile: the page itself says which.
            kept = nil
            let page = try? await lookUp()
            return Went(page: page, words: page == nil ? DealWords.gone : DealWords.notSent, isStale: true, isRefused: true)
        case let .transport(underlying) where DealWords.isOffline(underlying):
            return Went(words: DealWords.offline)
        case let .server(503, message) where APIError.code(in: message) == "TALK_UNAVAILABLE":
            return Went(words: APIError.friendlyClientMessage(message) ?? DealWords.notSent)
        default:
            return await lookedUp(since: revision, lookUp: lookUp)
        }
    }

    /// Only the answer was lost, or all of it: what the page says now decides.
    private func lookedUp(since revision: Int, lookUp: () async throws -> GigTalkPage?) async -> Went {
        let found: GigTalkPage?
        do { found = try await lookUp() } catch { return Went(words: DealWords.unsure) }
        guard let page = found else { return Went(words: DealWords.notSent) }
        // A step of their own Pantopus in between isn't the one they sent.
        if page.steps.contains(where: { $0.mine && !$0.automatic && $0.revision > revision }) {
            kept = nil
            return Went(page: page)
        }
        return Went(page: page, words: DealWords.notSent, isStale: page.revision != revision)
    }

    private static func key(of body: GigTalkStepBody, path: String) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        let said = (try? encoder.encode(body)).flatMap { String(data: $0, encoding: .utf8) } ?? UUID().uuidString
        return "\(path) \(said)"
    }
}

extension GigTalkPerson {
    /// "Alex", of "Alex D.".
    var first: String {
        name.split(separator: " ").first.map(String.init) ?? name
    }
}
