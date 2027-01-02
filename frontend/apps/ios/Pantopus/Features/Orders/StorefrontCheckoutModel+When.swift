//
//  StorefrontCheckoutModel+When.swift
//  Pantopus
//
//  When the order is picked up (Phase C1): as soon as possible, or at a time the buyer chooses, also while the shop is
//  closed. A time that filled up, or that the shop doesn't offer any more, is let go and another is chosen.
//

import Foundation

extension StorefrontCheckoutModel {
    /// "Schedule" is picked and no time is: choosing one is the next step.
    var needsTime: Bool {
        isScheduling && bag?.pickup == nil && !isApart && !isPaused && !isBringing
    }

    /// Until when the shop would answer isn't known yet.
    var owesTime: Bool {
        isBringing ? !isShipping && delivery.time == nil : needsTime || isApart
    }

    /// The shop takes no orders at all just now, whatever is in the bag.
    private var isPaused: Bool {
        problem?.code == .storePaused
    }

    /// What is in the bag, while one of it is a batch with a pickup window of its own; else nothing. Once the bag is priced the server's
    /// word counts, not the page's: the shop may have moved the window meanwhile, or sell the thing without one.
    var batchBag: [String] {
        let ids = Set(bag?.lines.map(\.itemId) ?? [])
        let hasOne = preview.map { $0.pickupWindow != nil } ?? ids.contains { batches[$0]?.state() == .open }
        return hasOne ? ids.sorted() : []
    }

    /// When the first batch in the bag can't be ordered any more: the bag is priced again then.
    var lastMoment: Date? {
        StorefrontTime.date(preview?.pickupWindow?.orderUntil)
    }

    /// The shop's time zone beside the chosen time, for somebody whose phone reads another clock then.
    var pickupZone: String? {
        preview?.pickupWindow?.otherZone ?? times.otherTimeZone
    }

    /// A time can be chosen: the shop takes orders for later, or a batch in the bag has its window.
    var takesSchedule: Bool {
        !isPaused && !isBringing && (offersLater || !batchBag.isEmpty)
    }

    /// A batch whose window hasn't begun can't be had as soon as possible: a time is all there is to choose.
    var mustSchedule: Bool {
        guard !batchBag.isEmpty, !isPaused, !isBringing else { return false }
        let starts = preview.map { [$0.pickupWindow?.from] } ?? batchBag.map { batches[$0]?.pickupFrom }
        return starts.contains { StorefrontTime.date($0).map { $0 > Date() } ?? false }
    }

    /// Two things in the bag are never picked up at one time: one has to go, and there is no time to choose.
    var isApart: Bool {
        problem?.code == .noSharedPickupTime
    }

    /// Something in the bag can't be had as it is: it is marked at its line, and has to be put right or taken out first.
    var hasMarkedLine: Bool {
        guard let problem else { return false }
        return !problem.short.isEmpty || problem.chooseAgain != nil
    }

    /// Whether a time is asked for in the bag: not while a batch in it is over, nor while two things share no time.
    var showsTime: Bool {
        takesSchedule && !isApart && problem?.over.isEmpty != false
    }

    /// A time was chosen, or came with a link, and the shop takes no orders for later (any more): only a yes makes it an order for now.
    var timeGone: Bool {
        (bag?.pickup != nil || bag?.owesTime == true) && !takesSchedule && !isPaused && !isBringing
    }

    /// "Pickup Sat, Jan 2, 9:00 AM – 12:00 PM" under a batch's name: as the server has it by now, before that as the page had it.
    func batchWords(_ line: StorefrontBagLine) -> String? {
        guard !isBringing else { return nil }
        if let preview { return preview.pickupWindow?.pickupWords(for: line.itemId) }
        guard let batch = batches[line.itemId], batch.state() == .open else { return nil }
        return batch.pickupWords
    }

    /// Why none of it can be had. A batch the server calls over, whose last moment hasn't passed, was stopped by its shop.
    func overWords(_ line: StorefrontBagLine) -> String {
        guard problem?.over.contains(line.itemId) == true else { return StorefrontItem.WhyNot.soldOut.words }
        return batches[line.itemId]?.state() == .closed ? StorefrontItem.WhyNot.closed.words : StorefrontItem.WhyNot.off.words
    }

    func takeItNow() {
        bags.setPickup(nil, businessId: businessId)
        changed(after: .zero)
    }

    /// No time fits everything in the bag: one has to go.
    var noneFits: Bool {
        guard let window = preview?.pickupWindow, let bag, isScheduling, !isBringing, case let .loaded(days) = times.state,
              days.isEmpty else { return false }
        let own = Set(window.items.map(\.catalogItemId))
        return bag.lines.contains { !own.contains($0.itemId) }
    }

    /// Why no time is offered for a bag with a batch in it.
    var noTimesWords: String? {
        guard let window = preview?.pickupWindow, let bag else { return nil }
        let own = Set(window.items.map(\.catalogItemId))
        guard bag.lines.contains(where: { !own.contains($0.itemId) }) else { return "No pickup times are left for this." }
        let name = window.items.count == 1 ? window.items[0].name : "what has its own pickup time"
        return "No pickup time fits everything in your bag. Order \(name) by itself."
    }

    /// The bag may have a time already, or a link asked for one; a time that isn't offered any more is let go.
    func openTimes() async {
        // The pickup time they chose stands while the bag is to be brought.
        guard !isBringing else { return }
        guard takesSchedule else {
            if wantedPickup != nil { bags.loseTime(businessId: businessId) }
            wantedPickup = nil
            return
        }
        if let wanted = wantedPickup {
            wantedPickup = nil
            await readTimes()
            if let found = times.slot(startingAt: wanted) {
                bags.setPickup(.init(found.slot, on: found.day), businessId: businessId)
            } else {
                // The time they were sent here for can't be had: it never becomes "as soon as possible" unasked.
                bags.loseTime(businessId: businessId)
                isScheduling = true
                if times.isRead { timeLost = "That pickup time is no longer available. Choose another time." }
                return
            }
        }
        isScheduling = bag?.pickup != nil || bag?.owesTime == true || mustSchedule
        if bag?.owesTime == true, timeLost == nil { timeLost = "Choose your pickup time again." }
    }

    func readTimes() async {
        await times.read(at: pickupPlaceId, for: batchBag)
    }

    func schedule(_ on: Bool) {
        guard on != isScheduling else { return }
        isScheduling = on
        closedChoseSchedule = false
        timeLost = nil
        choseNow = !on
        if !on { bags.setPickup(nil, businessId: businessId) }
        changed(after: .zero)
    }

    func pick(_ pickup: StorefrontBag.Pickup) {
        var pickup = pickup
        if !batchBag.isEmpty { pickup.forBatch = true }
        isScheduling = true
        closedChoseSchedule = false
        timeLost = nil
        bags.setPickup(pickup, businessId: businessId)
        changed(after: .zero)
    }

    /// The time went to someone else (`full`), or the shop's hours changed: another is chosen.
    func loseTime(saying words: String, full: Bool) {
        // The server's list of times can be half a minute old: this one isn't offered again from it.
        if let start = bag?.pickup?.startAt { times.lose(start, full: full) }
        bags.loseTime(businessId: businessId)
        isScheduling = takesSchedule
        problem = nil
        notice = words
        timeLost = words
        Task { await readTimes() }
    }

    /// What the server says of the pickup time: its words, that it is gone, or that now isn't possible.
    func takeTime(_ answer: StorefrontPreviewDTO) {
        guard !isPaused, !isBringing else { return }
        // The batch left the bag, or came into it.
        if mustSchedule { isScheduling = true } else if !takesSchedule { isScheduling = false }
        if let words = answer.scheduledPickupText, var kept = bag?.pickup, kept.words != words {
            kept.words = words
            bags.setPickup(kept, businessId: businessId)
        }
        switch problem?.code {
        case .slotUnavailable where timeGone, .slotFull where timeGone:
            // The batch isn't one any more: that is said, and only a yes makes it an order for now.
            problem = nil
        case .slotUnavailable, .slotFull:
            loseTime(
                saying: problem?.text ?? "That pickup time is no longer available. Choose another time.",
                full: problem?.code == .slotFull
            )
        case .pickupTimeNeeded:
            if bag?.pickup != nil {
                // The shop moved the window meanwhile.
                loseTime(saying: problem?.text ?? "That pickup time is no longer available. Choose another time.", full: false)
            } else {
                // Choosing one is the next step, and the button says so.
                isScheduling = true
                problem = nil
            }
        case .storeClosed where takesSchedule && !choseNow && bag?.pickup == nil:
            // Closed now is no reason to stop: they choose when to pick it up.
            isScheduling = true
            closedChoseSchedule = true
            problem = nil
        default:
            break
        }
    }
}
