//
//  ProfileHandshakeModel.swift
//  Pantopus
//
//  The handshake (CONTRACT P4.2, board 18) from this phone's side. The sheet opens showing a code at once; the other
//  phone reads it when the two are held together (ProfileHandshakeTouch) or with its camera, or this phone reads theirs.
//  Both phones read the offer every 2 seconds while the sheet is open: the code turns over every 20 seconds, and each
//  side sees the other say yes. Both yeses within two minutes make it. Nothing is read about where the phones are.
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
    /// "Undo" went through. Kept here, not by the sheet: a window that turns narrow or wide draws the sheet anew.
    private(set) var undone = false
    var problem: String?
    /// The camera is open over the code.
    var scanning = false
    /// Holding the two phones together, as far as this one can.
    let touch = ProfileHandshakeTouch()
    @ObservationIgnored private var polling: Task<Void, Never>?
    /// The copies of the sheet on screen (`sheetDisappeared()`).
    @ObservationIgnored private var sheets = 0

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
        undone = false
        do {
            let offer: ProfileHandshakeOfferDTO = try await APIClient.shared.request(
                ProfilePageEndpoints.startHandshake(withUserId: withUserId)
            )
            show(offer)
        } catch APIError.notFound {
            // The server's one answer for "you two can't" (their switch, a block, a business): its own words, which a
            // 404 doesn't carry here, and no "Start again", which would only get the same.
            phase = .failed("You can't shake hands here.", retry: false)
        } catch {
            phase = .failed(Self.sentence(error, otherwise: "Couldn't start a handshake. Try again."), retry: Self.canRetry(error))
        }
    }

    /// Looks for the phone beside this one while `code` is on screen, and stops when it isn't.
    func holdTogether(showing code: String?) {
        if let code {
            touch.look(code: code) { [weak self] theirs in
                Task { await self?.read(code: theirs, touched: true) }
            }
        } else {
            touch.stop()
        }
    }

    /// "Their phone is an Android": this iPhone reads the other phone's code over NFC.
    func readAndroid() async {
        if let code = await touch.readAndroid() { await read(code: code, touched: true) }
    }

    /// The code read off the other phone, exactly as scanned, or as it came when the phones were held together.
    func read(code: String, touched: Bool = false) async {
        let text = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !working else { return }
        working = true
        problem = nil
        defer { working = false }
        do {
            let offer: ProfileHandshakeOfferDTO = try await APIClient.shared.request(ProfilePageEndpoints.readHandshake(code: text))
            // This phone's own code, shown while it scanned theirs, is no longer needed.
            if let own = self.offer, own.role == .shower, own.id != offer.id { stopUnfinished(own.id) }
            scanning = false
            show(offer)
        } catch {
            problem = Self.sentence(
                error,
                otherwise: touched
                    ? "That didn't work. Hold your phones together again, or use the code."
                    : "That code didn't work. Ask them to show it again."
            )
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
        } catch APIError.notFound {
            // The one who showed gets the server's "you two can't" (a block, their switch or their day's limit since
            // the code was read); the one who read, a handshake that is gone. Saying yes again only gets the same, so
            // it ends here, for the other phone too.
            close()
            phase = offer.role == .shower
                ? .failed("You can't shake hands here.", retry: false)
                : .failed("This handshake ended. Start again.", retry: true)
        } catch {
            problem = Self.sentence(error, otherwise: "Couldn't say yes. Try again.")
        }
    }

    /// "Undo" within 24 hours of it being made: gone with no trace for either person.
    func undo() async {
        guard let offer, let met = offer.met else { return }
        working = true
        problem = nil
        defer { working = false }
        do {
            _ = try await APIClient.shared.request(ProfilePageEndpoints.deleteHandshake(id: met.id), as: EmptyResponse.self)
            ProfilePageChange.post()
            undone = true
        } catch {
            problem = Self.sentence(error, otherwise: "Couldn't undo it. Try again.")
        }
    }

    func sheetAppeared() {
        sheets += 1
    }

    /// Making an iPad window narrow or wide again draws the sheet anew, and the new copy can come before or after the
    /// old one goes. The handshake ends only once no copy is left.
    func sheetDisappeared() {
        sheets -= 1
        Task { if sheets == 0 { close() } }
    }

    /// The sheet went away ("Not now", Done, or swiped down): no more reading, and an unfinished one stops for
    /// both phones.
    private func close() {
        polling?.cancel()
        touch.stop()
        if let offer, offer.state != .made, offer.state != .ended { stopUnfinished(offer.id) }
    }

    /// Stops a handshake that isn't made yet, for both phones, and says that is all it means: the plain DELETE undoes
    /// a made one, and what this phone last read can be two seconds old (the other person's Yes may just have made it).
    private func stopUnfinished(_ id: String) {
        Task {
            _ = try? await APIClient.shared.request(ProfilePageEndpoints.deleteHandshake(id: id, unfinished: true), as: EmptyResponse.self)
        }
    }

    private func show(_ offer: ProfileHandshakeOfferDTO) {
        let wasMade = self.offer?.state == .made
        phase = .offer(offer)
        // Someone read this phone's own code while its camera was open: what to do next is under the scanner.
        if offer.role == .shower, offer.state == .read || offer.state == .waitingForYou { scanning = false }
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
                guard !Task.isCancelled, let self, let current = offer else { return }
                do {
                    let next: ProfileHandshakeOfferDTO = try await APIClient.shared.request(ProfilePageEndpoints.handshake(id: current.id))
                    guard !Task.isCancelled else { return }
                    // The offer changed while this was asked (a code was read, a yes was said): the answer is about
                    // the one before. After a scan that was this phone's own code, which the server had just ended,
                    // and its 404 put "This handshake ended" over the person to confirm. The one held now is read next.
                    guard offer == current else { continue }
                    polling = nil
                    show(next)
                    return
                } catch APIError.notFound {
                    guard offer == current else { continue }
                    // An ended offer answers once more as ended, then 404: it is over.
                    polling = nil
                    phase = .failed("This handshake ended. Start again.", retry: true)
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
