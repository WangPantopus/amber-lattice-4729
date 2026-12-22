//
//  WizardCTAs.swift
//  Pantopus
//
//  The buttons in the row under a wizard's step (`WizardShell`).
//

import SwiftUI

/// Content-hugging outlined ghost with a leading icon — the A12.8 dual
/// CTA's "Pick category" affordance. Distinct from `GhostButton` (full
/// width, text only) so the adjacent primary keeps the wider flex.
struct WizardIconGhostCTA: View {
    let title: String
    let icon: PantopusIcon
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                Icon(icon, size: 16, strokeWidth: 2.2, color: Theme.Color.appTextSecondary)
                Text(title)
                    .scaledFont(PantopusTextStyle.body.size)
                    .foregroundStyle(Theme.Color.appText)
            }
            .padding(.horizontal, Spacing.s4)
            .frame(minHeight: 44)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityAddTraits(.isButton)
    }
}

/// Primary CTA used by the wizard sticky row. Mirrors the geometry and
/// loading/disabled behaviour of `PrimaryButton` but takes an explicit
/// `tint` + `shadow` so the wizard can paint the button in the current
/// identity pillar (sky / home / business / warm-amber).
@MainActor
struct WizardPrimaryCTA: View {
    let title: String
    let isLoading: Bool
    let isEnabled: Bool
    let tint: Color
    let shadow: PantopusShadow
    var style: WizardPrimaryCTAStyle = .filled
    let action: () async -> Void

    var body: some View {
        Button {
            Task { await action() }
        } label: {
            ZStack {
                Text(title)
                    .scaledFont(PantopusTextStyle.body.size)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .opacity(isLoading ? 0 : 1)
                if isLoading {
                    ProgressView().tint(style == .filled ? Theme.Color.appTextInverse : tint)
                }
            }
            .foregroundStyle(style == .filled ? Theme.Color.appTextInverse : Theme.Color.appText)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            .frame(minHeight: 44)
            .background(style == .filled ? tint : Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay {
                if style == .outlined {
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                }
            }
            .pantopusShadow(style == .filled ? shadow : PantopusShadow(color: .clear, opacity: 0, radius: 0, x: 0, y: 0))
            .opacity(isEnabled ? 1 : 0.5)
            .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .disabled(!isEnabled || isLoading)
        .accessibilityLabel(title)
        .accessibilityAddTraits(.isButton)
    }
}

/// What a wizard's main button shares.
struct WizardShare {
    let isPresented: Binding<Bool>
    let items: @MainActor () -> [Any]
}

/// The share sheet on the main button itself, so an iPad's popover points at it.
struct WizardShareSheet: ViewModifier {
    let share: WizardShare?

    func body(content: Content) -> some View {
        if let share {
            content.systemShareSheet(isPresented: share.isPresented, items: share.items)
        } else {
            content
        }
    }
}
