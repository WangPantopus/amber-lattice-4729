//
//  OwnerNoticeViewModel.swift
//  Pantopus
//
//  "Someone confirmed they own your home" (VERIFY2, contract 3.5), for the
//  other people at the home while the 7 days run. An objection stops the wait
//  and a person at Pantopus decides. It never says who confirmed, or who
//  objected.
//

import Foundation
import Observation

@Observable
@MainActor
final class OwnerNoticeViewModel {
    enum State: Equatable {
        case loading
        /// The days are running: say so, and ask.
        case waiting(opensAt: String?)
        /// "This isn't right": the reasons.
        case reasons
        /// This person's objection was received.
        case sent
        /// A person at Pantopus has it, whatever sent it there.
        case objected
        case closed
        /// Not for this person, or there is no such notice.
        case unavailable
        case error(message: String)
    }

    enum Reason: String, CaseIterable {
        case notTheOwner = "not_the_owner"
        case dontKnow = "dont_know"
        case other

        var label: String {
            switch self {
            case .notTheOwner: "They don't own this home"
            case .dontKnow: "I don't know anything about this"
            case .other: "Something else"
            }
        }
    }

    static let noteLimit = 500

    let homeId: String
    let claimId: String
    let address: String
    private let api: APIClient
    private var opensAt: String?

    private(set) var state: State = .loading
    var reason: Reason?
    var note = "" {
        didSet { if note.count > Self.noteLimit { note = String(note.prefix(Self.noteLimit)) } }
    }

    private(set) var isSending = false
    private(set) var problem: String?

    init(homeId: String, claimId: String, address: String, api: APIClient = .shared) {
        self.homeId = homeId
        self.claimId = claimId
        self.address = address
        self.api = api
    }

    func load() async {
        // Coming back to the page keeps what is being written, and the thanks.
        guard state != .reasons, state != .sent else { return }
        do {
            let answer: OwnerNoticeResponse = try await api.request(HomeFastVerifyEndpoints.ownerNotice(homeId: homeId, claimId: claimId))
            opensAt = answer.opensAt
            state = switch answer.state {
            case "waiting": .waiting(opensAt: answer.opensAt)
            case "objected": .objected
            // Closed, or a state this app doesn't know: there is nothing to answer.
            default: .closed
            }
        } catch is CancellationError {
            return
        } catch {
            switch error as? APIError {
            case .notFound, .forbidden: state = .unavailable
            default: state = .error(message: (error as? APIError)?.errorDescription ?? "Something went wrong. Please try again.")
            }
        }
    }

    func retry() async {
        state = .loading
        await load()
    }

    /// "This isn't right".
    func object() {
        problem = nil
        state = .reasons
    }

    /// Back from the reasons.
    func keep() {
        guard !isSending else { return }
        problem = nil
        state = .waiting(opensAt: opensAt)
    }

    func send() async {
        guard let reason, !isSending else { return }
        isSending = true
        problem = nil
        defer { isSending = false }
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            _ = try await api.request(
                HomeFastVerifyEndpoints.ownerObjection(
                    homeId: homeId,
                    claimId: claimId,
                    request: OwnerObjectionRequest(reason: reason.rawValue, note: words.isEmpty ? nil : words)
                ),
                as: OwnerObjectionResponse.self
            )
            state = .sent
        } catch {
            if case .notFound = error as? APIError {
                state = .unavailable
            } else {
                problem = (error as? APIError)?.errorDescription ?? "Something went wrong. Please try again."
            }
        }
    }
}
