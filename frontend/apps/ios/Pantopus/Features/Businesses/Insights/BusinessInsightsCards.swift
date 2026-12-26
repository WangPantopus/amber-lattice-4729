//
//  BusinessInsightsCards.swift
//  Pantopus
//
//  Business Insights as the server wrote it (`BusinessInsightsPageDTO`): one card for each of the page's, drawn from its
//  blocks. Every number, sentence and "Kept private" is the server's, the same on the web, iPhone and Android; nothing is
//  worked out here. Two blocks are the app's own: page views by day, and the verified homes nearby.
//

import SwiftUI

/// What the page's buttons and links do here; one left nil isn't drawn.
struct BizInsightsActions {
    var customers: (@MainActor () -> Void)?
    var money: (@MainActor () -> Void)?
    var statement: (@MainActor () -> Void)?
    var reviews: (@MainActor () -> Void)?
    /// Nearby Pulse asks (the inbox's Mentions).
    var asks: (@MainActor () -> Void)?
    var shareMoment: (@MainActor () -> Void)?
    /// A catalog item, to change its stock.
    var item: (@MainActor (String?) -> Void)?
    /// A new offer, and a new free customer note, in Mail & Offers' composer.
    var offer: (@MainActor () -> Void)?
    var note: (@MainActor () -> Void)?
    /// How the business is booked: its services and hours.
    var booking: (@MainActor () -> Void)?
    /// Mail & Offers, from the verified homes card.
    var sendMailer: (@MainActor () -> Void)?

    /// What `action` does here, or nil. `share_page` is the screen's own (it needs the share sheet).
    @MainActor
    func run(_ action: BusinessInsightsPageDTO.Action, itemId: String? = nil) -> (@MainActor () -> Void)? {
        switch action {
        case .customers: customers
        case .money: money
        case .statement: statement
        case .reviews: reviews
        case .asks: asks
        case .shareMoment: shareMoment
        case .item: item.map { open in { open(itemId) } }
        case .offer: offer
        case .note: note
        case .booking: booking
        case .sharePage: nil
        }
    }
}

/// One card of the page.
@MainActor
struct BizInsightsPageCard<Views: View, Homes: View>: View {
    let card: BusinessInsightsPageDTO.Card
    let run: @MainActor (BusinessInsightsPageDTO.Way) -> (@MainActor () -> Void)?
    @ViewBuilder let views: () -> Views
    @ViewBuilder let homes: (_ canSend: Bool) -> Homes

    var body: some View {
        BizInsightsCard(title: card.title, identifier: "insights.card.\(card.key)") {
            if card.unavailable {
                BizInsightsUnavailableLine()
            } else {
                ForEach(Array(card.blocks.enumerated()), id: \.offset) { _, block in
                    draw(block)
                }
            }
        }
    }

    @ViewBuilder
    private func draw(_ block: BusinessInsightsPageDTO.Block) -> some View {
        switch block {
        case let .rows(rows): BizInsightsRows(rows: rows)
        case let .table(table): BizInsightsTable(table: table)
        case let .chips(chips): BizInsightsChips(chips: chips)
        case let .bars(bars): BizInsightsBars(bars: bars, title: card.title)
        case let .grid(grid): BizInsightsGrid(grid: grid)
        case let .quote(quote): BizInsightsQuote(quote: quote)
        case .views: views()
        case let .homes(canSend): homes(canSend)
        default: words(block)
        }
    }

    @ViewBuilder
    private func words(_ block: BusinessInsightsPageDTO.Block) -> some View {
        switch block {
        case let .say(text): BizInsightsWords.strong(text)
        case let .note(text): BizInsightsWords.quiet(text)
        case let .heading(text): BizInsightsWords.heading(text)
        case .rule: Divider().overlay(Theme.Color.appBorderSubtle)
        case let .button(way): BizInsightsWayButton(way: way, action: run(way))
        case let .link(way): BizInsightsWayLink(way: way, action: run(way))
        default: EmptyView()
        }
    }
}

// MARK: - Words

@MainActor
enum BizInsightsWords {
    static func strong(_ text: String) -> some View {
        Text(text)
            .scaledFont(15, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }

    static func quiet(_ text: String) -> some View {
        Text(text)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    static func heading(_ text: String) -> some View {
        Text(text.uppercased())
            .scaledFont(11, weight: .bold)
            .tracking(0.6)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
    }

    static func trend(_ trend: BusinessInsightsPageDTO.Trend) -> some View {
        Text(trend.text)
            .scaledFont(13, weight: trend.tone == "success" ? .medium : .regular)
            .foregroundStyle(trend.tone == "success" ? Theme.Color.success : Theme.Color.appTextSecondary)
    }
}

// MARK: - Rows

@MainActor
private struct BizInsightsRows: View {
    let rows: [BusinessInsightsPageDTO.Row]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.label)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                        if let sub = row.sub { BizInsightsWords.quiet(sub) }
                    }
                    Spacer(minLength: Spacing.s2)
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(row.value)
                            .scaledFont(row.private == true ? 13 : 15, weight: row.private == true ? .medium : .bold)
                            .monospacedDigit()
                            .foregroundStyle(row.private == true ? Theme.Color.appTextSecondary : Theme.Color.appText)
                            .multilineTextAlignment(.trailing)
                        if let trend = row.trend { BizInsightsWords.trend(trend) }
                    }
                    .layoutPriority(1)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel([row.label, row.value, row.trend?.text, row.sub].compactMap { $0 }.joined(separator: ", "))
            }
        }
    }
}

// MARK: - Table

@MainActor
private struct BizInsightsTable: View {
    let table: BusinessInsightsPageDTO.Table
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            stacked
        } else {
            // "Kept private" on one line where the table has the room, else one word above the other.
            ViewThatFits(in: .horizontal) {
                grid(narrow: false)
                grid(narrow: true)
            }
        }
    }

    private func grid(narrow: Bool) -> some View {
        Grid(alignment: .trailing, horizontalSpacing: Spacing.s3, verticalSpacing: Spacing.s3) {
            GridRow {
                Color.clear.frame(height: 1).gridCellUnsizedAxes([.horizontal, .vertical])
                ForEach(table.columns, id: \.self) { column in
                    Text(column)
                        .scaledFont(12, weight: .semibold)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                        .fixedSize()
                }
            }
            .accessibilityHidden(true)
            ForEach(table.rows, id: \.label) { row in
                GridRow(alignment: .firstTextBaseline) {
                    Text(row.label)
                        .scaledFont(14, weight: .medium)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        // A row's modifiers go to each of its cells: the name says the whole row, once.
                        .accessibilityLabel(spoken(row))
                    ForEach(Array(row.values.enumerated()), id: \.offset) { _, cell in
                        value(cell, stacks: narrow && cell.private == true).accessibilityHidden(true)
                    }
                }
            }
        }
    }

    private func value(_ cell: BusinessInsightsPageDTO.Cell, stacks: Bool) -> some View {
        Text(cell.text)
            .scaledFont(cell.private == true ? 11.5 : 14, weight: cell.private == true ? .regular : .bold)
            .monospacedDigit()
            .foregroundStyle(cell.private == true ? Theme.Color.appTextSecondary : Theme.Color.appText)
            .multilineTextAlignment(.trailing)
            // The column then stays as narrow as its numbers.
            .frame(maxWidth: stacks ? 44 : nil)
            .fixedSize(horizontal: !stacks, vertical: true)
    }

    /// The largest text: a line for each number under its row's name.
    private var stacked: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach(table.rows, id: \.label) { row in
                VStack(alignment: .leading, spacing: 2) {
                    BizInsightsWords.strong(row.label)
                    ForEach(Array(zip(table.columns, row.values).enumerated()), id: \.offset) { _, pair in
                        HStack {
                            BizInsightsWords.quiet(pair.0)
                            Spacer(minLength: Spacing.s2)
                            Text(pair.1.text).scaledFont(14, weight: .semibold).foregroundStyle(Theme.Color.appText)
                        }
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(spoken(row))
            }
        }
    }

    private func spoken(_ row: BusinessInsightsPageDTO.Table.Line) -> String {
        ([row.label] + zip(table.columns, row.values).map { "\($0): \($1.text)" }).joined(separator: ", ")
    }
}

// MARK: - Chips and quote

@MainActor
private struct BizInsightsChips: View {
    let chips: BusinessInsightsPageDTO.Chips

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Divider().overlay(Theme.Color.appBorderSubtle)
            Text(chips.title)
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            BizInsightsFlowRow(spacing: Spacing.s2) {
                ForEach(chips.chips, id: \.label) { chip in
                    Text("\(chip.label) \(chip.value)")
                        .scaledFont(12.5, weight: .semibold)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appText)
                        .padding(.horizontal, Spacing.s2)
                        .padding(.vertical, Spacing.s1)
                        .background(Theme.Color.appSurfaceSunken)
                        .clipShape(Capsule())
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

@MainActor
private struct BizInsightsQuote: View {
    let quote: BusinessInsightsPageDTO.Quote

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(quote.title)
                .scaledFont(12, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Text("\u{201C}\(quote.text)\u{201D}")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(3)
            if let sub = quote.sub { BizInsightsWords.quiet(sub) }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Buttons

/// The card's one button, as wide as the card.
@MainActor
struct BizInsightsWideButton: View {
    let title: String
    let identifier: String
    let action: @MainActor () -> Void

    var body: some View {
        Button { action() } label: {
            Text(title)
                .scaledFont(14.5, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s2)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(Theme.Color.businessBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .pointerLift(cornerRadius: Radii.md)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

@MainActor
private struct BizInsightsWayButton: View {
    let way: BusinessInsightsPageDTO.Way
    let action: (@MainActor () -> Void)?

    var body: some View {
        if let action {
            BizInsightsWideButton(title: way.label, identifier: "insights.act.\(way.action.rawValue)", action: action)
        }
    }
}

@MainActor
private struct BizInsightsWayLink: View {
    let way: BusinessInsightsPageDTO.Way
    let action: (@MainActor () -> Void)?

    var body: some View {
        if let action {
            Button { action() } label: {
                Text(way.label)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .multilineTextAlignment(.leading)
                    .frame(minHeight: 44)
                    .pointerHighlight()
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(.vertical, -Spacing.s1)
            .accessibilityIdentifier("insights.act.\(way.action.rawValue)")
        }
    }
}
