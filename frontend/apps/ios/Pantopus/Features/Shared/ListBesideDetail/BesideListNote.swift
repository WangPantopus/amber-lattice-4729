//
//  BesideListNote.swift
//  Pantopus
//
//  What stands beside a list on a big screen while nothing is open: what the
//  list is, with its icon in a circle as in Messages and Mail, what a tap
//  does, up to three counts the list already has, and the list's own main
//  action. Nothing is read for it. `ListOfRowsView` and `SearchListShell` fill
//  it in by themselves (`opensBeside`); a hand-made list gives it to its
//  `ListBesideDetail` as the placeholder, which centers it beside the Duo's
//  fold. Never on a phone or the closed Duo: they have no side beside a list.
//

import SwiftUI

/// The side beside a list while nothing is open. Never an item opened by itself where opening marks it read or seen.
struct BesideListNote: View {
    /// A count the list already knows: "3 Active".
    struct Count: Hashable, Identifiable {
        let label: String
        let value: Int

        var id: String {
            label
        }
    }

    /// The list's own main action, by its own name: "Start a poll".
    struct Action {
        let title: String
        var identifier = "besideListNoteAction"
        let handler: @MainActor () -> Void
    }

    let icon: PantopusIcon
    /// What the list holds: "Polls". Nil for the line alone.
    var title: String?
    /// What a tap does: "Pick a poll to see it here."
    let line: String
    /// Up to three; more are left out.
    var counts: [Count] = []
    var action: Action?
    /// Names the words for tests and VoiceOver's tools.
    var identifier = "besideListNote"

    /// Whole where it fits; with the keyboard up in a low window, the icon and the words alone.
    var body: some View {
        ViewThatFits(in: .vertical) {
            note(whole: true)
            note(whole: false)
        }
    }

    private func note(whole: Bool) -> some View {
        VStack(spacing: Spacing.s5) {
            VStack(spacing: Spacing.s3) {
                Icon(icon, size: 30, strokeWidth: 1.8, color: Theme.Color.primaryInk)
                    .frame(width: 72, height: 72)
                    .background(Theme.Color.primary50)
                    .clipShape(Circle())
                if let title {
                    Text(title)
                        .scaledFont(20, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                }
                if !line.isEmpty {
                    Text(line)
                        .scaledFont(title == nil ? 17 : 14, weight: title == nil ? .semibold : .regular)
                        .foregroundStyle(title == nil ? Theme.Color.appText : Theme.Color.appTextSecondary)
                }
                if whole, !counts.isEmpty {
                    countTiles
                        .padding(.top, Spacing.s2)
                }
            }
            .multilineTextAlignment(.center)
            // Read once, as one: the list, the line, the counts.
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier(identifier)
            if whole, let action {
                PrimaryButton(title: action.title) { action.handler() }
                    .frame(maxWidth: 260)
                    .accessibilityIdentifier(action.identifier)
            }
        }
        .frame(maxWidth: 360)
        .fixedSize(horizontal: false, vertical: true)
        .padding(Spacing.s5)
    }

    /// Level tiles in a row; under each other where a label doesn't fit on its line.
    private var countTiles: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s2) { tiles }
            VStack(spacing: Spacing.s2) { tiles }
        }
    }

    private var tiles: some View {
        ForEach(counts.prefix(3)) { count in
            VStack(spacing: 2) {
                Text(count.value, format: .number)
                    .scaledFont(20, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                Text(count.label)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .frame(minWidth: 92)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorderSubtle, lineWidth: 1)
            )
        }
    }
}

// MARK: - From a shared list

extension BesideListNote {
    /// The note of a `ListOfRowsView`: no title, its bar says it. Its tabs' counts and its + button as the list gives them.
    @MainActor
    init(icon: PantopusIcon, line: String, counts: [Count], fab: FABAction?) {
        self.init(
            icon: icon,
            line: line,
            counts: counts,
            action: fab.map { fab in
                Action(title: Self.name(of: fab), identifier: "listOfRowsBesideAction", handler: fab.handler)
            },
            identifier: "listOfRowsBesidePlaceholder"
        )
    }

    /// Its tabs' counts, once they are read.
    @MainActor
    static func counts(of list: some ListOfRowsDataSource) -> [Count] {
        list.tabs.compactMap { tab in tab.count.map { Count(label: tab.label, value: $0) } }
    }

    private static func name(of fab: FABAction) -> String {
        if case let .extendedNav(label) = fab.variant { return label }
        return fab.accessibilityLabel
    }

    /// The icon of the first row that has one; nil for rows with photos or without a picture.
    static func rowIcon(of state: ListOfRowsState) -> PantopusIcon? {
        guard case let .loaded(sections, _) = state else { return nil }
        for row in sections.lazy.flatMap(\.rows) {
            switch row.leading {
            case let .icon(icon, _): return icon
            case let .typeIcon(icon, _, _): return icon
            case let .categoryGradientIcon(icon, _): return icon
            default: continue
            }
        }
        return nil
    }
}
