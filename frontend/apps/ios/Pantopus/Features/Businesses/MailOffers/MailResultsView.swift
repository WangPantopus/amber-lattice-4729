//
//  MailResultsView.swift
//  Pantopus
//
//  A mail campaign's results, drawn from the page the server writes (`CampaignResultsPageDTO`): what happened, whether
//  it was worth it, what to try next, then the detail in rows that open in place. Nothing is worked out here, so a
//  number, a sentence and "Kept private" read the same on the web, iPhone and Android. On a wide window the answers
//  and the detail stand side by side (`WideColumns`). The detail's pieces are in `MailResultsSections.swift`.
//

import SwiftUI

@MainActor
struct MailResultsView<Controls: View>: View {
    let businessId: String
    let page: CampaignResultsPageDTO
    /// Whether this person can do what the suggestion's button does; without that the button isn't drawn.
    let canAct: (CampaignResultsPageDTO.Action) -> Bool
    let isActing: Bool
    /// What the business keeps of a sale was saved: the page is read again. Nil for someone who can't say.
    let onMargin: (@MainActor () async -> Void)?
    let onAction: @MainActor (CampaignResultsPageDTO.Action) -> Void
    let onChooseCampaigns: @MainActor () -> Void
    /// Pause, Resume and End, under the budget.
    @ViewBuilder let controls: () -> Controls

    /// The question a section asks, for someone who may answer it.
    private func marginAsk(of section: CampaignResultsPageDTO.Section) -> MailMarginAsk? {
        guard let ask = section.ask, let onMargin else { return nil }
        return MailMarginAsk(businessId: businessId, ask: ask, onSaved: onMargin)
    }

    /// What a section's button does, where this person may.
    private func act(on section: CampaignResultsPageDTO.Section) -> (@MainActor () -> Void)? {
        guard let action = section.action, canAct(action) else { return nil }
        return { onAction(action) }
    }

    var body: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                head
                if let happened = page.happened { happenedCard(happened) }
                if let worth = page.worth { worthCard(worth) }
                if let next = page.next { nextCard(next) }
            }
            .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s3) {
                ForEach(page.sections) { section in
                    MailResultsSectionCard(
                        section: section,
                        onChooseCampaigns: onChooseCampaigns,
                        ask: marginAsk(of: section),
                        onAction: act(on: section)
                    )
                }
                MailOffersNoteLine(icon: MailResultsStyle.icon(page.footer.icon) ?? .info, text: page.footer.text)
                    .accessibilityIdentifier("mailResults.footer")
            }
            .padding(.top, Spacing.s3)
            .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailResults")
    }

    // MARK: - The top card

    private var head: some View {
        MailOffersCard(identifier: "mailResults.head") {
            VStack(alignment: .leading, spacing: 2) {
                Text(page.head.title)
                    .scaledFont(19, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text(page.head.sub)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            StatusChip(page.head.status.text, variant: MailResultsStyle.chip(page.head.status.tone))
                .accessibilityLabel(page.head.status.text)
                .accessibilityIdentifier("mailResults.status")
            if let state = page.head.state {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(state.title)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(state.body)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("mailResults.state")
            }
            if let meter = page.head.meter { MailResultsMeter(meter: meter) }
            controls()
        }
    }

    // MARK: - The answers

    private func happenedCard(_ happened: CampaignResultsPageDTO.Happened) -> some View {
        MailOffersCard(title: "What happened", identifier: "mailResults.happened") {
            Text(happened.text)
                .scaledFont(20, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if let note = happened.note { MailOffersNoteLine(icon: .info, text: note) }
            if !happened.tiles.isEmpty { MailResultsTiles(tiles: happened.tiles) }
        }
    }

    private func worthCard(_ worth: CampaignResultsPageDTO.Worth) -> some View {
        MailOffersCard(title: "Was it worth it?", identifier: "mailResults.worth") {
            MailResultsTiles(tiles: worth.tiles)
            if let note = worth.note {
                Text(note)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func nextCard(_ next: CampaignResultsPageDTO.Next) -> some View {
        MailOffersCard(identifier: "mailResults.next") {
            HStack(spacing: Spacing.s2) {
                Icon(.lightbulb, size: 16, color: Theme.Color.business)
                    .accessibilityHidden(true)
                Text("WHAT TO TRY NEXT")
                    .scaledFont(11, weight: .bold)
                    .tracking(0.6)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityLabel("What to try next")
                    .accessibilityAddTraits(.isHeader)
            }
            Text(next.title)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            Text(next.body)
                .scaledFont(14)
                .lineSpacing(2)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let action = next.action, canAct(action) {
                MailSuggestionButton(label: action.label, isActing: isActing) { onAction(action) }
                    .accessibilityIdentifier("mailResults.action")
            }
        }
    }
}

// MARK: - The budget

@MainActor
private struct MailResultsMeter: View {
    let meter: CampaignResultsPageDTO.Meter

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    spent
                    Spacer(minLength: Spacing.s2)
                    reads
                }
                VStack(alignment: .leading, spacing: 2) {
                    spent
                    reads
                }
            }
            MailResultsBar(fraction: meter.fraction, tint: Theme.Color.primary600, height: 8)
            Text([meter.foot, meter.fee.map { "\($0)." }].compactMap { $0 }.joined(separator: " "))
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("mailResults.meter")
    }

    private var spent: some View {
        Text(meter.text)
            .scaledFont(15, weight: .bold)
            .monospacedDigit()
            .foregroundStyle(Theme.Color.appText)
    }

    private var reads: some View {
        Text(meter.readsText)
            .scaledFont(13)
            .monospacedDigit()
            .foregroundStyle(Theme.Color.appTextSecondary)
    }
}

/// A length out of a whole, and nothing said about it: its row or card says the numbers.
@MainActor
struct MailResultsBar: View {
    let fraction: Double
    let tint: Color
    var height: CGFloat = 6

    var body: some View {
        Capsule()
            .fill(Theme.Color.appSurfaceSunken)
            .frame(height: height)
            .overlay(alignment: .leading) {
                GeometryReader { room in
                    Capsule()
                        .fill(tint)
                        .frame(width: room.size.width * min(1, max(0, fraction)))
                }
            }
            .clipShape(Capsule())
            .accessibilityHidden(true)
    }
}

/// Up to three numbers beside each other; one under the other at the largest text sizes.
@MainActor
struct MailResultsTiles: View {
    let tiles: [CampaignResultsPageDTO.Tile]
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2)) : AnyLayout(HStackLayout(spacing: Spacing.s2))
        layout {
            ForEach(tiles, id: \.label) { tile in
                VStack(alignment: .leading, spacing: 3) {
                    Text(tile.label)
                        .scaledFont(11.5, weight: .semibold)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(tile.value)
                        .scaledFont(tile.isPrivate ? 14 : 19, weight: tile.isPrivate ? .semibold : .heavy)
                        .monospacedDigit()
                        .foregroundStyle(ink(tile))
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                    if let sub = tile.sub {
                        Text(sub)
                            .scaledFont(12)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .accessibilityElement(children: .combine)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func ink(_ tile: CampaignResultsPageDTO.Tile) -> Color {
        if tile.isPrivate { return Theme.Color.appTextMuted }
        return MailResultsStyle.ink(tile.tone)
    }
}

/// The page's names for tones and icons, as this app draws them. One it doesn't know is left out.
enum MailResultsStyle {
    static func chip(_ tone: String) -> StatusChipVariant {
        switch tone {
        case "success": .success
        case "warning": .warning
        case "error": .error
        case "info": .info
        default: .neutral
        }
    }

    /// A number's color: plain unless the server says it is good, bad or to be watched.
    static func ink(_ tone: String?) -> Color {
        switch tone {
        case "success": Theme.Color.success
        case "error": Theme.Color.error
        case "warning": Theme.Color.warning
        default: Theme.Color.appText
        }
    }

    static func icon(_ name: String) -> PantopusIcon? {
        switch name {
        case "mail": .mail
        case "tap": .handPointer
        case "dollar": .dollarSign
        case "clock": .clock
        case "compare": .arrowRightLeft
        case "chart": .barChart3
        case "people": .users
        case "lock": .lock
        case "info": .info
        default: nil
        }
    }
}
