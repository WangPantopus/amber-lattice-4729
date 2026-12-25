//
//  GigDetailViewModel+Scope.swift
//  Pantopus
//
//  What the task page says while `gig_scope` is on (`docs/product/deal-agent/02-pilot-contract.md`, sections 3, 4 and 7):
//  what the job includes, a helper's bid that has to be looked at again, and a counter-offer that also asks for more work.
//

import Foundation

extension GigDetailViewModel {
    /// This task's bids answer what it includes. One from before the list works as it did.
    var usesScope: Bool {
        GigScopeFlags.shared.isOn && rawGig?.requirements != nil
    }

    /// The task changed after the viewer's bid: the poster can't take it until it is confirmed.
    var viewerBidIsOutdated: Bool {
        usesScope && viewerCanEditBid && viewerBid?.scopeOutdated == true
    }

    /// "They also ask you to: Haul away all bags \u{00B7} Include disposal fees".
    var counterAlsoAsks: String? {
        guard viewerHasPendingCounter, let rows = viewerBid?.counterInclude, !rows.isEmpty else { return nil }
        return "They also ask you to: \(rows.map(\.label).joined(separator: " \u{00B7} "))"
    }

    /// "Answer $90": the counter-offer stands further down the page, and the button at the bottom goes there.
    var answersBelow: Bool {
        usesScope && viewerHasPendingCounter
    }

    /// The button at the bottom while the viewer's bid waits for something from them.
    var waitingButton: ContentDetailDockButton? {
        if answersBelow, let amount = viewerBid?.counterAmount {
            return ContentDetailDockButton(label: "Answer \(GigOwnerBidsPanel.amountLabel(amount))")
        }
        guard viewerBidIsOutdated else { return nil }
        return ContentDetailDockButton(label: priceStyle == .setPrice ? "Check your offer" : "Check your bid")
    }

    /// The poster's own words with it, never the app's: they stand in quotation marks.
    var counterWords: String? {
        guard usesScope, viewerHasPendingCounter,
              let words = viewerBid?.counterMessage?.trimmingCharacters(in: .whitespacesAndNewlines), !words.isEmpty else { return nil }
        return "\u{201C}\(words)\u{201D}"
    }

    /// The poster can compare the bids side by side. Need now has none.
    var comparesBids: Bool {
        GigScopeFlags.shared.isOn && LaunchFeatures.openGigs && viewerIsOwner && priceStyle != .needNow
            && rawGig?.status?.lowercased() == "open"
    }

    /// "Get bids" in the composer. Licensed work, and a task from before the list, are asked for quotes.
    static func getsBids(_ gig: GigDTO) -> Bool {
        gig.requirements != nil && GigScopeFlags.shared.isOn
            && GigComposeCategory.from(backendCategory: gig.category)?.isLicensedWork != true
    }

    /// The bid as the poster sees it here, to go with a yes to it.
    func expectedBid(_ bidId: String) -> GigExpectedBid? {
        guard usesScope, let bid = ownerBids.first(where: { $0.id == bidId }), let amount = bid.bidAmount ?? bid.amount else { return nil }
        return GigExpectedBid(amountCents: Int((amount * 100).rounded()), updatedAt: bid.updatedAt)
    }

    /// "Sat · 9 AM–noon": the time a helper's own has to lie in. Nil with the switch off, or without a time.
    static func windowModule(_ gig: GigDTO) -> ContentDetailModule? {
        guard GigScopeFlags.shared.isOn, let from = DealTimes.date(gig.timeWindowStart ?? gig.scheduledStart) else { return nil }
        let zone = gig.timeZone.flatMap(TimeZone.init(identifier:)) ?? .current
        let until = DealTimes.date(gig.timeWindowEnd).flatMap { $0 > from ? $0 : nil }
        let time = until.map { "\(DealTimes.day(from, zone: zone)) · \(DealTimes.range(from, $0, zone: zone))" }
            ?? DealTimes.moment(from, zone: zone)
        return .captionedText(ContentDetailCaptionedText(
            title: "When",
            icon: .calendar,
            label: [time, DealTimes.name(of: zone, at: from)].compactMap(\.self).joined(separator: " ")
        ))
    }

    /// "What's included in the job", under the description.
    static func includedModule(_ gig: GigDTO) -> ContentDetailModule? {
        guard GigScopeFlags.shared.isOn, let rows = gig.requirements, !rows.isEmpty else { return nil }
        return .included(ContentDetailIncluded(
            title: "What\u{2019}s included in the job",
            rows: rows.map { ContentDetailIncluded.Row(id: $0.key, label: $0.label, isPosters: $0.isPosters) }
        ))
    }
}

extension BidDTO {
    /// This bid with what another answer about it says of its scope.
    func withScope(of other: BidDTO?) -> BidDTO {
        guard let other, other.id == id else { return self }
        return BidDTO(
            id: id,
            gigId: gigId,
            userId: userId,
            bidAmount: bidAmount,
            message: message,
            proposedTime: proposedTime,
            status: status,
            createdAt: createdAt,
            updatedAt: updatedAt,
            expiresAt: expiresAt,
            counterAmount: counterAmount,
            counterStatus: counterStatus,
            counteredAt: counteredAt,
            withdrawnAt: withdrawnAt,
            withdrawalReason: withdrawalReason,
            gig: gig,
            bidder: bidder,
            shortlisted: shortlisted,
            yourRank: yourRank,
            topPrice: topPrice,
            postedPrice: postedPrice,
            suggestsPrice: isSuggestedPrice,
            startsAt: startsAt ?? other.startsAt,
            endsAt: endsAt ?? other.endsAt,
            scope: scope ?? other.scope,
            scopeState: scopeState ?? other.scopeState,
            scopeOutdated: scopeOutdated ?? other.scopeOutdated,
            counterInclude: counterInclude ?? other.counterInclude,
            counterMessage: counterMessage ?? other.counterMessage
        )
    }
}
