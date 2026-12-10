//
//  ToPayCountStore.swift
//  Pantopus
//
//  The number beside the side menu's "To pay" row (founder, 2026-12-03): the
//  invoices and requests the person was sent and hasn't paid. Read at launch,
//  back in the foreground, each time the menu opens, when an invoice or a
//  request notice or push arrives, and when the "To pay" list or an invoice
//  is read again. A failed read keeps the last count.
//

import Logging
import SwiftUI

extension Notification.Name {
    /// An invoice or a person's request changed: chat cards read their state again.
    static let moneyCardsChanged = Notification.Name("app.pantopus.moneyCardsChanged")
}

@Observable
@MainActor
final class ToPayCountStore {
    static let shared = ToPayCountStore()

    /// Unpaid invoices and requests sent to the person.
    private(set) var count = 0

    private let api: APIClient
    private let logger = Logger(label: "app.pantopus.ios.ToPayCount")
    private var refreshTask: Task<Void, Never>?
    /// Bumped on reset, so a read that started for the last account is dropped.
    private var generation = 0

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// Invoice, request and quote notices and pushes (`invoice_received`, `money_request_received`, `quote_accepted` …).
    nonisolated static func isMoneyNotice(_ type: String?) -> Bool {
        guard let type = type?.lowercased() else { return false }
        return type.hasPrefix("invoice_") || type.hasPrefix("money_request") || type.hasPrefix("quote_")
    }

    /// Reads the count again; a newer read replaces one still in flight.
    func refresh() {
        guard case .signedIn = AuthManager.shared.state else { return }
        refreshTask?.cancel()
        let readGeneration = generation
        refreshTask = Task { [weak self, api] in
            do {
                let response: ToPayCountResponse = try await api.request(MoneyEndpoints.toPayCount())
                guard !Task.isCancelled, let self, readGeneration == generation else { return }
                count = max(response.count, 0)
            } catch {
                guard !Task.isCancelled else { return }
                self?.logger.warning("To pay count refresh failed: \(error)")
            }
        }
    }

    /// An invoice or a request changed (a notice, a push, a payment made here):
    /// the number reads again, and every card on screen reads its state again.
    func moneyChanged() {
        refresh()
        NotificationCenter.default.post(name: .moneyCardsChanged, object: nil)
    }

    /// The "To pay" list read every row itself: the number follows it.
    func apply(unpaid: Int) {
        refreshTask?.cancel()
        count = max(unpaid, 0)
    }

    /// Sign-out: the next account starts from nothing.
    func reset() {
        generation += 1
        refreshTask?.cancel()
        refreshTask = nil
        count = 0
    }
}

/// Keeps the side menu's "To pay" number: read for each account that signs
/// in, back in the foreground, and each time the menu opens.
private struct ToPayCountUpdates: ViewModifier {
    let drawer: NavigationDrawerViewModel
    let menuOpen: Bool
    let account: String?
    @Environment(\.scenePhase) private var scenePhase
    private let store = ToPayCountStore.shared

    func body(content: Content) -> some View {
        content
            .task(id: account) {
                store.reset()
                if account != nil { store.refresh() }
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { store.refresh() }
            }
            .onChange(of: menuOpen) { _, open in
                if open { store.refresh() }
            }
            .onChange(of: store.count, initial: true) { _, count in drawer.toPayCount = count }
    }
}

extension View {
    func toPayCount(drawer: NavigationDrawerViewModel, menuOpen: Bool, account: String?) -> some View {
        modifier(ToPayCountUpdates(drawer: drawer, menuOpen: menuOpen, account: account))
    }
}
