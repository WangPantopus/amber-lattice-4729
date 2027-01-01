//
//  DecisionButton.swift
//  Pantopus
//
//  The buttons of a decision, and the sentence over them when something is to be said first.
//

import SwiftUI

struct DecisionButton: View {
    let act: Decision.Act
    var side = Decision.Side.person
    let action: () -> Void

    var body: some View {
        if let maps = act.maps {
            MapsAsk { ask in
                face {
                    action()
                    ask(maps)
                }
            }
        } else {
            face(action)
        }
    }

    private func face(_ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                if act.isBusy {
                    ProgressView()
                        .tint(ink)
                        .controlSize(.small)
                } else if let icon = act.icon {
                    Icon(icon, size: 17, strokeWidth: 2.2, color: ink)
                        .accessibilityHidden(true)
                }
                Text(act.title)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(ink)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, minHeight: act.style == .quiet ? 44 : 52)
            .background(fill, in: shape)
            .overlay(shape.strokeBorder(act.style == .outlined ? Theme.Color.appBorderStrong : Color.clear, lineWidth: 1))
            .contentShape(shape)
            .pointerLift(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("decision.act.\(act.id)")
    }

    private var ink: Color {
        switch act.style {
        case .filled: act.isEnabled ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary
        case .outlined: act.isEnabled ? Theme.Color.appText : Theme.Color.appTextMuted
        case .quiet: act.isEnabled ? Theme.Color.appTextSecondary : Theme.Color.appTextMuted
        }
    }

    private var fill: Color {
        switch act.style {
        case .filled where !act.isEnabled: Theme.Color.appSurfaceSunken
        case .filled: side == .business ? Theme.Color.businessSolid : Theme.Color.primarySolid
        case .outlined: Theme.Color.appSurface
        case .quiet: Color.clear
        }
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }
}

/// "You're offline, so you can't order right now." or "You don't need to do anything."
struct DecisionNote: View {
    let note: Decision.Note

    var body: some View {
        let warns = note.tone == .warning
        HStack(alignment: .center, spacing: Spacing.s3) {
            if let icon = note.icon {
                Icon(icon, size: 19, strokeWidth: 2.1, color: warns ? Theme.Color.warning : Theme.Color.success)
                    .accessibilityHidden(true)
            }
            Text(note.words)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(warns ? Theme.Color.warning : Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 14)
        .background(warns ? Theme.Color.warningBg : Theme.Color.successBg, in: shape)
        .overlay(shape.strokeBorder(warns ? Theme.Color.warningLight : Theme.Color.successLight, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("decision.note")
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }
}
