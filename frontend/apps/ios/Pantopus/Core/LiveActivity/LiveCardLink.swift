//
//  LiveCardLink.swift
//  Pantopus
//
//  Tells the server which cards this phone shows (a pickup order's, a task's), so that it can keep them in step while
//  the app is closed (`backend/services/liveCards.js`). iOS gives every card a push token of its own, and may change it:
//  each one is sent. The answer says where things stand now, so a card that missed something catches up.
//

import ActivityKit
import Foundation

@MainActor
final class LiveCardLink {
    static let shared = LiveCardLink()

    /// How long a finished card stays on the Lock Screen when nobody opens the app (`FINISHED_MS` on the server).
    static let lingers: TimeInterval = 20 * 60
    /// The waits before each try at sending a token: offline, or the server away. The app is paused soon after it
    /// leaves the screen, and goes on waiting when it is back.
    private static let tries: [TimeInterval] = [0, 3, 15, 60, 300]

    private var watches: [String: Task<Void, Never>] = [:]
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// Follows a card until it is gone. Asking again about the same card changes nothing.
    func follow<Attributes: ActivityAttributes & Sendable>(_ card: Activity<Attributes>, as kind: LiveCardKind, about subjectId: String)
        where Attributes.ContentState: Sendable {
        guard watches[card.id] == nil else { return }
        let id = card.id
        watches[id] = Task { [weak self] in
            let tokens = Task { [weak self] in
                await self?.sendTokens(of: card, as: kind, about: subjectId)
            }
            await withTaskCancellationHandler {
                for await state in card.activityStateUpdates where state == .ended || state == .dismissed {
                    // Swiped away while it was going on: the server stops telling it. (One that ended was let go already.)
                    if state == .dismissed, !Task.isCancelled { await self?.forget(kind, subjectId) }
                    break
                }
            } onCancel: {
                tokens.cancel()
            }
            tokens.cancel()
            self?.watches[id] = nil
        }
    }

    /// Sign-out: the server lets this phone's cards go with the session, so nothing is sent.
    func stop() {
        watches.values.forEach { $0.cancel() }
        watches = [:]
    }

    // MARK: - The token

    private func sendTokens<Attributes: ActivityAttributes & Sendable>(
        of card: Activity<Attributes>, as kind: LiveCardKind, about subjectId: String
    ) async where Attributes.ContentState: Sendable {
        var sent: Data?
        if let token = card.pushToken {
            await send(token, of: card, as: kind, about: subjectId)
            sent = token
        }
        for await token in card.pushTokenUpdates where token != sent {
            await send(token, of: card, as: kind, about: subjectId)
            sent = token
        }
    }

    private func send<Attributes: ActivityAttributes & Sendable>(
        _ token: Data, of card: Activity<Attributes>, as kind: LiveCardKind, about subjectId: String
    ) async where Attributes.ContentState: Sendable {
        let endpoint = LiveCardEndpoints.follow(kind: kind, subjectId: subjectId, token: token.map { String(format: "%02x", $0) }.joined())
        for wait in Self.tries {
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
            guard !Task.isCancelled else { return }
            do {
                let answer: LiveCardResponse<Attributes.ContentState> = try await api.request(endpoint)
                guard !Task.isCancelled else { return }
                await Self.show(answer.card, on: card)
                return
            } catch APIError.notFound, APIError.decoding, is CancellationError {
                // A server from before live cards: this one follows only while the app is open.
                return
            } catch {
                continue
            }
        }
    }

    private func forget(_ kind: LiveCardKind, _ subjectId: String) async {
        _ = try? await api.request(LiveCardEndpoints.forget(kind: kind, subjectId: subjectId))
    }

    // MARK: - The card

    /// Puts a card up. Nil when iOS won't (the app isn't on screen, or the person has live cards off).
    static func put<Attributes: ActivityAttributes & Sendable>(
        up attributes: Attributes, _ content: ActivityContent<Attributes.ContentState>
    ) -> Activity<Attributes>? {
        // Without a push token it still follows while the app is open.
        (try? Activity.request(attributes: attributes, content: content, pushType: .token))
            ?? (try? Activity.request(attributes: attributes, content: content))
    }

    /// Puts what the server said on the card.
    private static func show<Attributes: ActivityAttributes & Sendable>(
        _ now: LiveCardDTO<Attributes.ContentState>, on card: Activity<Attributes>
    ) async where Attributes.ContentState: Sendable {
        guard let state = now.state else {
            if now.over { await card.end(nil, dismissalPolicy: .immediate) }
            return
        }
        let content = ActivityContent(state: state, staleDate: now.staleAt)
        if now.over {
            await card.end(content, dismissalPolicy: .after(Date().addingTimeInterval(lingers)))
        } else if card.content.state != state {
            await card.update(content)
        }
    }
}
