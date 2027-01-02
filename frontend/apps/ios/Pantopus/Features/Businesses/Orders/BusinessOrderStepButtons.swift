//
//  BusinessOrderStepButtons.swift
//  Pantopus
//
//  The buttons under a ticket of an order the shop brings or ships: what to do next, and the quiet words below it.
//

import SwiftUI

/// What to do next, the width of the ticket.
@MainActor
struct BusinessStepButton: View {
    let title: String
    let identifier: String
    let isMain: Bool
    let isBusy: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .scaledFont(isMain ? 17 : 15, weight: isMain ? .bold : .semibold)
                .multilineTextAlignment(.center)
                .foregroundStyle(isMain ? Theme.Color.appTextInverse : Theme.Color.appText)
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s2)
                .frame(maxWidth: .infinity, minHeight: isMain ? 54 : 48)
                .background(
                    isMain ? Theme.Color.businessSolid : Theme.Color.appSurface,
                    in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(isMain ? Color.clear : Theme.Color.appBorder, lineWidth: 1)
                )
                .opacity(isBusy ? 0.6 : 1)
                .pointerLift()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

/// Words that do something less often needed.
@MainActor
struct BusinessStepLink: View {
    let title: String
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .multilineTextAlignment(.leading)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}
