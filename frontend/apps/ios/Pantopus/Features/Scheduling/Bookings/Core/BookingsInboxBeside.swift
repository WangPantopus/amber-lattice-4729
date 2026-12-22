//
//  BookingsInboxBeside.swift
//  Pantopus
//
//  The inbox on a big screen, where a booking opens beside the list (the big
//  screens build, 2026-12-20). Pending is a queue: its first request opens by
//  itself, which only reads it, and once it is answered the next one takes its
//  place, so Approve and Decline always stand beside a whole request. The
//  other tabs open nothing by themselves: beside Upcoming stands the booking
//  that comes next, with a button that opens it, and beside Past and Cancelled
//  what a tap does. Phones and narrow windows have none of this.
//

import SwiftUI

extension BookingsInboxViewModel {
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
        } else if openedByItself {
            // Nobody asked for it: a narrow window shows the list, not a booking over it.
            opened = nil
        }
    }

    /// The first request, while nothing is open.
    func openFirstRequest() {
        guard isQueue, phase == .ready, opened == nil, let first = bookings.first else { return }
        openByItself(first.id)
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

    /// From the booking open beside the list: it was read, or something done in it changed it.
    func openedChanged() async {
        openedReads += 1
        // The first is what it was opened with.
        if openedReads > 1 { answeredId = opened?.id }
        await reread()
    }

    /// The list was read: an answered request, or one that opened by itself and waits no more, makes room for the next.
    func keepsQueueGoing(after before: [BookingDTO]) {
        if let shown = opened?.id, openedByItself || answeredId == shown, !bookings.contains(where: { $0.id == shown }) {
            _ = openNextRequest(after: before)
        }
        openFirstRequest()
    }

    private func openByItself(_ id: String) {
        opened = OpenedBooking(id: id)
        openedByItself = true
    }

    /// The facts of the list just read.
    func factsBeside(now: Date = Date()) -> BesideFacts {
        var facts = BesideFacts(tab: selectedTab)
        guard selectedTab == .upcoming, appliedFilters == nil,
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
