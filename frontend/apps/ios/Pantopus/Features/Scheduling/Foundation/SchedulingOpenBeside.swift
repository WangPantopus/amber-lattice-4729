//
//  SchedulingOpenBeside.swift
//  Pantopus
//
//  What the scheduling lists share when a booking or an invoice opens beside them on a big screen
//  (`ListBesideDetail`): keeping the list in step with the open booking.
//

import SwiftUI

/// Beside a list while nothing is open. Scheduling's lists draw `BesideListNote`; Rewards still draws this one.
struct SchedulingPickNote: View {
    let icon: PantopusIcon
    let text: String

    var body: some View {
        VStack(spacing: Spacing.s2) {
            Icon(icon, size: 28, color: Theme.Color.appTextMuted)
            Text(text)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .accessibilityElement(children: .combine)
    }
}

extension View {
    /// For a booking's screen, given all it last read of the booking, its money included: beside its list, it tells the
    /// list when it is first read (the row may be older) and as soon as something done here changed it, so the row says
    /// what the page says. A pushed booking tells its list when it closes (`refreshesBookingsOnClose()`), as before.
    func tellsListBeside(booking: (some Equatable)?) -> some View {
        modifier(TellsListBeside(booking: booking))
    }

    /// For what a page open beside its list presents (a sheet, its bill): that isn't beside the list, so it keeps its
    /// own Back and Close, and closes only itself.
    func notBesideList() -> some View {
        environment(\.isOpenedBesideList, false)
            .environment(\.besideList, nil)
    }
}

private struct TellsListBeside<Booking: Equatable>: ViewModifier {
    let booking: Booking?
    @Environment(\.besideList) private var besideList
    /// The booking as last read; nil until the first read. (A screen may drop its booking while it reads again.)
    @State private var seen: Booking?

    func body(content: Content) -> some View {
        content
            .onChange(of: booking, initial: true) { _, now in
                guard let besideList, let now, now != seen else { return }
                seen = now
                besideList.itemChanged()
            }
    }
}
