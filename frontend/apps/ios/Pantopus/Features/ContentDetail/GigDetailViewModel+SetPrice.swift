//
//  GigDetailViewModel+SetPrice.swift
//  Pantopus
//
//  What the task page says about a price the poster set
//  (docs/product/gigs-set-prices/README.md): the helper's own offer, a Need
//  now accept, and the helper's one ask for a new price before starting.
//  The requests themselves are in `GigDetailViewModel`.
//

import Foundation

/// Where the assigned helper's one ask for a new price stands ("Bigger than described?").
enum GigNewPriceStage: Equatable {
    /// The helper may ask: once a task, before the start.
    case canAsk
    /// The poster has not answered yet.
    case waiting(GigChangeOrderDTO)
    /// The poster agreed, and the first amount is still being released.
    case agreed(GigChangeOrderDTO)
    /// The poster kept the agreed price.
    case kept(GigChangeOrderDTO)
}

extension GigDetailViewModel {
    /// How this task's price works, as the server says it.
    var priceStyle: GigPriceStyle {
        rawGig?.priceStyle ?? .openBids
    }

    var hasPostersPrice: Bool {
        priceStyle.hasPostersPrice
    }

    private var status: String {
        (rawGig?.status ?? "").lowercased()
    }

    // MARK: - The helper's own offer

    /// Where the viewer's offer on a set price stands. Nil when there is nothing to say: no offer, or one that lapsed or
    /// was taken back.
    var viewerOfferNote: String? {
        guard priceStyle == .setPrice, !viewerIsOwner, !viewerIsWorker, let bid = viewerBid, let amount = bid.bidAmount else { return nil }
        let mine = GigOwnerBidsPanel.amountLabel(amount)
        // Under "Pantopus, for you" it is Pantopus that speaks.
        let yes = bid.byLine == nil ? "You said yes to \(mine)." : "I said yes to \(mine)."
        let said = bid.isSuggestedPrice ? "You suggested \(mine)." : yes
        switch (bid.status?.lowercased(), status) {
        case ("pending", "open"):
            return Self.weekdayTime(bid.expiresAt).map { "\(said) They have until \($0) to pick." } ?? said
        case ("pending", "assigned"), ("pending", "in_progress"):
            return "\(said) Someone else was picked. Your offer still stands until it lapses, in case plans change."
        case ("pending_payment", _):
            return said
        case ("rejected", "open"):
            let passed = "They passed on \(mine)."
            guard let price = rawGig?.price, price != amount else { return passed }
            return "\(passed) You can still do it for \(GigOwnerBidsPanel.amountLabel(price))."
        default:
            return nil
        }
    }

    /// "Do it for $40 instead": back from the price they suggested to the posted one.
    var canTakePostedPrice: Bool {
        viewerCanEditBid && viewerBid?.isSuggestedPrice == true && viewerReservation == nil
    }

    /// Also while Pantopus asks the poster's bank: the server says so.
    var canTakeBackOffer: Bool {
        viewerBid?.status?.lowercased() == "pending" || viewerBid?.canWithdrawWhilePaidFor == true
    }

    /// "Thu 9:40 PM"
    static func weekdayTime(_ iso: String?) -> String? {
        guard let date = parseTimestamp(iso) else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "EEE h:mm a"
        return formatter.string(from: date)
    }

    // MARK: - Need now

    /// What the helper who took a Need now task reads until they start: whether the money is held.
    var needNowNote: String? {
        guard viewerIsWorker, priceStyle == .needNow, status == "assigned", let price = rawGig?.price, price > 0 else { return nil }
        let held = rawGig?.paymentStatus.map { $0 == "authorized" } ?? (paymentHeldOnAccept == true)
        return held
            ? "It's yours. \(GigOwnerBidsPanel.amountLabel(price)) is held for you."
            : "It's yours, but don't set off yet: the payment isn't held. We've asked them to fix it."
    }

    // MARK: - Bigger than described

    /// The one ask on this assignment, for either party, before the work starts. An ask answered before the helper was
    /// picked again (at the new price) is history, and they can't ask a second time.
    var newPriceStage: GigNewPriceStage? {
        guard hasPostersPrice, viewerIsWorker || viewerIsOwner, let gig = rawGig, let helper = gig.acceptedBy,
              status == "assigned", (gig.startedAt ?? "").isEmpty, (gig.price ?? 0) > 0, changeOrdersAreKnown else { return nil }
        let asks = changeOrders.filter { ($0.amountChange ?? 0) > 0 && $0.requestedBy == helper }
        guard let ask = asks.first(where: { isOnThisAssignment($0, gig) }) else {
            return viewerIsWorker && asks.isEmpty && !keepsPrice ? .canAsk : nil
        }
        switch ask.status?.lowercased() {
        case "pending": return .waiting(ask)
        case "approved": return .agreed(ask)
        case "rejected": return viewerIsWorker ? .kept(ask) : nil
        default: return nil
        }
    }

    /// A visit two people agreed on in private: the server refuses a new price, so neither asking nor agreeing is offered.
    var keepsPrice: Bool {
        rawGig?.words?.privateVisit == true
    }

    private func isOnThisAssignment(_ order: GigChangeOrderDTO, _ gig: GigDTO) -> Bool {
        guard let made = Self.parseTimestamp(order.createdAt), let picked = Self.parseTimestamp(gig.acceptedAt) else {
            return order.status?.lowercased() == "pending"
        }
        return made >= picked
    }

    /// A new price is waiting for an answer, or for the first amount to be released: the work waits with it.
    var newPriceIsOpen: Bool {
        switch newPriceStage {
        case .waiting, .agreed: true
        case .canAsk, .kept, nil: false
        }
    }

    /// The whole price asked for: the agreed one and what the helper adds.
    func newTotal(_ order: GigChangeOrderDTO) -> String {
        GigOwnerBidsPanel.amountLabel((rawGig?.price ?? 0) + (order.amountChange ?? 0))
    }

    /// The helper asks for a new total. Returns an error string for the form.
    func askForNewPrice(total: Double, reason: String) async -> String? {
        let more = ((total - (rawGig?.price ?? 0)) * 100).rounded() / 100
        return await proposeChangeOrder(type: .priceIncrease, description: reason, amountChange: more, timeChangeMinutes: nil)
    }

    /// The changes listed under "Changes": the open ask has its own card.
    var listedChangeOrders: [GigChangeOrderDTO] {
        switch newPriceStage {
        case let .waiting(ask), let .agreed(ask), let .kept(ask): changeOrders.filter { $0.id != ask.id }
        case .canAsk, nil: changeOrders
        }
    }
}
