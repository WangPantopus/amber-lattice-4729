//
//  ProfileHandshakeModel.swift
//  Pantopus
//
//  The handshake (CONTRACT P4.2, board 18) from this phone's side. The sheet opens showing a code at once (phone-to-
//  phone tap is a later step); the other phone's camera reads it, or this phone reads theirs. Both phones read the
//  offer every 2 seconds while the sheet is open: the code turns over every 20 seconds, and each side sees the other
//  say yes. Both yeses within two minutes make it. Nothing is read about where the phones are.
//

import Foundation
import Observation

@Observable
@MainActor
final class ProfileHandshakeModel {
    enum Phase: Equatable {
        case starting
        case offer(ProfileHandshakeOfferDTO)
        /// The server's own sentence (a refusal, or a failed read), and whether trying again can help.
        case failed(String, retry: Bool)
    }

    /// From someone's page: only that person can read the code.
    let withUserId: String?
    private(set) var phase: Phase = .starting
    private(set) var working = false
    var problem: String?
    /// The camera is open over the code.
    var scanning = false
    @ObservationIgnored private var polling: Task<Void, Never>?

    init(withUserId: String?) {
        self.withUserId = withUserId
    }

    var offer: ProfileHandshakeOfferDTO? {
        if case let .offer(offer) = phase { return offer }
        return nil
    }

    /// An unfinished handshake someone is already part of comes back (the app was closed mid-way); otherwise this
    /// phone starts showing a new code.
    func open() async {
        phase = .starting
        problem = nil
        if let mine: ProfileMyHandshakesDTO = try? await APIClient.shared.request(ProfilePageEndpoints.myHandshakes()),
           let open = mine.open, let state = open.state, state != .showing, state != .ended {
            show(open)
            return
        }
        await start()
    }

    /// Shows a new code (it ends this phone's earlier unfinished ones).
    func start() async {
        phase = .starting
        problem = nil
        do {
            let offer: ProfileHandshakeOfferDTO = try await APIClient.shared.request(
                ProfilePageEndpoints.startHandshake(withUserId: withUserId)
            )
            show(offer)
        } catch {
            phase = .failed(Self.sentence(error, otherwise: "Couldn't start a handshake. Try again."), retry: Self.canRetry(error))
        }
    }

    /// The code read off the other phone, exactly as scanned.
    func read(code: String) async {
        let text = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        working = true
        problem = nil
        defer { working = false }
        do {
            let offer: ProfileHandshakeOfferDTO = try await APIClient.shared.request(ProfilePageEndpoints.readHandshake(code: text))
            // This phone's own code, shown while it scanned theirs, is no longer needed.
            if let own = self.offer, own.role == .shower, own.id != offer.id {
                let id = own.id
                Task { _ = try? await APIClient.shared.request(ProfilePageEndpoints.deleteHandshake(id: id), as: EmptyResponse.self) }
            }
            scanning = false
            show(offer)
        } catch {
            problem = Self.sentence(error, otherwise: "That code didn't work. Ask them to show it again.")
        }
    }

    /// The reader's "We met", or the shower's "Yes".
    func sayYes() async {
        guard let offer else { return }
        working = true
        problem = nil
        defer { working = false }
        do {
            let next: ProfileHandshakeOfferDTO = try await APIClient.shared.request(ProfilePageEndpoints.sayYes(handshakeId: offer.id))
            show(next)
        } catch {
            problem = Self.sentence(error, otherwise: "Couldn't say yes. Try again.")
        }
    }

    /// "Undo" within 24 hours of it being made: gone with no trace for either person.
    func undo() async -> Bool {
        guard let offer, let met = offer.met else { return false }
        working = true
        problem = nil
        defer { working = false }
        do {
            _ = try await APIClient.shared.request(ProfilePageEndpoints.deleteHandshake(id: met.id), as: EmptyResponse.self)
            ProfilePageChange.post()
            return true
        } catch {
            problem = Self.sentence(error, otherwise: "Couldn't undo it. Try again.")
            return false
        }
    }

    /// The sheet went away ("Not now", Done, or swiped down): no more reading, and an unfinished one stops for
    /// both phones.
    func close() {
        polling?.cancel()
        if let offer, offer.state != .made, offer.state != .ended {
            let id = offer.id
            Task { _ = try? await APIClient.shared.request(ProfilePageEndpoints.deleteHandshake(id: id), as: EmptyResponse.self) }
        }
    }

    private func show(_ offer: ProfileHandshakeOfferDTO) {
        let wasMade = self.offer?.state == .made
        phase = .offer(offer)
        if offer.state == .made, !wasMade { ProfilePageChange.post() }
        if offer.state == .made || offer.state == .ended {
            polling?.cancel()
        } else {
            poll()
        }
    }

    /// Reads the offer every 2 seconds while it is in progress.
    private func poll() {
        guard polling == nil || polling?.isCancelled == true else { return }
        polling = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled, let self, let current = self.offer else { return }
                do {
                    let next: ProfileHandshakeOfferDTO = try await APIClient.shared.request(ProfilePageEndpoints.handshake(id: current.id))
                    guard !Task.isCancelled else { return }
                    self.polling = nil
                    self.show(next)
                    return
                } catch APIError.notFound {
                    // An ended offer answers once more as ended, then 404: it is over.
                    self.polling = nil
                    self.phase = .failed("This handshake ended. Start again.", retry: true)
                    return
                } catch {
                    continue
                }
            }
        }
    }

    static func sentence(_ error: any Error, otherwise: String) -> String {
        ProfilePieceEditorModel.sentence(error, otherwise: otherwise)
    }

    /// A refusal about who you are or who they are won't change by trying again; a failed read might.
    private static func canRetry(_ error: any Error) -> Bool {
        if case APIError.clientError = error { return false }
        if case APIError.notFound = error { return false }
        return true
    }
}
