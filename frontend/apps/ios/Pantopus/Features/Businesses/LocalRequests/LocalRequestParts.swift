//
//  LocalRequestParts.swift
//  Pantopus
//
//  The small parts of the local requests' pages: a card's title, a chip, the bar with the page's buttons, and the three
//  short sheets of its settings (an example, until when it rests, a license that isn't there).
//

import SwiftUI

/// "Local requests" in Hours & booking, for whoever may send quotes, while it is on for them.
struct LocalRequestsRow: View {
    let action: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if LocalRequestFlags.shared.isOn {
                BusinessHoursTabRow(icon: .mapPin, title: "Local requests", identifier: "business.catalog.localRequests", action: action)
            }
        }
        .task { await LocalRequestFlags.shared.refresh() }
    }
}

/// A card's title, and a line under it.
struct LocalRequestHeading: View {
    let title: String
    var line: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            if let line {
                Text(line)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// One of a few choices; a check marks a chosen one, a lock one that needs a license.
struct LocalRequestChip: View {
    let label: String
    let isOn: Bool
    var needsLicense = false
    let identifier: String
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if isOn { Icon(.check, size: 15, strokeWidth: 2.4, color: Theme.Color.primary700) }
                Text(label)
                    .scaledFont(15, weight: .medium)
                    .foregroundStyle(isOn ? Theme.Color.primary700 : Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                if needsLicense { Icon(.lock, size: 13, color: Theme.Color.appTextSecondary) }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            .frame(minHeight: 44)
            .background(isOn ? Theme.Color.primary50 : Theme.Color.appSurface, in: Capsule())
            .overlay(Capsule().stroke(isOn ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: 1))
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(needsLicense ? "\(label), needs a license" : label)
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier(identifier)
    }
}

/// A page's buttons, under it while it scrolls.
struct LocalRequestBar<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(spacing: Spacing.s2, content: content)
            .padBottomActionWidth()
            // Half folded like a book, on one side of the iPhone Duo's fold; the bar itself stays full width.
            .besideFold()
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            .background(alignment: .top) {
                Theme.Color.appSurface
                    .overlay(alignment: .top) { Divider() }
                    .ignoresSafeArea(edges: .bottom)
            }
    }
}

// MARK: - The short sheets

/// A title, a line, and what there is to do: as tall as that on a big screen.
struct LocalRequestSheet<Content: View>: View {
    let title: String
    var line: String?
    let identifier: String
    let close: String
    let onClose: @MainActor () -> Void
    @ViewBuilder let content: () -> Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                HStack(alignment: .top, spacing: Spacing.s2) {
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Text(title)
                            .scaledFont(20, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                        if let line {
                            Text(line)
                                .scaledFont(14.5)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: Spacing.s0)
                    Button(action: onClose) {
                        Icon(.x, size: 20, color: Theme.Color.appTextSecondary)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                            .pointerHighlight()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(close)
                    .accessibilityIdentifier("\(identifier).close")
                }
                content()
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(Theme.Color.appSurface)
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        .closesOnEscape(close, perform: onClose)
        .accessibilityIdentifier(identifier)
    }
}

/// What a request looks like, before any came.
struct LocalRequestExampleSheet: View {
    let onClose: @MainActor () -> Void

    var body: some View {
        LocalRequestSheet(
            title: "What a request looks like",
            line: "An example, not a real task",
            identifier: "localRequests.exampleSheet",
            close: "Close",
            onClose: onClose
        ) {
            DispatchPanel {
                LocalRequestHeading(
                    title: "Hedge trim and cleanup",
                    line: "Lawn & landscaping \u{00B7} about 3 mi \u{00B7} Sat, Jan 16 \u{00B7} $95"
                )
                Text("The hedge is about 30 feet long and chest high. Please take the cuttings with you.")
                    .scaledFont(14.5)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text(
                "You see the area, not the address. You answer with a quote or pass. "
                    + "Other businesses may have the same request."
            )
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct LocalRequestPauseSheet: View {
    static let stays = "You get no new ones. Your visits and messages stay as they are."

    let onClose: @MainActor () -> Void
    let onPick: @MainActor (LocalRequestSettingsModel.Pause) -> Void

    var body: some View {
        LocalRequestSheet(
            title: "Until when?",
            line: Self.stays,
            identifier: "localRequests.pauseSheet",
            close: "Close",
            onClose: onClose
        ) {
            LocalRequestPauseChips(isOpenEnded: false, onPick: onPick)
        }
    }
}

struct LocalRequestPauseChips: View {
    /// It rests until somebody starts it again.
    let isOpenEnded: Bool
    let onPick: @MainActor (LocalRequestSettingsModel.Pause) -> Void

    var body: some View {
        ClaimChipFlow(spacing: Spacing.s2) {
            ForEach(LocalRequestSettingsModel.Pause.allCases) { pause in
                LocalRequestChip(
                    label: pause.label,
                    isOn: pause == .open && isOpenEnded,
                    identifier: "localRequests.pause.\(pause.rawValue)"
                ) { onPick(pause) }
            }
        }
    }
}

struct LocalRequestLicenseSheet: View {
    let kind: String
    let onClose: @MainActor () -> Void
    let onAdd: @MainActor () -> Void

    var body: some View {
        LocalRequestSheet(
            title: "\(kind) needs a license",
            line: "We can\u{2019}t see a license in force for this work on your business. Add it, or leave this kind out.",
            identifier: "localRequests.licenseSheet",
            close: "Close",
            onClose: onClose
        ) {
            VStack(spacing: Spacing.s2) {
                PrimaryButton(title: "Add a license") { onAdd() }
                    .accessibilityIdentifier("localRequests.license.add")
                GhostButton(title: "Leave it out") { onClose() }
                    .accessibilityIdentifier("localRequests.license.leave")
            }
        }
    }
}
