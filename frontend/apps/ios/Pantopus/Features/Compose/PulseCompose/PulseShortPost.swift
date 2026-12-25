//
//  PulseShortPost.swift
//  Pantopus
//
//  The short Post's own parts (`PulseComposeViewModel+Short`): who sees it and its kind, each a pill that opens its few
//  options, and "Where is this?" when Post is pressed before a place is known.
//

import SwiftUI

/// Who sees it, and what kind of post it is. Its two pills stand in the row that holds them.
struct PulseShortPostChoices: View {
    let short: PulseShortPostState
    let onChange: (PulseShortPostChange) -> Void

    var body: some View {
        Menu {
            Section("Who sees it") {
                choice("People near me", isOn: short.audience == .here) { onChange(.here) }
                ForEach(short.homes) { home in
                    let label = short.homes.count > 1 ? "People near my home in \(home.label)" : "People near my home"
                    choice(label, isOn: short.audience == .home(home.id)) { onChange(.home(home)) }
                }
                choice("My connections", isOn: short.audience == .connections) { onChange(.connections) }
            }
        } label: {
            PulseShortPostPill(
                icon: short.audience == .connections ? .link : .users,
                label: short.isLocating ? "Finding your area…" : short.audienceLabel,
                opens: true
            )
        }
        .accessibilityLabel("Who sees it: \(short.audienceLabel)")
        .accessibilityHint("Change")
        .accessibilityIdentifier("shortPostAudience")
        if let kind = short.kind {
            Menu {
                Section("Kind of post") {
                    ForEach(PulseComposePurpose.allCases) { purpose in
                        choice(purpose.shownLabel, isOn: purpose == kind) { onChange(.kind(purpose)) }
                    }
                }
            } label: {
                PulseShortPostPill(icon: kind.icon, label: kind.shownLabel, opens: true)
            }
            .accessibilityLabel("Kind of post: \(kind.shownLabel)")
            .accessibilityHint("Change")
            .accessibilityIdentifier("shortPostKind")
        }
    }

    /// A tick on the one it has now.
    private func choice(_ label: String, isOn: Bool, action: @escaping () -> Void) -> some View {
        Toggle(label, isOn: Binding(get: { isOn }, set: { _ in action() }))
    }
}

/// One pill: an icon, a word or two, and an arrow when it opens options.
struct PulseShortPostPill: View {
    let icon: PantopusIcon
    let label: String
    var opens = false

    var body: some View {
        HStack(spacing: Spacing.s1) {
            Icon(icon, size: 14, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                // Some of these symbols are wider than the square they are sized by.
                .frame(minWidth: 20)
            Text(label)
                .pantopusTextStyle(.small)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
            if opens { Icon(.chevronDown, size: 14, strokeWidth: 2, color: Theme.Color.appTextSecondary) }
        }
        .padding(.horizontal, 10)
        .frame(minHeight: 36)
        .background(Theme.Color.appSurface)
        .clipShape(Capsule())
        .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
        // 44 pt to the finger.
        .padding(.vertical, Spacing.s1)
        .contentShape(Rectangle())
        .pointerHighlight(cornerRadius: Radii.pill)
    }
}

/// Post was pressed before a place was known. An answer sends it.
struct PulseShortPostWhere: View {
    static let question = "Where is this? People near there will see your post."

    let short: PulseShortPostState
    let onChange: (PulseShortPostChange) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Where is this?")
                .pantopusTextStyle(.body)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Text("People near there will see your post.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if let error = short.placeError {
                Text(error)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ClaimChipFlow(spacing: Spacing.s2) {
                way(short.isLocating ? "Finding your area…" : "Use my location", isMain: true, id: "here") {
                    onChange(.posting(.here))
                }
                .disabled(short.isLocating)
                ForEach(short.homes) { home in
                    way(short.homes.count > 1 ? "Near my home in \(home.label)" : "Near my home", id: "home") {
                        onChange(.posting(.home(home)))
                    }
                }
                way("Only my connections", id: "connections") { onChange(.posting(.connections)) }
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("shortPostWhere")
    }

    private func way(_ label: String, isMain: Bool = false, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .pantopusTextStyle(.small)
                .fontWeight(.semibold)
                .foregroundStyle(isMain ? Theme.Color.appTextInverse : Theme.Color.appText)
                .lineLimit(1)
                .padding(.horizontal, Spacing.s4)
                .frame(minHeight: 44)
                .background(isMain ? Theme.Color.primarySolid : Theme.Color.appSurface)
                .clipShape(Capsule())
                .overlay(Capsule().stroke(isMain ? .clear : Theme.Color.appBorder, lineWidth: 1))
                .contentShape(Capsule())
                .pointerControl(filled: isMain, cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("shortPostWhere_\(id)")
    }
}

extension PulseComposePurpose {
    /// Its icon in the composer.
    var icon: PantopusIcon {
        switch self {
        case .ask: .helpCircle
        case .headsUp: .megaphone
        case .recommend: .star
        case .lostFound: .search
        case .localUpdate: .fileText
        case .neighborhoodWin: .crown
        case .visitorGuide: .compass
        case .event: .calendar
        case .deal: .tag
        }
    }
}

extension PulseComposeContentActions {
    /// The short Post's choices; any other composer's actions as they were.
    func withShortPost(of viewModel: PulseComposeViewModel) -> PulseComposeContentActions {
        guard viewModel.opensOnWords else { return self }
        var actions = self
        actions.onShortPost = { change in Task { await viewModel.change(change) } }
        return actions
    }
}
