//
//  GigDetailViewModel+Scope.swift
//  Pantopus
//
//  What the task page says while `gig_scope` is on (`docs/product/deal-agent/02-pilot-contract.md`, sections 3, 4 and 7):
//  what the job includes, a helper's bid that has to be looked at again, and a counter-offer that also asks for more work.
//

import Foundation

extension GigDetailViewModel {
    /// A helper's discussion of the terms (`docs/product/deal-agent/05-negotiation-contract.md`, section 6). It is asked for also
    /// while its own switch is off: one that is under way has to be found, and can be ended.
    func loadTalks(whileCurrent: () -> Bool) async {
        guard usesScope, !viewerIsOwner, rawGig?.status?.lowercased() == "open" || talkList?.talks.isEmpty == false else {
            talkList = nil
            return
        }
        // Without an answer what was there stays.
        guard let fresh = try? await api.request(GigTalkEndpoints.list(on: .gig(gigId)), as: GigTalkList.self),
              whileCurrent() else { return }
        talkList = fresh
    }

    /// Whether a bid by hand would end a discussion. On a slow connection the page stands there before it knows.
    func learnsOfDiscussion() async -> Bool {
        if talkList == nil { await loadTalks { true } }
        return isDiscussing
    }

    /// The discussion there is: before the bid while it goes on, and after it ended only where there is no bid.
    var helperTalk: GigTalkItem? {
        talkList?.talks.first.flatMap { $0.isLive || !viewerCanEditBid ? $0 : nil }
    }

    /// "Suggest terms first", under "Send a bid".
    var talkStart: GigTalkList.Start? {
        viewerIsOwner || viewerCanEditBid || rawGig?.status?.lowercased() != "open" ? nil : talkList?.start
    }

    /// A bid that is sent, changed or withdrawn by hand ends it.
    var isDiscussing: Bool {
        helperTalk?.isLive == true
    }

    /// While it goes on the way to it is the main button, never the one that would end it.
    var leadsToDiscussion: Bool {
        isDiscussing && rawGig?.status?.lowercased() == "open"
    }

    /// The bar while terms are discussed, or can be. Nil keeps it as it is.
    func talkDock(_ dock: ContentDetailDock) -> ContentDetailDock? {
        if leadsToDiscussion, let talk = helperTalk {
            return ContentDetailDock(
                secondary: dock.secondary,
                primary: ContentDetailDockButton(label: talk.state == "agreed" ? "See the settled terms" : "See the discussion"),
                quiet: ContentDetailDockButton(label: viewerCanEditBid ? "Change my bid by hand" : "Send a bid without it")
            )
        }
        guard let talkStart, dock.primary.enabled else { return nil }
        return ContentDetailDock(
            secondary: dock.secondary,
            primary: dock.primary,
            quiet: ContentDetailDockButton(label: talkStart.label),
            quietNote: talkStart.line
        )
    }

    /// The poster picked them and is on the payment step: nothing is booked, nobody can change the bid meanwhile, and there
    /// is no second one to send. On every task, with or without a list of what it includes.
    var viewerIsBeingPaidFor: Bool {
        !viewerIsOwner && rawGig?.status?.lowercased() == "open" && viewerBid?.status?.lowercased() == "pending_payment"
    }

    /// It can be withdrawn from while Pantopus does the booking. The task has a read key only where that can happen; the server
    /// refuses it for a payment by hand, and says so.
    var mayWithdrawWhilePaidFor: Bool {
        viewerIsBeingPaidFor && rawGig?.readKey != nil
    }

    /// Pantopus reserved them until a moment ago, and their bid stands as before.
    var viewerWasReserved: Bool {
        endedReservation != nil && endedReservation == viewerBid?.id && viewerCanEditBid
    }

    /// The first thing on the page while they are reserved, and once they were (drawings 81B and 57B): the bid itself stands further down.
    var standing: ContentDetailModule? {
        if let reserved = viewerReservation {
            return .standing(ContentDetailStanding(title: reserved.title, line: reserved.line, waits: true))
        }
        if let endedWords, viewerCanEditBid {
            return .standing(ContentDetailStanding(title: endedWords.title, line: endedWords.line ?? "", waits: false))
        }
        guard viewerWasReserved else { return nil }
        return .standing(ContentDetailStanding(
            title: "You aren\u{2019}t reserved any more.", line: "Your offer still stands.", waits: false
        ))
    }

    /// Changing a bid that is reserved would end that, so the bar only writes to the poster. "Withdraw" stands with the bid.
    func reservedDock(_ dock: ContentDetailDock) -> ContentDetailDock? {
        guard viewerReservation != nil || viewerIsBeingPaidFor, let message = dock.secondary else { return nil }
        return ContentDetailDock(only: message)
    }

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
            label: [
                [time, DealTimes.name(of: zone, at: from)].compactMap(\.self).joined(separator: " "),
                gig.estimatedDuration.flatMap(DealTimes.about(hours:))
            ].compactMap(\.self).joined(separator: " \u{00B7} ")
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
        var bid = BidDTO(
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
        bid.byLine = byLine ?? other.byLine
        bid.badge = badge ?? other.badge
        return bid
    }
}
