//
//  DealPageModel.swift
//  Pantopus
//
//  A deal's own page (`docs/product/deal-agent/02-pilot-contract.md`, sections 10 and 11): a helper's search with the jobs
//  that fit, or a poster's comparison. It is paused, changed, looked at again before it starts again, and stopped here.
//  Nothing shows as done before the server said so.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class DealPageModel {
    enum Stage: Equatable {
        case reading, ready, unread(String), gone
    }

    let id: String
    private(set) var stage = Stage.reading
    private(set) var page: DealPageResponse?
    private(set) var busy: AITakenCareRowDTO.Control.Kind?
    var asking: AITakenCareRowDTO.Control?
    var toast: ToastMessage?

    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private var number = 0

    init(id: String, api: APIClient = .shared) {
        self.id = id
        self.api = api
    }

    func read() async {
        number += 1
        let read = number
        if page == nil { stage = .reading }
        do {
            let fresh: DealPageResponse = try await api.request(
                DealEndpoints.page(id: id, withPrivate: DealPrivateFlags.shared.isOn)
            )
            guard read == number else { return }
            page = fresh
            stage = .ready
        } catch APIError.notFound {
            guard read == number else { return }
            await DealAgentFlags.shared.recheck()
            page = nil
            stage = .gone
        } catch {
            guard read == number, !Task.isCancelled else { return }
            if page == nil { stage = .unread(DealWords.reading(error)) }
        }
    }

    /// The listing whose seller is being asked.
    private(set) var askingAbout: String?

    /// Asks a seller what their listing doesn't say about what this search needs. Who asked is never said.
    func ask(about match: ItemMatch) async {
        let keys = match.missing.map(\.key)
        // A private thing has the same call, under its own address.
        let endpoint = (match.privateId.map { ItemRef.privately($0).address } ?? match.listingId)
            .map { ListingItemEndpoints.ask(listingId: $0, keys: keys) }
        guard askingAbout == nil, let endpoint, !keys.isEmpty else { return }
        askingAbout = match.id
        defer { askingAbout = nil }
        do {
            let answer: ItemAskResponse = try await api.request(endpoint)
            let only = answer.answers.count == 1 ? answer.answers.first?.line : nil
            let who = match.privateId == nil ? "seller" : "owner"
            toast = ToastMessage(text: only ?? "Asked. You\u{2019}ll hear when the \(who) answers.", kind: .success)
        } catch {
            toast = ToastMessage(text: DealWords.words(for: error), kind: .error)
        }
        await read()
    }

    func control(_ kind: AITakenCareRowDTO.Control.Kind) -> AITakenCareRowDTO.Control? {
        page?.controls.first { $0.known == kind }
    }

    /// Pauses, stops or deletes it. True once it is so.
    func run(_ control: AITakenCareRowDTO.Control) async -> Bool {
        guard busy == nil, let kind = control.known else { return false }
        guard NetworkMonitor.shared.isOnline else {
            toast = ToastMessage(text: DealWords.offline, kind: .error)
            return false
        }
        busy = kind
        defer { busy = nil }
        do {
            switch kind {
            case .dealPause:
                let _: DealRuleResponse = try await api.request(
                    AIEndpoints.changeRule(id: id, AIRuleChangeRequest(enabled: false, extend: nil))
                )
            case .dealEnd: let _: DealRuleResponse = try await api.request(DealEndpoints.end(id: id))
            case .deleteRule: try await api.request(AIEndpoints.deleteRule(id: id))
            default: return false
            }
        } catch APIError.notFound {
            // Gone already, on another device.
        } catch {
            toast = ToastMessage(text: DealWords.words(for: error), kind: .error)
            await read()
            return false
        }
        if kind == .deleteRule {
            number += 1
            page = nil
            stage = .gone
        } else {
            await read()
        }
        return true
    }
}

/// "Review and start again": the terms as they are now, read back by the server, before anything runs.
@Observable
@MainActor
final class DealReviewModel: Identifiable {
    enum Stage: Equatable {
        case reading, ready, unread(String)
    }

    let dealId: String
    /// Only to be read: nothing starts from here.
    let onlyLooks: Bool
    /// The deal as it is now; read first where only its id was known.
    private(set) var page: DealPageResponse?
    private(set) var stage = Stage.reading
    private(set) var title = ""
    private(set) var summary: [DealRowDTO] = []
    private(set) var allowed: [String] = []
    private(set) var never: [String] = []
    private(set) var othersSee: String?
    private(set) var endsLine: String?
    private(set) var problem: String?
    private(set) var refusal: String?
    private(set) var isStarting = false
    @ObservationIgnored private var cardId: String?
    @ObservationIgnored private let api: APIClient

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    init(page: DealPageResponse, onlyLooks: Bool = false, api: APIClient = .shared) {
        dealId = page.id
        self.onlyLooks = onlyLooks
        self.page = page
        self.api = api
    }

    init(dealId: String, api: APIClient = .shared) {
        self.dealId = dealId
        onlyLooks = false
        self.api = api
    }

    var canStart: Bool {
        cardId != nil && !isStarting
    }

    /// `isAgain`: the deal had moved since it was read, so it is read anew first, once.
    func read(isAgain: Bool = false) async {
        if isAgain || stage != .reading { page = nil }
        stage = .reading
        refusal = nil
        do {
            if page == nil { page = try await api.request(DealEndpoints.page(id: dealId)) }
            guard let terms = page?.terms else {
                stage = .unread(DealWords.unread)
                return
            }
            switch terms {
            case let .helper(terms): try await take(preview("helper", terms, subject: nil))
            case let .poster(terms): try await take(preview("poster", terms, subject: page?.gigId.map { .init(type: "gig", id: $0) }))
            case let .buyer(terms): try await take(preview("buyer", terms, subject: nil))
            case let .seller(terms):
                try await take(preview("seller", terms, subject: page?.item?.listingId.map { .init(type: "listing", id: $0) }))
            }
            stage = .ready
        } catch {
            guard !Task.isCancelled else { return }
            if !isAgain, DealWords.code(of: error) == "DEAL_CHANGED" { return await read(isAgain: true) }
            stage = .unread(DealWords.reading(error))
        }
    }

    private func preview<Terms: Codable & Sendable & Hashable>(
        _ role: String, _ terms: Terms, subject: DealPreviewBody<Terms>.Subject?
    ) async throws -> DealPreviewResponse<Terms> {
        let endpoint = DealEndpoints.preview(DealPreviewBody(
            role: role,
            subject: subject,
            terms: terms,
            deviceTimeZone: TimeZone.current.identifier,
            ruleId: dealId,
            revision: page?.revision
        ))
        let seen: DealPreviewResponse<Terms> = try await api.request(endpoint)
        guard seen.needsAdultAnswer, try await GigAdultAsk.confirm(seen.problems?.first?.line, api: api) else { return seen }
        return try await api.request(endpoint)
    }

    private func take(_ seen: DealPreviewResponse<some Decodable & Sendable & Hashable>) {
        cardId = seen.cardId
        title = seen.title ?? page?.title ?? ""
        summary = seen.summary
        allowed = seen.allowed ?? []
        never = seen.never ?? []
        othersSee = seen.othersSee
        endsLine = seen.endsLine
        problem = seen.problems?.first?.line
    }

    func start() async -> Bool {
        guard let cardId, !isStarting else { return false }
        guard NetworkMonitor.shared.isOnline else {
            refusal = DealWords.offline
            return false
        }
        isStarting = true
        defer { isStarting = false }
        do {
            let _: DealRuleResponse = try await api.request(DealEndpoints.confirm(cardId: cardId))
            return true
        } catch {
            let words = DealWords.words(for: error)
            // Too old, or changed since it was read: it is read again, and the reason stays on the page.
            if ["CARD_EXPIRED", "TERMS_CHANGED", "DEAL_CHANGED"].contains(DealWords.code(of: error)) {
                page = nil
                await read()
            }
            refusal = words
            return false
        }
    }
}
