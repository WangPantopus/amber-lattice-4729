//
//  BusinessNeedsYouList.swift
//  Pantopus
//
//  What needs this member at the business, in the server's order and words: what, whose turn, until when, and a tap that
//  opens exactly that (web: NeedsYouList.tsx; Android: BusinessNeedsYou.kt). Five rows first. What couldn't be read has a
//  line of its own. A row this version has no screen for is there to read, without the arrow.
//

import SwiftUI

struct BusinessNeedsYouList: View {
    let businessId: String
    let list: BusinessNeedsYouDTO
    let isReading: Bool
    /// The columns for so many rows, as the command center lays out its own.
    let columns: (Int) -> [GridItem]
    let onRetry: @MainActor () -> Void
    @State private var showsAll = false

    private static let first = 5

    var body: some View {
        let shown = showsAll ? list.items : Array(list.items.prefix(Self.first))
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("What needs you")
                .scaledFont(16, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            if !shown.isEmpty {
                LazyVGrid(columns: columns(shown.count), alignment: .leading, spacing: Spacing.s2) {
                    ForEach(shown) { need in row(need) }
                }
            }
            if list.items.count > shown.count {
                Button("Show \(list.items.count - shown.count) more") { showsAll = true }
                    .buttonStyle(.plain)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .accessibilityIdentifier("business.home.needsYou.more")
            }
            if !list.unread.isEmpty {
                BusinessNeedsYouNotice(
                    lines: list.unread.map(\.line),
                    isReading: isReading,
                    identifier: "business.home.needsYou.unread",
                    onRetry: onRetry
                )
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("business.home.needsYou")
    }

    @ViewBuilder
    private func row(_ need: BusinessNeedsYouDTO.Need) -> some View {
        if let link = need.link, DeepLinkRouter.shared.opensBeyondHome(path: link, businessId: businessId) {
            Button { DeepLinkRouter.shared.handle(path: link) } label: {
                card(need, opens: true).pointerCardHover()
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("business.home.need.\(need.id)")
        } else {
            card(need, opens: false)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("business.home.need.\(need.id)")
        }
    }

    private struct Tone {
        let dot: Color
        let ink: Color
        let ground: Color
    }

    private func tone(of need: BusinessNeedsYouDTO.Need) -> Tone {
        if need.isUrgent(asOf: list.asOf) {
            return Tone(dot: Theme.Color.errorSolid, ink: Theme.Color.error, ground: Theme.Color.errorBg)
        }
        if need.isYourTurn {
            return Tone(dot: Theme.Color.warningSolid, ink: Theme.Color.warning, ground: Theme.Color.warningBg)
        }
        return Tone(dot: Theme.Color.appTextMuted, ink: Theme.Color.appTextSecondary, ground: Theme.Color.appSurface)
    }

    /// "Your turn · Accept or decline by 3:20 PM".
    private func line(of need: BusinessNeedsYouDTO.Need) -> Text {
        let turn = Text(need.turnText).fontWeight(.semibold)
        guard let line = need.line, !line.isEmpty else { return turn }
        return turn + Text(" \u{00B7} \(line)")
    }

    private func card(_ need: BusinessNeedsYouDTO.Need, opens: Bool) -> some View {
        let colors = tone(of: need)
        return HStack(spacing: Spacing.s3) {
            Circle().fill(colors.dot).frame(width: 9, height: 9).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(need.title)
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                line(of: need)
                    .scaledFont(13.5)
                    .foregroundStyle(Theme.Color.appText)
            }
            .fixedSize(horizontal: false, vertical: true)
            .multilineTextAlignment(.leading)
            Spacer(minLength: Spacing.s0)
            if opens {
                Icon(.chevronRight, size: 16, color: colors.ink).accessibilityHidden(true)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 10)
        // Two in a row are as tall as the taller.
        .frame(maxWidth: .infinity, minHeight: 56, maxHeight: .infinity, alignment: .leading)
        .background(colors.ground, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay {
            if !need.isYourTurn {
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1)
            }
        }
        .contentShape(Rectangle())
    }
}

/// What couldn't be read, with "Try again".
struct BusinessNeedsYouNotice: View {
    let lines: [String]
    let isReading: Bool
    let identifier: String
    let onRetry: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            ForEach(lines, id: \.self) { line in
                Text(line)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button(isReading ? "Checking\u{2026}" : "Try again", action: onRetry)
                .buttonStyle(.plain)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .opacity(isReading ? 0.6 : 1)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .disabled(isReading)
                .accessibilityIdentifier("\(identifier).retry")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }
}
