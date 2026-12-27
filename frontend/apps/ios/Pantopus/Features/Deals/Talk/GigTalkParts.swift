//
//  GigTalkParts.swift
//  Pantopus
//
//  What a discussion is drawn with (`docs/product/deal-agent/06-six-screens.html`, 19 to 22): an offer whole, an earlier step in a
//  few lines, what it comes to for the reader, and the way in from a list. Who made an offer is always said, with a mark where
//  Pantopus wrote it.
//

import SwiftUI

/// "Pantopus, for Maya", and when.
private struct GigTalkBy: View {
    let words: String
    let isAutomatic: Bool
    var when: String?
    var isStrong = false
    @ScaledMetric(relativeTo: .subheadline) private var mark: CGFloat = 14

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                name.fixedSize()
                Spacer(minLength: Spacing.s3)
                time.fixedSize()
            }
            VStack(alignment: .leading, spacing: 1) {
                name
                time
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var name: some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            if isAutomatic {
                Icon(.sparkles, size: mark, strokeWidth: 2.2, color: Theme.Color.magicInk)
                    .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
                    .accessibilityHidden(true)
            }
            Text(words)
                .scaledFont(14, weight: isStrong ? .semibold : .regular)
                .foregroundStyle(isStrong ? Theme.Color.appText : Theme.Color.appTextStrong)
        }
    }

    @ViewBuilder private var time: some View {
        if let when {
            Text(when)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }
}

/// Why Pantopus did it: only its owner has these lines.
struct GigTalkWhy: View {
    let lines: [String]

    var body: some View {
        ForEach(lines, id: \.self) { line in
            Text("\(Text("Only you see this:").fontWeight(.semibold)) \(line)")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.primaryInkStrong)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("talk.why")
        }
    }
}

/// One offer, whole: who, what changed, the total, the time, what is in it. A yes only ever stands under all of this.
struct GigTalkOfferCard: View {
    let by: String
    var isAutomatic = false
    var when: String?
    /// "Alex answered", over the offer as it stands then.
    var title: String?
    let offer: GigTalkOffer
    var why: [String] = []
    /// It can still be answered; else it is only what was said.
    var isOpen = true
    var identifier = "talk.table"

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: 3) {
                GigTalkBy(words: by, isAutomatic: isAutomatic, when: when)
                if let title {
                    Text(title).scaledFont(16, weight: .semibold).foregroundStyle(Theme.Color.appText)
                }
                Text(offer.priceLine)
                    .scaledFont(26, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                ForEach(offer.changes, id: \.self) { change in
                    Text(change.dotsStay)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInkStrong)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spoken)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("\(identifier).head")
            GigTalkWhy(lines: why)
            VStack(alignment: .leading, spacing: 0) {
                Divider().background(Theme.Color.appBorderSubtle)
                ForEach(Array(offer.itemRows.enumerated()), id: \.offset) { index, row in
                    if index > 0 { Divider().background(Theme.Color.appBorderSubtle) }
                    DealRow(label: row.label, value: row.value, isStrong: row.strong == true).padding(.vertical, -5)
                }
                if offer.itemRows.isEmpty { time }
                ForEach(offer.rows) { row in
                    Divider().background(Theme.Color.appBorderSubtle)
                    CompareBidRow(row: row, isTight: true)
                }
                if !offer.extras.isEmpty {
                    Divider().background(Theme.Color.appBorderSubtle)
                    Text("Part of the total")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .padding(.top, 7)
                    ForEach(Array(offer.extras.enumerated()), id: \.offset) { _, extra in
                        DealRow(label: extra.label, value: extra.value).padding(.vertical, -5)
                    }
                }
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: shape)
        .overlay(shape.strokeBorder(isOpen ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: isOpen ? 2 : 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }

    private var time: some View {
        Text(offer.timeLine?.dotsStay ?? "No time said yet")
            .scaledFont(15)
            .foregroundStyle(offer.timeLine == nil ? Theme.Color.appTextSecondary : Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.vertical, 7)
            .accessibilityIdentifier("\(identifier).time")
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }

    /// Who, what changed, the total.
    private var spoken: String {
        ([by, when, title].compactMap(\.self) + offer.changes + [offer.priceLine]).joined(separator: ". ")
    }
}

/// A step that isn't the one a yes would be about.
struct GigTalkStepRow: View {
    let step: GigTalkPage.Step
    let why: [String]

    /// "Maya likes these terms", "You passed": all of it is in its title.
    private var isPlain: Bool {
        ["agree", "pass"].contains(step.kind)
    }

    private var line: String? {
        guard let offer = step.offer else { return nil }
        if !offer.changes.isEmpty { return offer.changes.joined(separator: " · ") }
        let words = [offer.line == nil ? offer.timeLine : nil, offer.line].compactMap(\.self).joined(separator: " · ")
        return words.isEmpty ? nil : words
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            GigTalkBy(words: isPlain ? step.title : step.by, isAutomatic: step.automatic, when: step.whenLine, isStrong: isPlain)
            if isPlain {
                if step.automatic { quiet(step.by) }
            } else {
                Text(step.title.dotsStay)
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
            }
            if let line { quiet(line.dotsStay) }
            GigTalkWhy(lines: why)
        }
        .fixedSize(horizontal: false, vertical: true)
        .dealBox()
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("talk.step.\(step.revision)")
    }

    private func quiet(_ words: String) -> some View {
        Text(words)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }
}

/// "Only you see this": what an offer comes to for whoever reads it.
struct GigTalkMoneyRows: View {
    let money: GigTalkMoney

    /// "Estimated $44 per hour. $66 for 90 minutes…": the first sentence is the title.
    private var said: (title: String, line: String?)? {
        guard let line = money.line, !line.isEmpty else { return nil }
        guard let end = line.range(of: ". "), line.distance(from: line.startIndex, to: end.lowerBound) < 60 else { return (line, nil) }
        return (String(line[..<end.lowerBound]), String(line[end.upperBound...]))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "Only you see this")
            DealRowGroup(rows: money.rows, identifier: "talk.money")
            if let said {
                DealCard(title: said.title, line: said.line, tone: money.tone == "warn" ? .warning : .info, identifier: "talk.moneyLine")
            }
            ForEach(money.warnings ?? [], id: \.self) { warning in
                DealCard(
                    title: warning.title ?? warning.line,
                    line: warning.title == nil ? nil : warning.line,
                    tone: .warning,
                    identifier: "talk.warning.\(warning.kind ?? "")"
                )
            }
        }
    }
}

/// The way to a discussion: under its bid, on the bid's own page, and on a helper's task.
struct GigTalkCard: View {
    let isLive: Bool
    /// Both like the same terms.
    var isSettled = false
    /// "$85 on the table", in bold before the rest.
    var lead: String?
    let line: String
    /// Where it stands, in the server's word.
    var badge: DealBadge?
    let identifier: String
    let action: () -> Void

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }

    private var words: Text {
        guard let lead else { return Text(line.dotsStay) }
        return Text("\(Text(lead).fontWeight(.semibold).foregroundStyle(Theme.Color.appText))\u{00A0}· \(line.dotsStay)")
    }

    var body: some View {
        Button(action: action) {
            HStack(alignment: .center, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(isLive ? isSettled ? "Settled terms" : "Terms for discussion" : "Discussion ended")
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInkStrong)
                    DealBadgeLabel(badge: badge).padding(.vertical, 1)
                    words
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.leading, 4)
            .dealBox()
            // The edge that says it goes on.
            .overlay(alignment: .leading) { Theme.Color.primary600.frame(width: 4) }
            .clipShape(shape)
            .contentShape(shape)
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(identifier)
    }
}

/// Someone in a list of discussions: who, the newest offer, whose turn.
struct GigTalkItemRow: View {
    let item: GigTalkItem
    /// On a deal's own page a helper reads which task it is.
    var namesTask = false
    var isBeside = false
    var isOpen = false
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button(action: onOpen) {
            HStack(alignment: .center, spacing: Spacing.s3) {
                // Beside a discussion the list is short, as the bids over it are.
                if !typeSize.isAccessibilitySize, !isBeside { BidderFace(person: item.with, size: 40) }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                        Text(title)
                            .scaledFont(16, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if isBeside { price }
                    }
                    if !namesTask, let rating = isBeside ? item.with.ratingShort ?? item.with.ratingLine : item.with.ratingLine {
                        quiet(rating).accessibilityLabel(DealWords.spoken(rating: item.with.ratingLine ?? rating))
                    }
                    if !isBeside { price }
                    DealBadgeLabel(badge: item.badge).padding(.vertical, 2)
                    quiet(item.statusLine)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                if !isBeside {
                    Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                        .accessibilityHidden(true)
                }
            }
            .dealBox(isChosen: isOpen)
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOpen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("talk.item.\(item.id)")
    }

    private var price: some View {
        Text(item.line)
            .scaledFont(15, weight: .semibold)
            .foregroundStyle(Theme.Color.primaryInkStrong)
    }

    private var title: String {
        guard namesTask, let task = item.title else { return item.with.name }
        return "\(task)\u{00A0}· \(item.with.name)"
    }

    private func quiet(_ words: String) -> some View {
        Text(words.dotsStay)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }
}
