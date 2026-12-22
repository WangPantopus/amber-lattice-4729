//
//  BookingsInboxBeside.swift
//  Pantopus
//
//  The inbox on a big screen, where a booking opens beside the list (the big
//  screens build, 2026-12-20). Pending is a queue: its first request opens by
//  itself, which only reads it, and once it is answered the next one takes its
//  place, so Approve and Decline always stand beside a whole request. A
//  request the person has in hand is never swapped for another: only one
//  nobody has touched, or one they answered and then left alone. The other
//  tabs open nothing by themselves: beside Upcoming stands the booking that
//  comes next, with a button that opens it, and beside Past and Cancelled what
//  a tap does. Phones and narrow windows have none of this.
//

import SwiftUI

extension BookingsInboxViewModel {
    /// Whose the booking open beside the list is.
    enum OpenedUse {
        /// The list's: it opened by itself, and nobody has touched it yet. A narrow window puts it away, and the next
        /// request takes its place once it waits no more.
        case byItself
        /// The person's: they picked it, touched it, or opened something from it. It stays, whoever answers it.
        case theirs
        /// They answered it and have left it alone since: the next request takes its place, if one waits when the list is
        /// read again. If none does, it is theirs.
        case answered
    }

    /// What stands beside the list while nothing is open.
    struct BesideFacts: Equatable {
        /// The tab last read.
        let tab: BookingStatusFilter
        /// Upcoming's soonest booking; nil for a list narrowed by a search or a filter, which says nothing of the day.
        var next: BookingDTO?
        var today = 0
        /// Today's among them.
        var nextSevenDays = 0
    }

    /// Whether the list works as a queue now: requests this person may answer, beside the open one, none searched for.
    private var isQueue: Bool {
        opensBeside && selectedTab == .pending && canManage
            && searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Said by the screen: a booking opens beside the list, or is pushed over it.
    func showsBeside(_ beside: Bool) {
        opensBeside = beside
        if beside {
            openFirstRequest()
        } else if openedUse == .byItself {
            // Nobody asked for it: a narrow window shows the list, not a booking over it. Wide again, it is back.
            putAwayId = opened?.id
            opened = nil
        }
    }

    /// While nothing is open: the request a narrow window put away, if it still waits, else the first.
    func openFirstRequest() {
        guard isQueue, phase == .ready, opened == nil else { return }
        guard let request = bookings.first(where: { $0.id == putAwayId }) ?? bookings.first else { return }
        openByItself(request.id)
    }

    /// The open request leaves the queue: the one that followed it in `before` takes its place, else the first. False,
    /// with the open one left as it is, when none waits.
    func openNextRequest(after before: [BookingDTO]) -> Bool {
        guard isQueue, let shown = opened?.id else { return false }
        let waiting = Set(bookings.map(\.id)).subtracting([shown])
        let following = before.map(\.id).drop { $0 != shown }.first { waiting.contains($0) }
        guard let next = following ?? bookings.first(where: { waiting.contains($0.id) })?.id else { return false }
        openByItself(next)
        return true
    }

    /// The person touched the open booking, or opened its sheet, its question or its chat: it is theirs, after its
    /// answer too.
    func openedIsUsed(_ id: String) {
        if opened?.id == id { openedUse = .theirs }
    }

    /// The open booking is approved, declined or cancelled here, from its page or from its row. A colleague's answer
    /// doesn't come this way.
    func openedIsAnswered(_ id: String) {
        if opened?.id == id { openedUse = .answered }
    }

    /// An answer given from a row went through: the open request makes way for the next at once. One that stays, because
    /// none waits or something was opened from it meanwhile, is read again.
    func rowIsAnswered(_ booking: BookingDTO, after before: [BookingDTO]) {
        if opened?.id == booking.id, openedUse == .answered, openNextRequest(after: before) { return }
        rowChanged(booking)
    }

    /// A row's sheet went through. One swiped down before that is no answer to go on from: the person has gone on
    /// already, and what they opened since stays.
    func rowIsDone(_ sheet: BookingActionSheet) {
        guard sheet.isAnswer, activeSheet == sheet else { return rowChanged(sheet.booking) }
        openedIsAnswered(sheet.booking.id)
        rowIsAnswered(sheet.booking, after: bookings)
    }

    /// The list was read: an open request that waits no more makes room for the next, unless it is in the person's hands.
    func keepsQueueGoing(after before: [BookingDTO]) {
        if let shown = opened?.id, openedUse != .theirs, !bookings.contains(where: { $0.id == shown }),
           !openNextRequest(after: before) {
            if openedUse == .byItself {
                // Someone else answered it, and none waits: its page would still offer to.
                opened = nil
            } else {
                // They answered the last one: its page is theirs to go on with, whatever comes in later.
                openedUse = .theirs
            }
        }
        openFirstRequest()
    }

    private func openByItself(_ id: String) {
        opened = OpenedBooking(id: id)
        openedUse = .byItself
        putAwayId = nil
    }

    /// What the side says while nothing is open: the facts of the list last read; while another tab is being read, only
    /// what that one is. Nil before the first, and while a queue is being read: its first request opens there.
    var factsShown: BesideFacts? {
        guard let besideFacts, besideFacts.tab != selectedTab else { return besideFacts }
        return selectedTab == .pending && canManage ? nil : BesideFacts(tab: selectedTab)
    }

    /// The facts of the list just read.
    func factsBeside(now: Date = Date()) -> BesideFacts {
        var facts = BesideFacts(tab: selectedTab)
        guard selectedTab == .upcoming, appliedFilters?.eventTypeId == nil, appliedFilters?.dateRange == nil,
              searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return facts }
        let calendar = Calendar.current
        let starts = bookings.compactMap { $0.startAt.flatMap(SchedulingTime.parseUTC) }
        let week = calendar.date(byAdding: .day, value: 7, to: calendar.startOfDay(for: now)) ?? now
        facts.next = bookings.min { ($0.startAt ?? "~") < ($1.startAt ?? "~") }
        facts.today = starts.count { calendar.isDate($0, inSameDayAs: now) }
        facts.nextSevenDays = starts.count { $0 < week }
        return facts
    }
}

extension BookingDetailViewModel {
    /// Something is open from this page, or on its way: a sheet, its question, the chat.
    var hasSomethingOpen: Bool {
        activeSheet != nil || asksNoShow || chat != nil || isOpeningChat
    }
}

extension BookingsInboxView {
    /// Beside the list while nothing is open.
    func besideNote(_ facts: BookingsInboxViewModel.BesideFacts) -> BesideListNote {
        guard let next = facts.next else {
            return BesideListNote(icon: facts.tab.besideIcon, title: facts.tab.besideTitle, line: "Pick one to see it here.")
        }
        let who = [next.inviteeName ?? "Guest", viewModel.eventName(for: next)].compactMap { $0 }.joined(separator: " · ")
        var counts = [
            BesideListNote.Count(label: "Today", value: facts.today),
            BesideListNote.Count(label: "Next 7 days", value: facts.nextSevenDays)
        ]
        if viewModel.canManage, viewModel.pendingCount > 0 {
            counts.append(BesideListNote.Count(label: "To approve", value: viewModel.pendingCount))
        }
        return BesideListNote(
            icon: .calendarClock,
            title: "Up next",
            line: "\(who)\n\(BookingsTime.relativeWhen(startUTC: next.startAt))",
            counts: counts,
            action: BesideListNote.Action(title: "Open booking", identifier: "scheduling.bookingsInbox.openNext") {
                viewModel.openDetail(next)
            }
        )
    }
}

private extension BookingStatusFilter {
    var besideIcon: PantopusIcon {
        switch self {
        case .upcoming: .calendarClock
        case .pending: .clock
        case .past: .history
        case .cancelled: .circleSlash
        }
    }

    var besideTitle: String {
        switch self {
        case .upcoming: "Upcoming bookings"
        case .pending: "Waiting for approval"
        case .past: "Past bookings"
        case .cancelled: "Cancelled bookings"
        }
    }
}
