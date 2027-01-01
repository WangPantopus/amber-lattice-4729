//
//  ReinventedPulseDidntLoad.swift
//  Pantopus
//
//  Pulse's list when it couldn't be read: why, and "Try again". A Moment that wasn't posted waits over it, since without
//  a connection this is all of Pulse that shows; the two scroll then, as the list does, so neither is cut off on the
//  half-open sheet.
//

import SwiftUI

struct ReinventedPulseDidntLoad: View {
    let message: String
    let onTryAgain: @MainActor () async -> Void
    @State private var unsent = MomentsUnsent.shared

    var body: some View {
        if unsent.waiting.isEmpty {
            why.padding(.top, Spacing.s5)
        } else {
            ScrollView {
                VStack(spacing: Spacing.s5) {
                    MomentsUnsentCard().padding(.horizontal, Spacing.s3)
                    why
                }
                .padding(.top, Spacing.s5)
                // Clear of the tab bar, as under the list's last row.
                .padding(.bottom, 120)
                .modifier(ReinventedRaisesSheet())
            }
        }
    }

    private var why: some View {
        EmptyState(
            icon: .alertTriangle,
            headline: "Pulse didn't load",
            subcopy: message,
            cta: EmptyState.CTA(title: "Try again") { await onTryAgain() }
        )
    }
}
