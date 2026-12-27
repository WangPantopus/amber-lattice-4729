//
//  InsightCards.swift
//  Pantopus
//
//  The pieces of a person's own insights: the period switch, a card, its rows and its buttons. Everything they say is the
//  server's (`InsightPageDTO`); a kind of row or button this build doesn't know isn't drawn.
//

import SwiftUI

/// The periods, or "Tasks I posted" and "Tasks I did".
@MainActor
struct InsightTabs: View {
    let tabs: [InsightTabDTO]
    let isSelected: (InsightTabDTO) -> Bool
    let onSelect: (InsightTabDTO) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        // At the largest text sizes five words don't fit in a row: they stand under one another.
        let layout = dynamicTypeSize
            .isAccessibilitySize ? AnyLayout(VStackLayout(spacing: Spacing.s0)) : AnyLayout(HStackLayout(spacing: Spacing.s0))
        layout {
            ForEach(tabs) { tab in
                Button { onSelect(tab) } label: {
                    Text(tab.label)
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(isSelected(tab) ? Theme.Color.appText : Theme.Color.appTextStrong)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .padding(.horizontal, Spacing.s1)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background {
                            if isSelected(tab) {
                                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                                    .fill(Theme.Color.appSurface)
                                    .shadow(color: .black.opacity(0.08), radius: 1, y: 1)
                            }
                        }
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isSelected(tab) ? .isSelected : [])
                .accessibilityIdentifier("insights.tab.\(tab.key)")
            }
        }
        .padding(3)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("insights.tabs")
    }
}

@MainActor
struct InsightCard: View {
    let card: InsightCardDTO
    let busy: String?
    let knows: (InsightActionDTO) -> Bool
    let onAction: (InsightActionDTO) -> Void
    /// "Other", or "Change how many came": the page asks for a number.
    let onAskCount: (InsightActionDTO) -> Void
    /// The wallet draws its own way on under the card.
    let isInWallet: Bool

    private var isAnswer: Bool {
        card.size == "large"
    }

    private var skip: InsightActionDTO? {
        card.actions.first { $0.kind == "came_skip" }
    }

    private var buttons: [InsightActionDTO] {
        card.actions.filter { knows($0) && $0.kind != "came_skip" }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if card.kicker != nil || card.title != nil || card.body != nil {
                VStack(alignment: .leading, spacing: 6) {
                    top
                    if let title = card.title {
                        Text(title)
                            .scaledFont(isAnswer ? 21 : 17, weight: isAnswer ? .bold : .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if let words = card.body {
                        Text(words)
                            .scaledFont(14)
                            .lineSpacing(2)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            if !card.tiles.isEmpty { InsightValueTiles(tiles: card.tiles) }
            if !card.rows.isEmpty { rows }
            if !card.choices.isEmpty { choices }
            foot
            ForEach(buttons, id: \.kind) { action in
                if action.kind == "came_other" {
                    quietButton(action)
                } else {
                    InsightButton(label: action.label, isBusy: busy == action.kind) { onAction(action) }
                        .disabled(busy != nil)
                        .accessibilityIdentifier("insights.action.\(action.kind)")
                }
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .modifier(InsightSurface(isDrawn: !isInWallet))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("insights.card.\(card.key)")
    }

    @ViewBuilder private var top: some View {
        if let kicker = card.kicker {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                if let icon = InsightStyle.icon(card.icon) {
                    Icon(icon, size: 15, color: Theme.Color.primary600).accessibilityHidden(true)
                }
                Text(kicker.uppercased())
                    .scaledFont(11, weight: .bold)
                    .tracking(0.6)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityLabel(kicker)
                    .accessibilityAddTraits(.isHeader)
                if let total = card.total {
                    Spacer(minLength: Spacing.s2)
                    Text(total.text)
                        .scaledFont(19, weight: .bold)
                        .monospacedDigit()
                        .foregroundStyle(total.tone == "success" ? Theme.Color.success : Theme.Color.appText)
                }
            }
            .accessibilityElement(children: .combine)
        }
    }

    private var rows: some View {
        let isList = card.rows.contains { $0.kind == "item" }
        return VStack(alignment: .leading, spacing: isList ? Spacing.s0 : 10) {
            ForEach(Array(card.rows.enumerated()), id: \.offset) { _, row in
                switch row.kind {
                case "rule": Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).accessibilityHidden(true)
                case "line": InsightLine(row: row)
                case "item":
                    if let action = row.action {
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).accessibilityHidden(true)
                        InsightItem(row: row) { onAction(action) }
                    }
                default: EmptyView()
                }
            }
        }
    }

    private var choices: some View {
        InsightsInARow {
            ForEach(card.choices.filter(knows), id: \.label) { choice in
                InsightButton(label: choice.label, isBusy: false) {
                    if choice.kind == "came_other" { onAskCount(choice) } else { onAction(choice) }
                }
                .disabled(busy != nil)
                .accessibilityIdentifier("insights.choice.\(choice.count.map(String.init) ?? "other")")
            }
        }
    }

    @ViewBuilder private var foot: some View {
        if card.note != nil || skip != nil {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                if let note = card.note {
                    Text(note)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let skip {
                    Spacer(minLength: Spacing.s2)
                    quietButton(skip)
                }
            }
        }
    }

    private func quietButton(_ action: InsightActionDTO) -> some View {
        Button { if action.kind == "came_other" { onAskCount(action) } else { onAction(action) } } label: {
            Text(action.label)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.primary600)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.sm)
        }
        .buttonStyle(.plain)
        .disabled(busy != nil)
        .accessibilityIdentifier("insights.action.\(action.kind)")
    }
}

/// A label with what is under it, and its value.
@MainActor
private struct InsightLine: View {
    let row: InsightRowDTO
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Spacing.s3))
        layout {
            InsightWords(row: row, isStrong: false).frame(maxWidth: .infinity, alignment: .leading)
            Text(row.value ?? "")
                .scaledFont(14, weight: .bold)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(dynamicTypeSize.isAccessibilitySize ? .leading : .trailing)
        }
        .accessibilityElement(children: .combine)
    }
}

/// One of your own things: its page opens.
@MainActor
private struct InsightItem: View {
    let row: InsightRowDTO
    let onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: Spacing.s3) {
                InsightWords(row: row, isStrong: true).frame(maxWidth: .infinity, alignment: .leading)
                Text(row.value ?? "")
                    .scaledFont(13, weight: .bold)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
            }
            .padding(.vertical, Spacing.s2)
            .frame(minHeight: 52)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("insights.item")
    }
}

@MainActor
private struct InsightWords: View {
    let row: InsightRowDTO
    let isStrong: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(row.label ?? "")
                .scaledFont(14, weight: isStrong ? .semibold : .regular)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if let sub = row.sub {
                Text(sub)
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .multilineTextAlignment(.leading)
    }
}

/// Looked, Saved, Offers.
@MainActor
private struct InsightValueTiles: View {
    let tiles: [InsightCardDTO.Tile]

    var body: some View {
        InsightsInARow {
            ForEach(tiles, id: \.label) { tile in
                VStack(alignment: .leading, spacing: 2) {
                    Text(tile.label).scaledFont(12, weight: .medium).foregroundStyle(Theme.Color.appTextSecondary)
                    Text(tile.value).scaledFont(19, weight: .bold).monospacedDigit().foregroundStyle(Theme.Color.appText)
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s2)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .accessibilityElement(children: .combine)
            }
        }
    }
}

/// Side by side, equally wide, on a phone too; under one another at the largest text sizes.
@MainActor
private struct InsightsInARow<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: Spacing.s2))
            : AnyLayout(HStackLayout(spacing: Spacing.s2))
        layout(content)
    }
}

/// The outlined button every card uses.
@MainActor
private struct InsightButton: View {
    let label: String
    let isBusy: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ZStack {
                Text(label)
                    .scaledFont(14.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                    .opacity(isBusy ? 0 : 1)
                if isBusy { ProgressView() }
            }
            .padding(.horizontal, Spacing.s2)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
            .contentShape(Rectangle())
            .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
    }
}

private struct InsightSurface: ViewModifier {
    let isDrawn: Bool

    func body(content: Content) -> some View {
        if isDrawn {
            content
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        } else {
            content
        }
    }
}

enum InsightStyle {
    static func icon(_ name: String?) -> PantopusIcon? {
        switch name {
        case "idea": .lightbulb
        case "lock": .lock
        case "clock": .clock
        default: nil
        }
    }
}
