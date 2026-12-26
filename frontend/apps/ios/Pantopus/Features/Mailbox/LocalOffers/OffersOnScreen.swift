//
//  OffersOnScreen.swift
//  Pantopus
//
//  Which pieces of the open Local Offers shelf were really on screen: at least half of a piece, for a second, with the
//  Mailbox in front of an active app. It is for the businesses' totals (never who), nothing waits for it, and a failure
//  is never shown.
//

import SwiftUI

/// Gathers the pieces that were on screen and tells the server, once for each.
@MainActor
final class OffersOnScreen {
    static let shared = OffersOnScreen()

    private var said: Set<String> = []
    private var waiting: [String] = []
    private var gathering: Task<Void, Never>?
    /// The most the server takes at once.
    private static let mostAtOnce = 40

    func note(_ deliveryId: String) {
        guard said.insert(deliveryId).inserted else { return }
        waiting.append(deliveryId)
        guard gathering == nil else { return }
        // Pieces that came on screen together go in one call.
        gathering = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(1200))
            await self?.tell()
        }
    }

    private func tell() async {
        gathering = nil
        let all = waiting
        waiting = []
        for start in stride(from: 0, to: all.count, by: Self.mostAtOnce) {
            let ids = Array(all[start..<min(start + Self.mostAtOnce, all.count)])
            do {
                _ = try await APIClient.shared.request(MailOffersEndpoints.seen(deliveryIds: ids), as: EmptyResponse.self)
            } catch {
                // Not heard: said again the next time it is on screen.
                said.subtract(ids)
            }
        }
    }
}

extension View {
    /// Notes a piece of the shelf once at least half of it has been on screen for a second.
    func notesOfferOnScreen(_ deliveryId: String) -> some View {
        modifier(OfferOnScreen(deliveryId: deliveryId))
    }
}

private struct OfferOnScreen: ViewModifier {
    let deliveryId: String
    @State private var isHalfShown = false
    /// The Mailbox is the screen in front: another tab, or a page over it, takes it away.
    @State private var isInFront = false
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: Bool.self) { piece in
                guard let window = piece.bounds(of: .scrollView(axis: .vertical)), piece.size.height > 0 else { return false }
                let shown = CGRect(origin: .zero, size: piece.size).intersection(window)
                return !shown.isNull && shown.height >= piece.size.height / 2
            } action: { isHalfShown = $0 }
            .onAppear { isInFront = true }
            .onDisappear { isInFront = false }
            .task(id: isHalfShown && isInFront && scenePhase == .active) {
                guard isHalfShown, isInFront, scenePhase == .active else { return }
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled else { return }
                OffersOnScreen.shared.note(deliveryId)
            }
    }
}
