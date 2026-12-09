//
//  BookingsChanged.swift
//  Pantopus
//
//  Keeps a list of bookings true to what was done on one of them. A list reads
//  itself again when a booking's screen closes or a bill is paid: its own
//  `.task` doesn't run again when more than one screen was open over it.
//

import SwiftUI

extension Notification.Name {
    /// A booking's screen closed, and the booking may have changed there.
    static let bookingsChanged = Notification.Name("app.pantopus.bookingsChanged")
}

extension View {
    /// For a booking's own screen: closing it has the lists read themselves again.
    func refreshesBookingsOnClose() -> some View {
        onDisappear { NotificationCenter.default.post(name: .bookingsChanged, object: nil) }
    }

    /// For a list of bookings: reads them again when one may have changed, or a bill did.
    func onBookingsChanged(_ read: @escaping @MainActor () async -> Void) -> some View {
        onReceive(NotificationCenter.default.publisher(for: .bookingsChanged)) { _ in Task { await read() } }
            .onMoneyChanged(read)
    }

    /// An invoice was paid or changed.
    func onMoneyChanged(_ read: @escaping @MainActor () async -> Void) -> some View {
        onReceive(NotificationCenter.default.publisher(for: .moneyCardsChanged)) { _ in Task { await read() } }
    }
}
