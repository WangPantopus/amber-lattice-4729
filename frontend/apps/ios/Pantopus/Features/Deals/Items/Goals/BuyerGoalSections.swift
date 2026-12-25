//
//  BuyerGoalSections.swift
//  Pantopus
//
//  What a search for an item found (`docs/product/deal-agent/12-eight-screens.html`, 33, and `design-revision-2.html`, 03B): the one
//  Pantopus would look at first, the others with their full price, and what would fit if its listing said more. Nothing here offers
//  to raise the total or the distance.
//

import SwiftUI

struct BuyerGoalSections: View {
    let page: DealPageResponse
    let item: ItemGoalPage
    /// The listing whose seller is being asked.
    let asking: String?
    let onOpen: (ItemPlace) -> Void
    let onTalk: (_ listingId: String, _ talkId: String) -> Void
    let onReview: (ItemMatch) -> Void
    let onReviewProposal: (ItemProposal) -> Void
    let onAsk: (ItemMatch) -> Void

    private var wantsDelivery: Bool {
        if case let .buyer(terms)? = page.terms { return terms.handoff == "delivery" }
        return false
    }

    /// What stands in the frame isn't repeated under it.
    private var others: [ItemMatch] {
        item.matches.filter { !(item.proposal?.kind == "match" && $0.listingId == item.proposal?.listingId) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let proposal = item.proposal { ItemProposalCard(proposal: proposal, onOpen: onOpen, onGo: go) }
            if let none = page.none {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    DealHeading(text: none.title)
                    if let line = none.line { DealNote(text: line) }
                }
                .accessibilityIdentifier("deal.none")
            }
            if !item.offers.isEmpty { offers }
            if !others.isEmpty {
                DealOverline(text: item.proposal?.kind == "match" ? "Compare others" : page.matchesLine ?? "What fits")
                ForEach(others) { match in
                    card(match)
                }
            }
            if !item.ask.isEmpty {
                DealOverline(text: "Would fit, but it isn\u{2019}t said")
                ForEach(item.ask) { match in
                    card(match)
                }
            }
            if let note = page.matchesNote { DealNote(text: note).accessibilityIdentifier("deal.matchesNote") }
        }
    }

    private func card(_ match: ItemMatch) -> some View {
        ItemMatchCard(
            match: match,
            wantsDelivery: wantsDelivery,
            isAsking: asking == match.id,
            onOpen: onOpen,
            onReview: onReview,
            onAsk: onAsk
        )
    }

    private func go(_ proposal: ItemProposal) {
        if let talk = proposal.talk, let listingId = proposal.listingId {
            onTalk(listingId, talk.id)
        } else {
            onReviewProposal(proposal)
        }
    }

    /// Their own, wherever each stands.
    private var offers: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "Your offers")
            ForEach(item.offers) { offer in
                DealCard(
                    title: offer.title,
                    line: [offer.line, Self.standing(offer.status), offer.note].compactMap(\.self).joined(separator: ". ")
                        .replacingOccurrences(of: "..", with: "."),
                    opens: offer.listingId != nil,
                    identifier: "deal.offer.\(offer.id)",
                    action: offer.listingId.map { id in { onOpen(.listing(id)) } }
                )
            }
        }
    }

    private static func standing(_ status: String) -> String? {
        switch status {
        case "pending": "Waiting for the seller."
        case "countered": "They asked for another price."
        case "accepted": "They said yes."
        case "completed": "Yours."
        default: nil
        }
    }
}

/// 03B: every charge, why this one, and the way on.
struct ItemProposalCard: View {
    let proposal: ItemProposal
    let onOpen: (ItemPlace) -> Void
    let onGo: (ItemProposal) -> Void

    /// "Not all you asked for" is said as what it is.
    private var isAll: Bool {
        proposal.needsTitle?.hasPrefix("Not all") != true
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Button { if let id = proposal.listingId { onOpen(.listing(id)) } } label: {
                    HStack(spacing: Spacing.s1) {
                        Text(proposal.name)
                            .scaledFont(15, weight: .semibold)
                            .multilineTextAlignment(.leading)
                        Icon(.chevronRight, size: 13, strokeWidth: 2.4, color: Theme.Color.primaryInk)
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 36, alignment: .leading)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("deal.proposal.listing")
                DealHeading(text: proposal.title)
            }
            if let title = proposal.needsTitle {
                DealCard(title: title, line: proposal.needsLine, tone: isAll ? .good : .warning, identifier: "deal.proposal.needs")
            }
            DealRowGroup(rows: proposal.rows, identifier: "deal.proposal.rows")
            if let why = proposal.why, !why.isEmpty {
                DealCard(title: proposal.whyTitle ?? "Why this one", line: why, identifier: "deal.proposal.why")
            }
            if let note = proposal.note { DealNote(text: note) }
            if proposal.talk != nil || proposal.terms != nil {
                DecisionButton(act: Decision.Act(id: "go", title: proposal.button)) { onGo(proposal) }
                    .accessibilityIdentifier("deal.proposal.go")
            }
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).strokeBorder(Theme.Color.primary600, lineWidth: 2))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("deal.proposal")
    }
}

/// One that fits, or might: everything it would cost, and why it is here.
private struct ItemMatchCard: View {
    let match: ItemMatch
    /// They need it brought.
    let wantsDelivery: Bool
    let isAsking: Bool
    let onOpen: (ItemPlace) -> Void
    let onReview: (ItemMatch) -> Void
    let onAsk: (ItemMatch) -> Void

    /// The item's own price is never shown as if it were all of it.
    private var price: String {
        if let total = match.totalCents { return total == 0 ? "Free" : "\(DealMoney.text(cents: total)) total" }
        guard let headline = match.headline else { return "No price yet" }
        return wantsDelivery ? "\(headline), before delivery" : headline
    }

    /// What the headline doesn't say: which item, or its price; and where.
    private var under: String {
        [match.fits ? match.title : price, match.placeLine].compactMap(\.self).joined(separator: " \u{00B7} ")
    }

    private var lines: [String] {
        [[match.whenLine, match.condition].compactMap(\.self).joined(separator: " \u{00B7} ")].filter { !$0.isEmpty }
            + match.has.map(\.line)
            + [match.why, match.wordsMissing.isEmpty ? nil : "Not in the listing: \(match.wordsMissing.joined(separator: ", "))"]
            .compactMap(\.self)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { if let id = match.listingId { onOpen(.listing(id)) } } label: {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text((match.fits ? match.headline ?? match.title : match.title).dotsStay)
                            .scaledFont(16, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        Text(under.dotsStay)
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        ForEach(lines, id: \.self) { line in
                            Text(line.dotsStay)
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                        .padding(.top, 2)
                        .accessibilityHidden(true)
                }
                .contentShape(Rectangle())
                .pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("deal.item.\(match.id)")
            if match.fits, match.terms != nil {
                link("Review offer", hint: match.title, identifier: "deal.item.review.\(match.id)") { onReview(match) }
            } else if !match.fits, !match.missing.isEmpty, !match.asked {
                link(
                    isAsking ? "Sending\u{2026}" : "Ask the seller",
                    hint: match.missing.map(\.question).joined(separator: " "),
                    identifier: "deal.item.ask.\(match.id)"
                ) { onAsk(match) }
                    .disabled(isAsking || !NetworkMonitor.shared.isOnline)
            }
        }
        .dealBox()
    }

    private func link(_ title: String, hint: String, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityHint(hint)
        .accessibilityIdentifier(identifier)
    }
}

/// A seller's comparison: the offer Pantopus would accept, and the way to all of them.
struct SellerGoalSections: View {
    let page: DealPageResponse
    let item: ItemGoalPage
    let onOpen: (ItemPlace) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let best = item.best, let listingId = item.listingId {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    VStack(alignment: .leading, spacing: 2) {
                        DealNote(text: best.name)
                        DealHeading(text: best.view.title)
                    }
                    if let why = item.recommendation, let line = why.line {
                        DealCard(title: why.title, line: line, tone: .info, identifier: "deal.best.why")
                    }
                    DecisionButton(act: Decision.Act(
                        id: "best",
                        title: best.view.totalCents > 0 ? "Review \(ItemOffersModel.price(best)) offer" : "Review the offer"
                    )) { onOpen(.offers(listingId: listingId, offer: best.id)) }
                        .accessibilityIdentifier("deal.best.go")
                }
                .padding(Spacing.s4)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).strokeBorder(Theme.Color.primary600, lineWidth: 2))
            }
            if let words = item.noPick { DealCard(title: words, tone: .warning, identifier: "deal.noPick") }
            if let none = page.none { DealCard(title: none.title, line: none.line, identifier: "deal.none") }
            if let listingId = item.listingId {
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    DealRow(label: item.countLine ?? "Your offers", value: "See them", opens: true, identifier: "deal.allOffers") {
                        onOpen(.offers(listingId: listingId, offer: nil))
                    }
                    PlaceRowDivider()
                    DealRow(label: "The listing", value: "See it", opens: true, identifier: "deal.listing") { onOpen(.listing(listingId)) }
                }
            }
            if let line = item.evidence?.line, page.state == "on" {
                DealOverline(text: "Prices around here")
                DealNote(text: line).accessibilityIdentifier("deal.evidence")
            }
        }
    }
}
