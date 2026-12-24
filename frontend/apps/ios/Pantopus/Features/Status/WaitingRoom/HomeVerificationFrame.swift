//
//  HomeVerificationFrame.swift
//  Pantopus
//
//  Renders `HomeVerificationContent` — the Verification Center frame of
//  the A18.4 room. Reuses `HaloCircle` for the status disc, then stacks
//  the headline / body / optional date card / full-width action cards
//  the way RN does (`src/app/homes/[id]/waiting-room.tsx:83-225`).
//
//  Pure presentational: every tap is handed back through `onAction`.
//  Mirrors Android `HomeVerificationFrame` in `WaitingRoomScreen.kt`.
//

import SwiftUI

struct HomeVerificationFrame: View {
    let content: HomeVerificationContent
    let onAction: @MainActor (HomeVerificationAction) -> Void
    let onDone: @MainActor () -> Void

    var body: some View {
        ScrollView {
            // Where the window holds two columns: where the home stands on the left, the ways to verify it on the
            // right. One column (phones, narrow windows) keeps this order, centering and spacing.
            WideColumns {
                HaloCircle(
                    tone: content.halo.tone,
                    icon: content.halo.icon,
                    isPulsing: content.halo.isPulsing
                )
                .padding(.top, Spacing.s2)
                .frame(maxWidth: .infinity)
                .placeColumn(.leading, order: 0)
                section(headlineBlock, .leading, order: 1)
                if let countdown = content.countdown {
                    section(countdownCard(countdown), .leading, order: 2)
                }
                section(actionStack, .trailing, order: 3)
                section(doneButton, .leading, order: 4)
            }
            .wideColumnsMargins(Spacing.s5)
            .padding(.top, Spacing.s4)
            // The stack's last spacing and its closing spacer.
            .padding(.bottom, Spacing.s4 + Spacing.s5 + Spacing.s4)
            .frame(maxWidth: .infinity)
        }
        // On a window that holds both columns the page takes the window's whole width.
        .wideColumnsScreen()
        .accessibilityIdentifier("waitingRoomVerification")
    }

    /// A section after the first, `Spacing.s5` below the one before it, filling its column and centered in it as the
    /// stack did; the first in the trailing column starts level with the halo.
    private func section(_ view: some View, _ column: PlaceColumn, order: Int) -> some View {
        view
            .frame(maxWidth: .infinity)
            .padding(.top, Spacing.s5)
            .placeColumn(column, order: order, trimsTop: column == .trailing ? Spacing.s5 : 0)
    }

    // MARK: - Slots

    private var headlineBlock: some View {
        VStack(spacing: Spacing.s2) {
            Text(content.headline)
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("verificationHeadline")
            Text(content.body)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 320)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("verificationBody")
        }
        .frame(maxWidth: .infinity)
    }

    private func countdownCard(_ countdown: HomeVerificationCountdown) -> some View {
        HStack(spacing: Spacing.s3) {
            Icon(countdown.icon, size: 20, strokeWidth: 2.2, color: Theme.Color.primaryInk)
            VStack(alignment: .leading, spacing: 2) {
                Text(countdown.label)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(countdown.value)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3 + 2)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityIdentifier("verificationCountdown")
    }

    private var actionStack: some View {
        VStack(spacing: Spacing.s2 + 2) {
            ForEach(content.actions) { action in
                Button { onAction(action) } label: {
                    actionCard(action)
                        .pointerCardHover()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("verificationAction_\(action.id)")
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("verificationActions")
    }

    private func actionCard(_ action: HomeVerificationAction) -> some View {
        HStack(spacing: Spacing.s3) {
            Icon(action.icon, size: 22, strokeWidth: 2.2, color: foreground(for: action.tone))
            VStack(alignment: .leading, spacing: 2) {
                Text(action.title)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(foreground(for: action.tone))
                    .multilineTextAlignment(.leading)
                if let subtitle = action.subtitle {
                    Text(subtitle)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.leading)
                }
            }
            Spacer(minLength: Spacing.s2)
            Icon(.chevronRight, size: 18, strokeWidth: 2.2, color: Theme.Color.appTextMuted)
        }
        .padding(Spacing.s3 + 2)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(border(for: action.tone), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private var doneButton: some View {
        Button(action: onDone) {
            Text(content.doneLabel)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity)
                .frame(height: 50)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(Theme.Color.appBorderStrong, lineWidth: 1)
                )
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("verificationDone")
    }

    // MARK: - Palette

    private func foreground(for tone: WaitingRoomActionTone) -> Color {
        switch tone {
        case .standard: Theme.Color.appText
        case .primary: Theme.Color.primary700
        case .danger: Theme.Color.error
        }
    }

    private func border(for tone: WaitingRoomActionTone) -> Color {
        switch tone {
        case .standard: Theme.Color.appBorder
        case .primary: Theme.Color.primary200
        case .danger: Theme.Color.errorLight
        }
    }
}

#Preview("Verification Center · pending postcard") {
    HomeVerificationFrame(
        content: HomeVerificationContent.make(
            status: .pendingPostcard,
            postcardExpiresAt: "2026-09-01T00:00:00Z"
        ),
        onAction: { _ in },
        onDone: {}
    )
}
