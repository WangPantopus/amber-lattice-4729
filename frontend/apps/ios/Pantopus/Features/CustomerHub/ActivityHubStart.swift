//
//  ActivityHubStart.swift
//  Pantopus
//
//  The two ways to start under a segment of "Orders, bookings & rewards" with nothing in it, as Active's welcome has
//  them: "Explore local shops & services" and "Pay or request money". Nothing where the same screen stands on its own.
//

import SwiftUI

/// Where the two go, given by the hub.
struct ActivityHubStart {
    let explore: @MainActor () -> Void
    let payOrRequest: @MainActor () -> Void
}

private struct ActivityHubStartKey: EnvironmentKey {
    static var defaultValue: ActivityHubStart? {
        nil
    }
}

extension EnvironmentValues {
    /// Where an empty segment's two buttons go; nil outside the hub.
    var activityHubStart: ActivityHubStart? {
        get { self[ActivityHubStartKey.self] }
        set { self[ActivityHubStartKey.self] = newValue }
    }
}

struct ActivityHubStartButtons: View {
    @Environment(\.activityHubStart) private var start

    var body: some View {
        if let start {
            VStack(spacing: Spacing.s2) {
                PrimaryButton(title: "Explore local shops & services") { start.explore() }
                    .accessibilityIdentifier("activityHub.start.explore")
                GhostButton(title: "Pay or request money") { start.payOrRequest() }
                    .accessibilityIdentifier("activityHub.start.pay")
            }
            .padding(.horizontal, Spacing.s4)
            .frame(maxWidth: 560)
            // On the side of the half-folded Duo's crease the note above them takes.
            .besideFold()
            .frame(maxWidth: .infinity)
        }
    }
}
