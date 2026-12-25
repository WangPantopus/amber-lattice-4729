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
        isScheduling && bag?.pickup == nil
    }

    /// The bag may have a time already, or a link asked for one; a time that isn't offered any more is let go.
    func openTimes() async {
        guard takesSchedule else {
            if bag?.pickup != nil { bags.setPickup(nil, businessId: businessId) }
            return
        }
        if let wanted = wantedPickup {
            wantedPickup = nil
            await readTimes()
            if let found = times.slot(startingAt: wanted) {
                bags.setPickup(.init(found.slot, on: found.day), businessId: businessId)
            } else {
                // The time they were sent here for can't be had: it never becomes "as soon as possible" unasked.
                bags.setPickup(nil, businessId: businessId)
                isScheduling = true
                if times.isRead { timeLost = "That pickup time is no longer available. Choose another time." }
                return
            }
        }
        isScheduling = bag?.pickup != nil
    }

    func readTimes() async {
        await times.read(at: pickupPlaceId)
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
        bags.setPickup(nil, businessId: businessId)
        isScheduling = takesSchedule
        problem = nil
        notice = words
        timeLost = words
        Task { await readTimes() }
    }

    /// What the server says of the pickup time: its words, that it is gone, or that now isn't possible.
    func takeTime(_ answer: StorefrontPreviewDTO) {
        if let words = answer.scheduledPickupText, var kept = bag?.pickup, kept.words != words {
            kept.words = words
            bags.setPickup(kept, businessId: businessId)
        }
        switch problem?.code {
        case .slotUnavailable, .slotFull:
            loseTime(
                saying: problem?.text ?? "That pickup time is no longer available. Choose another time.",
                full: problem?.code == .slotFull
            )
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
