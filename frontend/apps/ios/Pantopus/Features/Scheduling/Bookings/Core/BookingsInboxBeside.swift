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
//  a tap does. An empty tab keeps what Upcoming said, else says how many
//  requests wait. With nothing booked yet the page isn't parted: its words have
//  all of it. Phones and narrow windows have none of this.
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
        /// All of it: not a list narrowed by a search or a filter, which says nothing of the other tabs.
        var isWhole = false
        /// Upcoming's soonest booking, also beside another tab with none; nil for a list narrowed by a search or a filter,
        /// which says nothing of the day.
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

    /// Where the open request stands among the waiting ones, and its neighbors. Nil outside the queue, for one that waits
    /// alone, and once it is answered.
    var queuePlace: BookingQueuePlace? {
        guard isQueue, bookings.count > 1, let place = bookings.firstIndex(where: { $0.id == opened?.id }) else { return nil }
        return BookingQueuePlace(
            number: place + 1,
            count: bookings.count,
            previous: place > 0 ? bookings[place - 1] : nil,
            next: place + 1 < bookings.count ? bookings[place + 1] : nil
        )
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
        guard let request = bookings.first(where: { $0.id == putAwayId }) ?? firstToAnswer(bookings) else { return }
        openByItself(request.id)
    }

    /// The soonest that can still take place. One whose time went by unanswered comes after them.
    private func firstToAnswer(_ waiting: [BookingDTO]) -> BookingDTO? {
        waiting.first { ($0.startAt.flatMap(SchedulingTime.parseUTC) ?? .distantPast) > .now } ?? waiting.first
    }

    /// The open request leaves the queue: the one that followed it in `before` takes its place, else the first. False,
    /// with the open one left as it is, when none waits.
    func openNextRequest(after before: [BookingDTO]) -> Bool {
        guard isQueue, let shown = opened?.id else { return false }
        let waiting = bookings.filter { $0.id != shown }
        let following = before.map(\.id).drop { $0 != shown }.lazy.compactMap { id in waiting.first { $0.id == id } }.first
        guard let next = following ?? firstToAnswer(waiting) else { return false }
        openByItself(next.id)
        AccessibilityNotification.Announcement("Next request: \(next.inviteeName ?? "Guest")").post()
        return true
    }

    /// The person touched or scrolled the open booking, or opened something from it: it is theirs, after its answer too.
    func openedIsUsed(_ id: String) {
        guard opened?.id == id else { return }
        openedUse = .theirs
        openedUses += 1
    }

    /// The open booking is approved, declined or cancelled here, from its page or from its row. A colleague's answer
    /// doesn't come this way.
    func openedIsAnswered(_ id: String) {
        lastUpcoming = []
        if opened?.id == id { openedUse = .answered }
    }

    /// An answer given from a row went through: the open request makes way for the next at once. One that stays, because
    /// none waits or something was opened from it meanwhile, is read again (`rowChanged`: what was opened from it closes).
    func rowIsAnswered(_ booking: BookingDTO, after before: [BookingDTO]) {
        if opened?.id == booking.id, openedUse == .answered, openNextRequest(after: before) { return }
        rowChanged(booking)
    }

    /// A row's sheet went through. One swiped down before that is no answer to go on from: the person has gone on
    /// already, and the booking they opened since stays.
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

    /// Not one booking so far, in any tab: the words have the whole page, also while another tab is read. The first
    /// booking brings the two sides, for good. (Until the first answer they are there: most have some.)
    var isNew: Bool {
        hasAnswer && !hasHadBookings
    }

    /// False where the list couldn't be read: nothing beside it then asks to pick one.
    var hasBesideNote: Bool {
        if case .error = phase { false } else { true }
    }

    /// The tab is empty and nothing comes up, but requests wait in Pending.
    var onlyRequestsWait: Bool {
        isEmpty && selectedTab != .pending && pendingCount > 0 && besideFacts?.isWhole == true && besideFacts?.next == nil
    }

    /// What the side says while nothing is open: the facts of the list last read; while another tab is being read, only
    /// what that one is. Nil before the first, and while a queue is being read: its first request opens there.
    var factsShown: BesideFacts? {
        guard let besideFacts, besideFacts.tab != selectedTab else { return besideFacts }
        return selectedTab == .pending && canManage ? nil : BesideFacts(tab: selectedTab)
    }

    /// The facts of the list just read; of Upcoming as it was last read where this one has no bookings.
    func factsBeside(now: Date = Date()) -> BesideFacts {
        var facts = BesideFacts(tab: selectedTab)
        guard appliedFilters?.eventTypeId == nil, appliedFilters?.dateRange == nil,
              searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return facts }
        facts.isWhole = true
        if selectedTab == .upcoming {
            lastUpcoming = bookings
        } else {
            guard bookings.isEmpty else { return facts }
            lastUpcoming.removeAll { ($0.startAt.flatMap(SchedulingTime.parseUTC) ?? .distantPast) <= now }
        }
        let calendar = Calendar.current
        let starts = lastUpcoming.compactMap { $0.startAt.flatMap(SchedulingTime.parseUTC) }
        let week = calendar.date(byAdding: .day, value: 7, to: calendar.startOfDay(for: now)) ?? now
        facts.next = lastUpcoming.min { ($0.startAt ?? "~") < ($1.startAt ?? "~") }
        facts.today = starts.count { calendar.isDate($0, inSameDayAs: now) }
        facts.nextSevenDays = starts.count { $0 < week }
        return facts
    }
}

extension View {
    /// The person begins to scroll this view. iOS 18 says so; before it nothing is told.
    @ViewBuilder
    func onScrollByHand(_ action: @escaping () -> Void) -> some View {
        if #available(iOS 18.0, *) {
            onScrollPhaseChange { _, phase in
                if phase == .interacting { action() }
            }
        } else {
            self
        }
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
            if viewModel.onlyRequestsWait { return requestsNote }
            if viewModel.isEmpty { return BesideListNote(icon: facts.tab.besideIcon, line: "What you pick opens here.") }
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

extension BookingsInboxView {
    /// "2 requests wait for your answer.", with the button that shows them.
    private var requestsNote: BesideListNote {
        let count = viewModel.pendingCount
        let waiting = count == 1 ? "1 request waits" : "\(count) requests wait"
        return BesideListNote(
            icon: BookingStatusFilter.pending.besideIcon,
            title: BookingStatusFilter.pending.besideTitle,
            line: "\(waiting) for \(viewModel.canManage ? "your" : "an") answer.",
            action: BesideListNote.Action(
                title: count == 1 ? "See the request" : "See the requests",
                identifier: "scheduling.bookingsInbox.openRequests"
            ) { Task { await viewModel.selectTab(.pending) } }
        )
    }

    /// The column the list has beside an open booking (`ListBesideDetail`). With nothing booked yet the page isn't
    /// parted: its words have all of it, and the tabs, the search box and the grey rows stand where the first booking
    /// will find them, so nothing moves when it comes. Nil everywhere else: as wide as the list.
    var listColumn: CGFloat? {
        guard viewModel.isNew, viewModel.opened == nil, WideLayout.isBigScreen, !dynamicTypeSize.isAccessibilitySize,
              pageWidth >= ListBesideDetailWidth.minimumScreenWidth else { return nil }
        return ListBesideDetailWidth.list(in: pageWidth, hinge: hinge)
    }
}

extension View {
    /// At the leading edge, no wider than the list's column; nil: as wide as it was.
    func inListColumn(_ width: CGFloat?) -> some View {
        frame(maxWidth: width ?? .infinity)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// What went wrong with a booking's action, over the list until it is closed.
struct BookingActionBanner: View {
    let message: String
    let onClose: () -> Void

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.alertCircle, size: 15, color: Theme.Color.error)
            Text(message)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.error)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: onClose) {
                Icon(.x, size: 13, color: Theme.Color.error)
                    .iconPointer()
                    .hitAreaOnBigScreens(horizontal: 15, vertical: 15)
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.errorBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
    }
}

/// Where a request stands among those that wait, and the ones above and below it in the list.
struct BookingQueuePlace {
    let number: Int
    let count: Int
    let previous: BookingDTO?
    let next: BookingDTO?
}

/// "2 of 4" with the request above it in the list and the one below, at the top of a request in the queue.
struct BookingQueueSteps: View {
    let inbox: BookingsInboxViewModel

    var body: some View {
        if let place = inbox.queuePlace {
            HStack(spacing: Spacing.s1) {
                Text("\(place.number) of \(place.count)")
                    .font(.system(size: 13, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityLabel("Request \(place.number) of \(place.count)")
                step(.chevronUp, label: "Previous request", to: place.previous)
                step(.chevronDown, label: "Next request", to: place.next)
            }
            .padding(.leading, Spacing.s2)
        }
    }

    private func step(_ icon: PantopusIcon, label: String, to request: BookingDTO?) -> some View {
        Button {
            guard let request else { return }
            inbox.openDetail(request)
            // The page is made anew, this button with it: said, so nobody has to look for whose request it is now.
            let place = inbox.queuePlace.map { "Request \($0.number) of \($0.count): " } ?? ""
            AccessibilityNotification.Announcement("\(place)\(request.inviteeName ?? "Guest")").post()
        } label: {
            Icon(icon, size: 18, color: request == nil ? Theme.Color.appTextMuted.opacity(0.5) : Theme.Color.appText)
                .frame(width: 34, height: 34)
                .contentShape(Rectangle())
                .pointerHighlight()
                .hitAreaOnBigScreens(horizontal: 5, vertical: 5)
        }
        .buttonStyle(.plain)
        .disabled(request == nil)
        .accessibilityLabel(label)
        .accessibilityIdentifier("scheduling.bookingDetail.\(icon == .chevronUp ? "previous" : "next")Request")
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
