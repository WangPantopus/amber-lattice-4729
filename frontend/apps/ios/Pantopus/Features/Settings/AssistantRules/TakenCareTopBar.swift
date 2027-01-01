//
//  TakenCareTopBar.swift
//  Pantopus
//
//  The bar of "Taken care of", of one thing on it and of "Needs you": Back, the title beside it, and at most one quiet
//  button at the end ("Pause all"). A larger title than Settings' bar, as the design draws it. The button moves to its
//  own line once it doesn't fit beside the title, and at the accessibility text sizes the title does too.
//

import SwiftUI

struct TakenCareTopBar: View {
    let title: String
    var subtitle: String?
    /// Beside its list a page has no Back.
    let onBack: @MainActor () -> Void
    var button: Button?
    /// `subtitle` names a place, and "Change" stands behind it.
    var place: Place?
    /// At the accessibility text sizes only Back stays up here: the page puts `scrolling` first in what it scrolls.
    var titleScrolls = false

    struct Place {
        var isEnabled = true
        let onChange: @MainActor () -> Void
    }

    struct Button {
        let title: String
        let icon: PantopusIcon
        var isBusy = false
        var isEnabled = true
        var identifier = "takenCare.bar.button"
        let action: @MainActor () -> Void
    }

    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.isOpenedBesideList) private var isBeside

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if typeSize.isAccessibilitySize {
                if !isBeside { back }
                if !titleScrolls { largeWords.padding(.horizontal, Spacing.s4) }
            } else {
                ViewThatFits(in: .horizontal) {
                    line(withButton: true)
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        line(withButton: false)
                        if let button { pill(button, fills: false).padding(.leading, Spacing.s4) }
                    }
                }
            }
        }
        .padding(.vertical, isEmpty ? Spacing.s0 : Spacing.s2)
        .frame(maxWidth: .infinity, minHeight: isEmpty ? 0 : 60, alignment: .leading)
        .background(Theme.Color.appBg)
        .topBarSpansWindow()
    }

    /// Beside its list, with its title in the page: nothing is left up here.
    private var isEmpty: Bool {
        typeSize.isAccessibilitySize && titleScrolls && isBeside
    }

    /// The title and the button as the page's first lines, at the accessibility text sizes; nothing at the others.
    var scrolling: some View {
        TakenCareScrollingTitle(bar: self)
    }

    fileprivate var largeWords: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            words
            if let button { pill(button, fills: true) }
        }
    }

    private func line(withButton: Bool) -> some View {
        HStack(alignment: .center, spacing: Spacing.s0) {
            if isBeside {
                Color.clear.frame(width: Spacing.s4, height: 1)
            } else {
                back
            }
            words
                .layoutPriority(1)
            Spacer(minLength: Spacing.s2)
            if withButton, let button { pill(button, fills: false).padding(.trailing, Spacing.s4) }
        }
    }

    private var back: some View {
        SwiftUI.Button(action: onBack) {
            Icon(.chevronLeft, size: 24, strokeWidth: 2.2, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Back")
        .accessibilityIdentifier("takenCare.back")
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title)
                .scaledFont(22, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            if let subtitle, let place {
                NearLine(label: subtitle, isEnabled: place.isEnabled, onChange: place.onChange)
            } else if let subtitle {
                Text(subtitle)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func pill(_ button: Button, fills: Bool) -> some View {
        SwiftUI.Button(action: button.action) {
            HStack(spacing: Spacing.s2) {
                if !typeSize.isAccessibilitySize {
                    Icon(button.icon, size: 15, strokeWidth: 2.4, color: Theme.Color.appText)
                        .accessibilityHidden(true)
                }
                Text(button.title)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: !fills, vertical: true)
            }
            .opacity(button.isBusy ? 0 : 1)
            .overlay { if button.isBusy { ProgressView().controlSize(.small) } }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, 10)
            .frame(maxWidth: fills ? .infinity : nil, minHeight: 44)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: fills ? Radii.xl : 22, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: fills ? Radii.xl : 22, style: .continuous)
                    .strokeBorder(Theme.Color.appBorderStrong, lineWidth: 1)
            )
            .contentShape(Rectangle())
            .pointerLift(cornerRadius: 22)
        }
        .buttonStyle(.plain)
        .disabled(button.isBusy || !button.isEnabled)
        .opacity(button.isEnabled ? 1 : 0.45)
        .accessibilityIdentifier(button.identifier)
    }
}

private struct TakenCareScrollingTitle: View {
    let bar: TakenCareTopBar
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            bar.largeWords
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, Spacing.s2)
        }
    }
}
