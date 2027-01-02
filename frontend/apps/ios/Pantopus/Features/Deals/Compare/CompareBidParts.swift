//
//  CompareBidParts.swift
//  Pantopus
//
//  What Compare bids is drawn with: one bid in the list, the way to what Pantopus does for the task, and what keeps the page of
//  whichever screen is on top.
//

import SwiftUI

/// Keeps the page of whichever screen is on top: it is read again when a bid comes or changes, when one closes and when the
/// app comes back. The list under an iPhone's open bid stops doing so while it is covered.
struct CompareBidsFollower: ViewModifier {
    let model: CompareBidsModel
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .task { await model.follow() }
            .task(id: model.nextDue) { await model.readWhenDue() }
            .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await model.read() } } }
    }
}

/// "Let Pantopus handle it" for a task that is posted, by the instructions it has: on Compare bids and on the task's page.
struct LetPantopusCard: View {
    let page: GigCompareResponse
    let isOffers: Bool
    let identifier: String
    let onOpen: () -> Void

    private var level: String {
        switch DealLevel(rawValue: page.liveDeal?.chosenLevel ?? page.liveDeal?.level ?? "") {
        // They allowed the booking too: when it comes stands right under this.
        case .handle where page.beforeBooking != nil: "Handle everything. I compare, and book one helper within your rules."
        case .handle: "Handle everything. \(DealLevelChoice.reserve.line)"
        case .negotiate: "Negotiate for me. \(DealLevelChoice.negotiate.line)"
        default: "Assist me. \(DealWords.assist(isOffers: isOffers))"
        }
    }

    var body: some View {
        switch page.liveDeal?.state {
        case "on":
            DealCard(
                title: "Your instructions",
                line: level,
                opens: true,
                identifier: identifier,
                action: onOpen
            )
        case "paused":
            DealCard(
                title: "Review and start again",
                line: "Your instructions are paused.",
                tone: .info,
                opens: true,
                identifier: identifier,
                action: onOpen
            )
        default:
            DealCard(
                title: "Let Pantopus handle it",
                line: "Set a limit and choose when to ask you.",
                tone: .info,
                opens: true,
                identifier: identifier,
                action: onOpen
            )
        }
    }
}

/// The one Pantopus would pick: the person first, the whole price as the largest thing, where it stands, when and what is part of it,
/// why this one behind a closed row, and the only filled button.
struct CompareBidPicked: View {
    let bid: GigCompareBid
    let why: String?
    let review: DealAct
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    /// When, and whether everything asked for is part of it.
    private var lines: [String] {
        [bid.card?.when ?? bid.timeLine, bid.card?.completeLine ?? scope, bid.counterLine].compactMap(\.self)
    }

    /// "10–11 AM · Brings a rake and bags": the hour stands over it with its day already.
    private var scope: String? {
        guard let line = bid.scopeLine, let clock = bid.timeLine?.components(separatedBy: " · ").last,
              line.hasPrefix("\(clock) · ") else { return bid.scopeLine }
        return String(line.dropFirst(clock.count + 3))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            // The portrait comes first, at the largest text over the name.
            if typeSize.isAccessibilitySize { BidderFace(person: bid.person, size: 72) }
            Button(action: onOpen) {
                HStack(alignment: .center, spacing: Spacing.s3) {
                    if !typeSize.isAccessibilitySize { BidderFace(person: bid.person, size: 56) }
                    VStack(alignment: .leading, spacing: 1) {
                        Text(bid.person.name)
                            .scaledFont(18, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        WrittenByPantopus(line: bid.byLine)
                        if let rating = bid.person.ratingLine {
                            Text(rating.dotsStay)
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .accessibilityLabel(DealWords.spoken(rating: rating))
                        }
                        if let badges = bid.person.badges, !badges.isEmpty {
                            Text(badges.joined(separator: " · ").dotsStay)
                                .scaledFont(13, weight: .semibold)
                                .foregroundStyle(Theme.Color.success)
                        }
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                        .accessibilityHidden(true)
                }
                .contentShape(Rectangle())
                .pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityHint("Everything in this bid")
            .accessibilityIdentifier("compareBids.bid.\(bid.id)")
            DealPrice(text: bid.totalLine)
            DealBadgeLabel(badge: bid.badge)
            ForEach(lines, id: \.self) { line in
                Text(line.dotsStay)
                    .scaledFont(16, weight: line == bid.card?.when ? .semibold : .regular)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let why { DealWhy(line: why, identifier: "compareBids.why") }
            if !bid.review.enabled, let why = bid.review.why { DealNote(text: why) }
            DecisionButton(
                act: Decision.Act(id: "review", title: review.title, isBusy: review.isBusy, isEnabled: review.isEnabled || review.isBusy),
                action: review.run
            )
            .disabled(!review.isEnabled)
            .padding(.top, Spacing.s1)
            .accessibilityIdentifier(review.identifier)
        }
        .dealResultFrame()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("compareBids.picked")
    }
}

extension GigCompareBid {
    /// "Alex · $85".
    var inTwo: String {
        let first = person.name.split(separator: " ").first.map(String.init) ?? person.name
        return "\(first) · \(card?.price ?? DealMoney.text(cents: amountCents))"
    }

    /// "Everything you asked for", in place of the whole list, where it is. Else what is and isn't part of it.
    var inShort: String? {
        guard isComplete, let line = card?.completeLine else { return scopeLine }
        guard let clock = timeLine?.components(separatedBy: " · ").last, scopeLine?.hasPrefix("\(clock) · ") == true else { return line }
        return "\(clock) · \(line)"
    }
}

/// One bid in the list: who, how much, when, and what is and isn't part of it.
struct CompareBidCard: View {
    let bid: GigCompareBid
    let isBeside: Bool
    let isOpen: Bool
    let isPicked: Bool
    /// The one Pantopus would pick stands large over it: this is a row that opens.
    let isUnderBest: Bool
    /// While one is being paid for, all the others wait for the same reason: only their own pages say it.
    let tellsWhy: Bool
    /// Somebody else is reserved.
    let isWaiting: Bool
    /// Pantopus is asking the poster's bank for this one right now.
    var isAsked = false
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button(action: onOpen) {
            Group {
                if isBeside { narrow } else if isUnderBest { row } else { wide }
            }
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
        .accessibilityAddTraits(isOpen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("compareBids.bid.\(bid.id)")
    }

    /// Why it can't be taken now: expired, a change was asked for, or the task changed since.
    private var why: String? {
        if bid.isBeingPaid { return isAsked ? bid.review.why : "The payment isn\u{2019}t finished." }
        return tellsWhy && !bid.review.enabled ? bid.review.why : nil
    }

    /// 02B: the person, then a box with the price and what it covers.
    private var wide: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .center, spacing: Spacing.s3) {
                if !typeSize.isAccessibilitySize { BidderFace(person: bid.person, size: 46) }
                VStack(alignment: .leading, spacing: 1) {
                    Text(bid.person.name)
                        .scaledFont(17, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    WrittenByPantopus(line: bid.byLine)
                    if let rating = bid.person.ratingLine {
                        Text(rating).scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    badges
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .multilineTextAlignment(.leading)
            DealCard(
                title: bid.totalLine,
                line: [bid.inShort, bid.counterLine, why].compactMap(\.self).joined(separator: "\n").dotsStay,
                badge: bid.badge,
                isChosen: isPicked,
                isComplete: bid.isComplete,
                opens: true
            )
        }
        .padding(.top, Spacing.s1)
    }

    /// 80B, under the one that stands large: the price first, then whose it is.
    private var row: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            if !typeSize.isAccessibilitySize { BidderFace(person: bid.person, size: 46) }
            VStack(alignment: .leading, spacing: 3) {
                Text(bid.totalShort ?? bid.totalLine)
                    .scaledFont(18, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                Text([bid.person.name, bid.person.ratingShort ?? bid.person.ratingLine]
                    .compactMap(\.self).joined(separator: " · ").dotsStay)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextStrong)
                WrittenByPantopus(line: bid.byLine)
                badges
                Text([bid.inShort, bid.counterLine, why].compactMap(\.self).joined(separator: "\n").dotsStay)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                DealBadgeLabel(badge: bid.badge).padding(.top, 2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                .frame(maxHeight: .infinity)
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .dealBox()
    }

    /// Page 30: everything in one box.
    private var narrow: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Text(bid.person.name)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(bid.totalShort ?? bid.totalLine)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInkStrong)
            }
            WrittenByPantopus(line: bid.byLine)
            if let rating = bid.person.ratingShort ?? bid.person.ratingLine {
                // The bid's own page says that the home is verified.
                Text(([rating] + (bid.person.badges ?? []).filter { $0 == "Hired before" }).joined(separator: " · "))
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            DealBadgeLabel(badge: bid.badge).padding(.vertical, 1)
            if let scope = bid.scopeShort {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(scope).scaledFont(14).foregroundStyle(Theme.Color.appTextStrong)
                    if bid.isComplete {
                        Icon(.check, size: 13, strokeWidth: 2.8, color: Theme.Color.success)
                            .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 1 }
                    }
                }
            }
            if let line = bid.counterLine {
                Text(line).scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary)
            }
            if let talk = bid.talk {
                Text(talk.isLive ? talk.line : "Discussion ended")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInkStrong)
            }
            // That the task changed is in the short line already; that another one is reserved is nowhere else.
            if let why, bid.status != "pending" || isWaiting {
                Text(why).scaledFont(14).foregroundStyle(Theme.Color.warning)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .dealBox(isChosen: isOpen)
        .overlay {
            if isPicked, !isOpen {
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.primary600, lineWidth: 2)
            }
        }
    }

    @ViewBuilder private var badges: some View {
        if let badges = bid.person.badges, !badges.isEmpty {
            Text(badges.joined(separator: " · "))
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.success)
        }
    }

    /// One sentence for each part. A star is said as a rating.
    private var spoken: String {
        [
            bid.person.name, bid.byLine, bid.person.ratingLine.map(DealWords.spoken(rating:)),
            bid.person.badges?.joined(separator: ", "), bid.totalLine, bid.badge?.label,
            isBeside ? bid.scopeShort : bid.scopeLine, bid.counterLine, why,
            isPicked ? "Pantopus would pick this one" : nil, isBeside ? bid.talk?.line : nil
        ]
        .compactMap { $0?.trimmingCharacters(in: CharacterSet(charactersIn: ". ")) }
        .filter { !$0.isEmpty }
        .joined(separator: ". ")
    }
}
