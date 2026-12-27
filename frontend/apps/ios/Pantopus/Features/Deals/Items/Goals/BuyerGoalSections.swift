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
    let onReview: (ItemMatch) -> Void
    let onReviewProposal: (ItemProposal) -> Void
    let onAsk: (ItemMatch) -> Void

    private var wantsDelivery: Bool {
        if case let .buyer(terms)? = page.terms { return terms.handoff == "delivery" }
        return false
    }

    /// What stands in the frame isn't repeated under it.
    private var others: [ItemMatch] {
        item.matches.filter { match in
            guard let proposal = item.proposal, proposal.kind == "match" else { return true }
            return match.id != proposal.ref?.id ?? proposal.listingId
        }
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
                DealOverline(text: item.proposal?.kind == "match" ? "Also fits" : page.matchesLine ?? "What fits")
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
            if let line = item.privateLine { DealNote(text: line).accessibilityIdentifier("deal.privateLine") }
        }
    }

    private func card(_ match: ItemMatch) -> some View {
        ItemMatchCard(
            match: match,
            wantsDelivery: wantsDelivery,
            isAsking: asking == match.id,
            onOpen: onOpen,
            onReview: { match in
                guard let id = match.privateId else { return onReview(match) }
                PrivateOfferHandover.keep(match.offer, for: id)
                onOpen(.privately(id))
            },
            onAsk: onAsk
        )
    }

    private func go(_ proposal: ItemProposal) {
        if let id = proposal.privateId {
            PrivateOfferHandover.keep(proposal.offer, for: id)
            onOpen(.privately(id))
        } else if let talk = proposal.talk, let listingId = proposal.listingId {
            onOpen(.talk(listingId: listingId, id: talk.id))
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
                    line: Self.line(of: offer),
                    badge: offer.badge,
                    opens: offer.place != nil,
                    identifier: "deal.offer.\(offer.id)",
                    action: offer.place.map { place in { onOpen(place) } }
                )
            }
        }
    }

    private static func line(of offer: ItemOwnOffer) -> String {
        let parts = [offer.line, offer.badge == nil ? standing(offer.status) : nil, offer.note]
        return parts.compactMap(\.self).joined(separator: ". ").replacingOccurrences(of: "..", with: ".")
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

/// The one Pantopus would look at first: its full price as the largest thing, one line of what matters, why it is this one behind a
/// closed row, and the only filled button.
struct ItemProposalCard: View {
    let proposal: ItemProposal
    let onOpen: (ItemPlace) -> Void
    let onGo: (ItemProposal) -> Void

    /// "Not all you asked for" is said as what it is.
    private var isAll: Bool {
        proposal.needsTitle?.hasPrefix("Not all") != true
    }

    /// "Desk $215 · Delivery $15": what the price is made of, where it is more than one thing.
    private var charges: String? {
        let parts = proposal.rows.filter { $0.strong != true }
        return parts.count < 2 ? nil : parts.map { "\($0.label) \($0.value)" }.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            // Its photo over the whole card; a drawing stands beside its name.
            if picture.hasPhoto { picture }
            HStack(alignment: .center, spacing: Spacing.s3) {
                if !picture.hasPhoto { picture }
                VStack(alignment: .leading, spacing: 0) {
                    PrivateLabel(words: proposal.audienceLine)
                    name
                }
            }
            price
            DealBadgeLabel(badge: proposal.badge)
            if let charges { quiet(charges) }
            needs
            if let why = proposal.card?.why ?? proposal.why, !why.isEmpty { DealWhy(line: why, identifier: "deal.proposal.why") }
            if let note = proposal.note { DealNote(text: note) }
            if proposal.talk != nil || proposal.terms != nil || proposal.privateId != nil {
                DecisionButton(act: Decision.Act(id: "go", title: proposal.button)) { onGo(proposal) }
                    .padding(.top, Spacing.s1)
                    .accessibilityIdentifier("deal.proposal.go")
            }
        }
        .dealResultFrame()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("deal.proposal")
    }

    private var picture: ItemPicture {
        ItemPicture(card: proposal.card, size: 56, isWide: true)
    }

    private var name: some View {
        Button { if let place = proposal.place { onOpen(place) } } label: {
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
    }

    /// "$230", "delivered", and "$45 below asking" where that is on record.
    @ViewBuilder private var price: some View {
        if let card = proposal.card, let price = card.price {
            DealPrice(text: [price, card.priceNote.map(DealWords.capital)].compactMap(\.self).joined(separator: " · "))
            if let difference = card.difference {
                Text(difference)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.success)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("deal.proposal.difference")
            }
        } else {
            DealPrice(text: proposal.title)
        }
    }

    /// "Electric, confirmed by the seller. Pickup today from 5 to 6 PM."
    @ViewBuilder private var needs: some View {
        if !isAll, let title = proposal.needsTitle {
            DealCard(title: title, line: proposal.needsLine, tone: .warning, identifier: "deal.proposal.needs")
        } else if let card = proposal.card, card.when != nil || card.completeLine != nil {
            VStack(alignment: .leading, spacing: 2) {
                if let when = card.when { Text(when.dotsStay).scaledFont(16, weight: .semibold) }
                if let line = card.completeLine { Text(line.dotsStay).scaledFont(16) }
            }
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("deal.proposal.needs")
        } else if let line = proposal.needsLine ?? proposal.needsTitle {
            Text(line.dotsStay)
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("deal.proposal.needs")
        }
    }

    private func quiet(_ words: String) -> some View {
        Text(words.dotsStay)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// One that fits, or might: everything it would cost, and why it is here.
private struct ItemMatchCard: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let match: ItemMatch
    /// They need it brought.
    let wantsDelivery: Bool
    let isAsking: Bool
    let onOpen: (ItemPlace) -> Void
    let onReview: (ItemMatch) -> Void
    let onAsk: (ItemMatch) -> Void

    /// The item's own price is never shown as if it were all of it.
    private var price: String {
        if let price = match.card?.price { return [price, match.card?.priceNote].compactMap(\.self).joined(separator: " \u{00B7} ") }
        if let total = match.totalCents { return total == 0 ? "Free" : "\(DealMoney.text(cents: total)) total" }
        guard let headline = match.headline else { return "No price yet" }
        return wantsDelivery ? "\(headline), before delivery" : headline
    }

    /// What the headline doesn't say: which item, or its price; and where.
    private var under: String {
        let first = match.fits || match.card?.price != nil ? match.title : price
        return [first, match.placeLine, match.ownerLine].compactMap(\.self).joined(separator: " \u{00B7} ")
    }

    private var lines: [String] {
        var lines = [String]()
        let first = [match.whenLine, match.condition].compactMap(\.self).joined(separator: " \u{00B7} ")
        if !first.isEmpty { lines.append(first) }
        lines += match.has.map(\.line)
        if let why = match.why { lines.append(why) }
        if !match.wordsMissing.isEmpty { lines.append("Not in the listing: \(match.wordsMissing.joined(separator: ", "))") }
        return lines
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { if let place = match.place { onOpen(place) } } label: {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    if !typeSize.isAccessibilitySize { ItemPicture(card: match.card, url: match.photos.first?.url) }
                    VStack(alignment: .leading, spacing: 2) {
                        PrivateLabel(words: match.audienceLine)
                        if match.card?.price != nil {
                            Text(price)
                                .scaledFont(19, weight: .bold)
                                .monospacedDigit()
                                .foregroundStyle(Theme.Color.appText)
                        } else {
                            Text((match.fits ? match.headline ?? match.title : match.title).dotsStay)
                                .scaledFont(16, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                        }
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
            if match.fits, match.terms != nil || match.privateId != nil {
                link("Review offer", hint: match.title, identifier: "deal.item.review.\(match.id)") { onReview(match) }
            } else if !match.fits, !match.missing.isEmpty, !match.asked {
                link(
                    isAsking ? "Sending\u{2026}" : match.privateId == nil ? "Ask the seller" : "Ask the owner",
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
            if let best = item.best, let all = allOffers(at: best.id) {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    HStack(spacing: Spacing.s3) {
                        BidderFace(person: best.person, size: 46)
                        Text(best.name)
                            .scaledFont(17, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    DealPrice(text: best.view.title)
                    if let line = best.view.receives { DealNote(text: line).accessibilityIdentifier("deal.best.receives") }
                    DealBadgeLabel(badge: best.badge)
                    if let line = best.view.lead ?? best.view.line { DealNote(text: line) }
                    if let line = item.recommendation?.line { DealWhy(line: line, identifier: "deal.best.why") }
                    DecisionButton(act: Decision.Act(
                        id: "best",
                        title: best.view.totalCents > 0 ? "Review \(ItemOffersModel.price(best)) offer" : "Review the offer"
                    )) { onOpen(all) }
                        .padding(.top, Spacing.s1)
                        .accessibilityIdentifier("deal.best.go")
                }
                .dealResultFrame()
            }
            if let words = item.noPick { DealCard(title: words, tone: .warning, identifier: "deal.noPick") }
            if let none = page.none { DealCard(title: none.title, line: none.line, identifier: "deal.none") }
            if let all = allOffers(at: nil) {
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    DealRow(label: item.countLine ?? "Your offers", value: "See them", opens: true, identifier: "deal.allOffers") {
                        onOpen(all)
                    }
                    if let listingId = item.listingId {
                        PlaceRowDivider()
                        DealRow(label: "The listing", value: "See it", opens: true, identifier: "deal.listing") {
                            onOpen(.listing(listingId))
                        }
                    }
                }
            }
            if let line = item.evidence?.line, page.state == "on" {
                DealOverline(text: "Prices around here")
                DealNote(text: line).accessibilityIdentifier("deal.evidence")
            }
        }
    }

    /// Its offers stand on a private thing's own page.
    private func allOffers(at offer: String?) -> ItemPlace? {
        item.ref.map { $0.isPrivate ? .privately($0.id) : .offers(listingId: $0.id, offer: offer) }
    }
}

// Where each opens: a private thing on its own page, everything else on its listing.

private extension ItemMatch {
    var place: ItemPlace? {
        privateId.map(ItemPlace.privately) ?? listingId.map(ItemPlace.listing)
    }
}

private extension ItemProposal {
    var place: ItemPlace? {
        privateId.map(ItemPlace.privately) ?? listingId.map(ItemPlace.listing)
    }
}

private extension ItemOwnOffer {
    var place: ItemPlace? {
        privateId.map(ItemPlace.privately) ?? listingId.map(ItemPlace.listing)
    }
}
