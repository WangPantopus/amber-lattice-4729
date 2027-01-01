//
//  TakenCareParts.swift
//  Pantopus
//
//  The pieces "Taken care of" is drawn with: a heading with its quiet link, a row, the page's shape while it loads, and
//  the note that everything is paused.
//

import SwiftUI

/// "Coming up", "Done today" with "Earlier" at its end.
struct TakenCareHeading: View {
    let title: String
    var action: Action?
    @Environment(\.dynamicTypeSize) private var typeSize

    struct Action {
        let title: String
        let identifier: String
        let run: @MainActor () -> Void
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Text(title)
                .scaledFont(18, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
                .frame(maxWidth: .infinity, alignment: .leading)
            // At the largest sizes it is a button of its own under the rows.
            if let action, !typeSize.isAccessibilitySize {
                Button(action: action.run) {
                    Text(action.title)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .padding(.vertical, -12)
                .accessibilityIdentifier(action.identifier)
            }
        }
        .padding(.horizontal, 2)
        .padding(.top, Spacing.s5)
        .padding(.bottom, 10)
    }
}

/// One thing: its picture, its name, and what happens next. "Turn on" stands at the end of one that is off.
struct TakenCareRow: View {
    let look: NeedsYouLook
    let title: String
    var line: String?
    /// How often it happens, at the end: "Weekdays".
    var badge: String?
    var isOpen = false
    /// Opens nothing: words alone.
    var opens = true
    /// A button at its end, in place of the chevron.
    var button: RowButton?
    /// It rests while everything is paused.
    var isMuted = false
    /// Tapped, and being asked about: the chevron makes way for that.
    var isWorking = false
    /// A decision is missing, in the word its deal has everywhere.
    var mark: DealBadge?
    let identifier: String
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    struct RowButton {
        let title: String
        var isBusy = false
        var isEnabled = true
        let action: () -> Void
    }

    var body: some View {
        if let button, !typeSize.isAccessibilitySize {
            // Under the words where they would be squeezed beside it: "Open notification settings".
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .center, spacing: Spacing.s2) {
                    row.frame(minWidth: Self.leastWords, idealWidth: Self.leastWords, maxWidth: .infinity)
                    small(button)
                }
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    row
                    small(button)
                        .padding(.leading, 50)
                        .padding(.top, -Spacing.s2)
                }
            }
        } else {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                row
                if let button { small(button).padding(.bottom, Spacing.s2) }
            }
        }
    }

    /// The least room the picture and the words need beside a button.
    private static let leastWords: CGFloat = 210

    @ViewBuilder private var row: some View {
        if opens {
            Button(action: onOpen) {
                content
                    .openedBesideMark(isOpen)
                    .contentShape(Rectangle())
                    .pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(isOpen ? .isSelected : [])
            .accessibilityIdentifier(identifier)
        } else {
            content
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier(identifier)
        }
    }

    private func small(_ button: RowButton) -> some View {
        Button(action: button.action) {
            Text(button.title)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                // At the largest sizes it has the row's width to itself and wraps there: "Open notification settings".
                .fixedSize(horizontal: !typeSize.isAccessibilitySize, vertical: true)
                .multilineTextAlignment(.leading)
                .opacity(button.isBusy ? 0 : 1)
                .overlay { if button.isBusy { ProgressView().controlSize(.small) } }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .disabled(button.isBusy || !button.isEnabled)
        .opacity(button.isEnabled ? 1 : 0.45)
        .accessibilityLabel("\(button.title), \(title)")
        .accessibilityIdentifier("\(identifier).button")
    }

    private var content: some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            if !typeSize.isAccessibilitySize { picture }
            words
            if let badge, !typeSize.isAccessibilitySize {
                HStack(spacing: Spacing.s1) {
                    Icon(.repeat2, size: 14, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    Text(badge)
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize()
                }
            }
            if isWorking {
                ProgressView().controlSize(.small)
            } else if opens, button == nil {
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, Spacing.s3)
        .frame(minHeight: 48)
    }

    private var picture: some View {
        RoundedRectangle(cornerRadius: 11, style: .continuous)
            .fill(look.background)
            .frame(width: 38, height: 38)
            .overlay(Icon(look.icon, size: 18, strokeWidth: 2.1, color: look.tint))
            .opacity(isMuted ? 0.5 : 1)
            .accessibilityHidden(true)
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(isMuted ? Theme.Color.appTextSecondary : Theme.Color.appText)
            if let line, !line.isEmpty {
                Text(line)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if mark != nil { DealBadgeLabel(badge: mark).padding(.top, 3) }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The divider between rows starts at their words, as the design draws it.
struct TakenCareDivider: View {
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        PlaceRowDivider()
            .padding(.leading, typeSize.isAccessibilitySize ? 0 : 50)
    }
}

/// The page's shape before its first answer.
struct TakenCareSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            group(title: TakenCareSentences.comingUp, rows: [130, 150, 110, 170])
            group(title: TakenCareSentences.doneToday, rows: [120, 140])
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading what Pantopus is taking care of")
        .accessibilityIdentifier("takenCare.loading")
    }

    private func group(title: String, rows: [CGFloat]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            TakenCareHeading(title: title)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(rows, id: \.self) { width in
                    if width != rows.first { TakenCareDivider() }
                    HStack(spacing: Spacing.s3) {
                        Shimmer(width: 38, height: 38, cornerRadius: 11)
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            Shimmer(width: width, height: 15, cornerRadius: Radii.sm)
                            Shimmer(width: width + 40, height: 12, cornerRadius: Radii.sm)
                        }
                        Spacer(minLength: Spacing.s0)
                    }
                    .padding(.vertical, Spacing.s3)
                }
            }
        }
    }
}

/// Everything is paused: what has stopped, and what goes on.
struct TakenCarePausedNote: View {
    let words: String

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            Text(words)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.vertical, Spacing.s4)
        }
        .padding(.top, Spacing.s3)
        .accessibilityIdentifier("takenCare.paused")
    }
}

extension View {
    /// The row whose page stands beside the list: a soft tint a little past its words.
    func openedBesideMark(_ isOpen: Bool) -> some View {
        background {
            if isOpen {
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .fill(Theme.Color.primary50)
                    .padding(.horizontal, -Spacing.s2)
                    .padding(.vertical, Spacing.s1)
                    .accessibilityHidden(true)
            }
        }
    }
}

/// Last on the page: a look back in the month after, and what Pantopus remembers. Both are quiet.
struct TakenCareLast: View {
    let recap: DealRecapRow?
    let onRecap: (String) -> Void
    let onMemory: () -> Void

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            if let recap {
                TakenCareRow(
                    look: NeedsYouLook(.calendar, Theme.Color.appTextSecondary, Color.clear),
                    title: recap.title,
                    identifier: "takenCare.recap"
                ) { onRecap(recap.link) }
                TakenCareDivider()
            }
            TakenCareRow(
                look: NeedsYouLook(.bookmark, Theme.Color.appTextSecondary, Color.clear),
                title: TakenCareSentences.remembers,
                identifier: "takenCare.memory",
                onOpen: onMemory
            )
        }
        .padding(.top, Spacing.s5)
    }
}
