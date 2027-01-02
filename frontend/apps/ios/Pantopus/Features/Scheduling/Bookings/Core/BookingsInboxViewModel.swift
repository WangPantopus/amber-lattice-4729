//
//  BookingsInboxViewModel.swift
//  Pantopus
//
//  E1 Bookings Inbox (Stream I8). Owner-scoped host list driven by
//  `GET /bookings?status&q`: the four tabs map to the `status` filter
//  (upcoming/pending/past/cancelled), the search field maps to `q`, and a
//  best-effort summary fetch powers the Pending badge. Pending rows approve
//  optimistically (refetch-on-error); decline/reschedule/cancel open the local
//  E3/E4/E5 sheets. Loading / empty / error are all first-class.
//

import SwiftUI

@Observable
@MainActor
final class BookingsInboxViewModel {
    enum Phase: Equatable {
        case loading
        case ready
        case error(message: String)
    }

    let owner: SchedulingOwner
    private let push: @MainActor (SchedulingRoute) -> Void
    private let actions: BookingActions

    private(set) var phase: Phase = .loading
    private(set) var bookings: [BookingDTO] = []
    private(set) var eventNames: [String: String] = [:]
    private(set) var pendingCount = 0
    /// The first list was read, or couldn't be; and whether one read here had a booking, or a request waits (`isNew`).
    private(set) var hasAnswer = false
    private(set) var hasHadBookings = false

    var selectedTab: BookingStatusFilter = .upcoming
    var searchVisible = false
    var searchText = ""
    /// Transient action failure (approve/decline) surfaced as an inline banner.
    var actionError: String?
    var activeSheet: BookingActionSheet?
    /// Drives the E9 filter bottom sheet, presented from the top-bar filter icon.
    var filterSheetVisible = false
    /// The most recently applied filter set. The event-type / date-range facets
    /// are forwarded on every `fetch()` (tab switches and refreshes included) so
    /// the list matches the sheet CTA's "Show N bookings" count. `nil` until the
    /// host applies a filter.
    private(set) var appliedFilters: BookingFilters?

    private var didLoad = false
    private var fetchGeneration = 0
    /// When Approve was last tapped on a row.
    @ObservationIgnored private var approvedAt: ContinuousClock.Instant?
    /// Approved from their rows here, on the way or through: a list read before the server is done still has them waiting.
    @ObservationIgnored private var approvedHere: Set<String> = []
    /// At a business: this person may change its bookings (its owner, or `bookings.manage`). Nothing is offered before
    /// that is known.
    private var mayManage = false
    /// The server has said what this person may do. Until it has, each read of the list asks again.
    private var accessIsKnown = false

    /// Approve, Decline, Reschedule and Cancel are offered.
    var canManage: Bool {
        owner.businessIdValue == nil || mayManage
    }

    /// `again`: asked even when it is known, for someone whose role changed while the list was open.
    func readAccess(again: Bool = false) async {
        guard again || !accessIsKnown, let id = owner.businessIdValue else { return }
        let access = await NavigationDrawerAccess.read(for: .business(id: id, title: "", subtitle: ""))
        guard let access else { return }
        mayManage = access.business("bookings.manage")
        accessIsKnown = true
        openFirstRequest()
    }

    var accent: Color {
        owner.theme.accent
    }

    init(
        owner: SchedulingOwner,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        actions: BookingActions
    ) {
        self.owner = owner
        self.push = push
        self.actions = actions
    }

    // MARK: - Derived

    /// The list grouped into the rendered sections: a single "Needs your
    /// approval" group on the Pending tab, otherwise relative day buckets.
    var sections: [BookingSection] {
        if selectedTab == .pending {
            return bookings.isEmpty ? [] : [
                BookingSection(
                    title: canManage ? "Needs your approval" : "Waiting for approval",
                    showsApprovalDot: canManage,
                    bookings: bookings
                )
            ]
        }
        let grouped = Dictionary(grouping: bookings) { booking in
            BookingDaySection.section(forStartUTC: booking.startAt)
        }
        let ascending = !selectedTab.isDescending
        return grouped
            .sorted { ascending ? $0.key.order < $1.key.order : $0.key.order > $1.key.order }
            .map { key, value in
                BookingSection(
                    title: key.title,
                    showsApprovalDot: false,
                    bookings: value.sorted {
                        ascending ? ($0.startAt ?? "") < ($1.startAt ?? "") : ($0.startAt ?? "") > ($1.startAt ?? "")
                    }
                )
            }
    }

    var isEmpty: Bool {
        phase == .ready && bookings.isEmpty
    }

    func eventName(for booking: BookingDTO) -> String? {
        booking.serviceName ?? booking.eventTypeId.flatMap { eventNames[$0] }
    }

    // MARK: - Loading

    func load() async {
        guard !didLoad else { return }
        didLoad = true
        await loadEventNames()
        await loadSummary()
        // Business Mode may have asked for the requests meanwhile ("1 booking request"): the list just read stays on screen.
        await fetch(quietly: phase == .ready)
        // Its page was put away while it read (another link came in): the next one reads, with no error there wasn't.
        if Task.isCancelled, phase != .ready { (didLoad, phase) = (false, .loading) }
    }

    func refresh() async {
        await readAccess(again: true)
        await loadSummary()
        // "Up next" stands beside an empty tab with what Upcoming said when it was last open.
        if opensBeside, selectedTab != .upcoming, !lastUpcoming.isEmpty {
            let upcoming = await (try? actions.list(status: .upcoming, search: nil)) ?? []
            // Emptied meanwhile: a booking was answered here, and this list may be from before it.
            if !lastUpcoming.isEmpty { lastUpcoming = upcoming }
        }
        await fetch()
    }

    /// Back from a booking that may have been changed: what is on screen stays while it reads, and when it can't.
    func reread() async {
        guard phase == .ready else { return }
        lastUpcoming = []
        await readAccess()
        await loadSummary()
        guard phase == .ready else { return }
        await fetch(quietly: true)
    }

    func selectTab(_ tab: BookingStatusFilter) async {
        guard tab != selectedTab else { return }
        selectedTab = tab
        await fetchOthers()
    }

    func toggleSearch() {
        searchVisible.toggle()
        if !searchVisible, !searchText.isEmpty {
            searchText = ""
            Task { await fetchOthers() }
        }
    }

    func submitSearch() async {
        await fetchOthers()
    }

    // MARK: - Filter sheet (E9)

    /// Open the E9 filter sheet from the top-bar filter icon.
    func presentFilterSheet() {
        filterSheetVisible = true
    }

    /// Build the filter sheet's view-model, seeding its event-type facet from the
    /// inbox's best-effort event-type name map. The filter VM counts results
    /// against this owner.
    func makeFilterViewModel() -> BookingFilterViewModel {
        let options = eventNames
            .map { BookingFilterViewModel.EventTypeOption(id: $0.key, name: $0.value) }
            .sorted { $0.name < $1.name }
        return BookingFilterViewModel(owner: owner, eventTypeOptions: options, client: .shared)
    }

    /// Apply a filter set returned by the E9 sheet. The status facet maps onto
    /// the inbox tab and the text facet onto the search field; the event-type /
    /// date-range facets are stored in `appliedFilters` and forwarded to
    /// `GET /bookings?status&event_type_id&from&to&q` by `fetch()`.
    ///
    /// The status is read via its `queryValue` string (not the facet enum type)
    /// to stay clear of the inbox-vs-facet `BookingStatusFilter` name collision.
    func applyFilters(_ filters: BookingFilters) async {
        appliedFilters = filters
        searchText = filters.search
        searchVisible = searchVisible || !filters.search.trimmingCharacters(in: .whitespaces).isEmpty
        switch filters.status?.queryValue {
        case "upcoming": selectedTab = .upcoming
        case "pending": selectedTab = .pending
        case "past": selectedTab = .past // facet-only `.noShow` also maps here
        case "cancelled": selectedTab = .cancelled
        default: break // no status facet → keep current tab
        }
        await fetchOthers()
    }

    /// Another tab, search or filter lists other bookings: the one open beside the list closes once they are read,
    /// unless it is one of them. One approved or cancelled while it is open stays.
    private func fetchOthers() async {
        putAwayId = nil
        let usesBefore = openedUses
        await fetch()
        // One they went on with while the list was on its way stays, with what they typed in it.
        if let shown = opened, phase == .ready, openedUses == usesBefore, !bookings.contains(where: { $0.id == shown.id }) {
            opened = nil
        }
        openFirstRequest()
    }

    private func fetch(quietly: Bool = false) async {
        fetchGeneration &+= 1
        let generation = fetchGeneration
        if !quietly { phase = .loading }
        let bounds = appliedFilters?.dateBounds() ?? (from: nil, to: nil)
        do {
            var result = try await actions.list(
                status: selectedTab,
                search: searchText,
                eventTypeId: appliedFilters?.eventTypeId,
                from: bounds.from,
                to: bounds.to
            )
            // The facet-only No-show status queries `past` then narrows
            // client-side, mirroring the sheet's live count.
            if appliedFilters?.status == .noShow, selectedTab == .past {
                result = result.filter { $0.status == "no_show" }
            }
            if selectedTab == .pending { result.removeAll { approvedHere.contains($0.id) } }
            guard generation == fetchGeneration else { return }
            let before = bookings
            bookings = result
            hasAnswer = true
            if !result.isEmpty { hasHadBookings = true }
            phase = .ready
            besideFacts = factsBeside()
            keepsQueueGoing(after: before)
        } catch {
            guard generation == fetchGeneration, !quietly else { return }
            hasAnswer = true
            phase = .error(message: (error as? SchedulingError)?.userMessage ?? "Couldn't load bookings.")
        }
    }

    /// Best-effort Pending badge count, derived from the pending bookings list
    /// — the summary endpoint carries no `pendingCount` on the wire. Failure
    /// leaves the badge unchanged.
    private func loadSummary() async {
        guard let pending = try? await actions.list(status: .pending, search: nil) else { return }
        if !pending.isEmpty { hasHadBookings = true }
        pendingCount = pending.count { !approvedHere.contains($0.id) }
    }

    /// Best-effort event-type name map so rows can show the event title (the
    /// list endpoint omits it). Failure simply hides the row subtitle.
    private func loadEventNames() async {
        guard let names = try? await actions.eventTypeNames() else { return }
        eventNames = names
    }

    // MARK: - Quick actions

    /// Optimistic approve: drop the row, confirm server-side, restore + surface
    /// on failure. PAST_DEADLINE / ALREADY_APPROVED come back as a typed message.
    /// The rollback is generation-guarded: a tab switch / filter apply while the
    /// approve is in flight refetches the list, and putting the row back would
    /// bring the previous tab's into the new one.
    func approve(_ booking: BookingDTO) async {
        // The row goes at once and the next one's Approve moves up under the finger: the rest of a double tap, however
        // long it goes on, would approve that person, and take their payment.
        let tappedBefore = approvedAt
        approvedAt = .now
        guard tappedBefore.map({ $0.duration(to: .now) > .milliseconds(600) }) ?? true else { return }
        actionError = nil
        approvedHere.insert(booking.id)
        let snapshot = bookings
        let generation = fetchGeneration
        bookings.removeAll { $0.id == booking.id }
        if pendingCount > 0 { pendingCount -= 1 }
        openedIsAnswered(booking.id)
        do {
            _ = try await actions.approve(id: booking.id, reviewed: ReviewedBooking(booking))
            rowIsAnswered(booking, after: snapshot)
        } catch {
            // Its row and the message push the others down: a tap on its way would land on someone else's Approve.
            approvedAt = .now
            approvedHere.remove(booking.id)
            pendingCount += 1
            openedIsUsed(booking.id)
            actionError = approveErrorMessage(error, verb: "approve")
            if generation == fetchGeneration { putBack(booking, asIn: snapshot) }
            // The count, and the row where a list read meanwhile had left it out.
            await reread()
        }
    }

    /// Only the row that wasn't approved comes back, where it was: others may have been answered meanwhile.
    private func putBack(_ booking: BookingDTO, asIn before: [BookingDTO]) {
        guard !bookings.contains(where: { $0.id == booking.id }) else { return }
        let following = before.drop { $0.id != booking.id }.map(\.id)
        bookings.insert(booking, at: bookings.firstIndex { following.contains($0.id) } ?? bookings.endIndex)
    }

    func presentDecline(_ booking: BookingDTO) {
        activeSheet = .decline(booking)
    }

    func presentReschedule(_ booking: BookingDTO) {
        activeSheet = .reschedule(booking)
    }

    func presentCancel(_ booking: BookingDTO) {
        activeSheet = .cancel(booking)
    }

    /// The booking open beside the list on a big screen (`ListBesideDetail`).
    struct OpenedBooking: Hashable {
        let id: String
        /// Goes up when something done from its row changed it, so the open booking is read again.
        var changes = 0
    }

    /// Nil while none is open beside the list.
    var opened: OpenedBooking? {
        didSet {
            if opened?.id != oldValue?.id { openedUse = .theirs }
        }
    }

    /// Set by the screen while a booking opens beside the list (a big screen) instead of being pushed.
    var opensBeside = false
    /// Whose the open booking is: the list's, the person's, or answered.
    @ObservationIgnored var openedUse = OpenedUse.theirs
    /// How often the person has used an open booking.
    @ObservationIgnored var openedUses = 0
    /// The request that had opened by itself when the window was made narrow: it opens again once there is room.
    @ObservationIgnored var putAwayId: String?
    /// What the list last read says beside itself while nothing is open (`factsShown`). Nil before the first.
    private(set) var besideFacts: BesideFacts?
    /// Upcoming as last read, whole, for the note beside an empty tab. Empty once a booking changed since.
    @ObservationIgnored var lastUpcoming: [BookingDTO] = []

    /// A row's tap and "View details".
    func openDetail(_ booking: BookingDTO) {
        guard opensBeside else {
            push(.bookingDetail(owner: owner, bookingId: booking.id))
            return
        }
        if opened?.id != booking.id { opened = OpenedBooking(id: booking.id) }
        openedIsUsed(booking.id)
    }

    /// Something done from the open booking's own row changed it: its page is made anew and reads it again, so what was
    /// opened from it (a sheet, a question) closes.
    func rowChanged(_ booking: BookingDTO) {
        if opened?.id == booking.id { opened?.changes += 1 }
    }

    /// Pushes `route` onto the tab's stack: what the booking open beside the list opens goes over both.
    func open(_ route: SchedulingRoute) {
        if let shown = opened?.id { openedIsUsed(shown) }
        push(route)
    }

    /// FAB / empty-state CTA — jump to the booking-page screen (C1, I4) where the
    /// shareable link lives.
    func shareBookingLink() {
        push(.bookingPageManagement(owner: owner))
    }

    /// Called by a sheet on success: refresh the list + badge so the optimistic
    /// removal is reconciled against the server. A sheet swiped down before that
    /// doesn't close the one opened since.
    func handleSheetCompleted(_ sheet: BookingActionSheet) async {
        if activeSheet == sheet { activeSheet = nil }
        await refresh()
    }

    /// Overflow-menu actions for a row, contextual to its status.
    func menuActions(for booking: BookingDTO) -> [BookingRowAction] {
        var items: [BookingRowAction] = [
            BookingRowAction(title: "View details", icon: .arrowUpRight) { [weak self] in self?.openDetail(booking) }
        ]
        guard canManage else { return items }
        let status = SchedulingPillStatus(backend: booking.status)
        switch status {
        case .pending:
            items.insert(BookingRowAction(title: "Approve", icon: .check) { [weak self] in
                Task { await self?.approve(booking) }
            }, at: 0)
            items.append(BookingRowAction(title: "Decline", icon: .x, isDestructive: true) { [weak self] in
                self?.presentDecline(booking)
            })
        case .confirmed, .active:
            // A business's visit that has started is neither moved nor cancelled.
            if owner.businessIdValue != nil, let start = booking.startAt.flatMap(SchedulingTime.parseUTC), start <= Date() { break }
            items.append(BookingRowAction(title: "Reschedule", icon: .calendarClock) { [weak self] in
                self?.presentReschedule(booking)
            })
            items.append(BookingRowAction(title: "Cancel", icon: .xCircle, isDestructive: true) { [weak self] in
                self?.presentCancel(booking)
            })
        default:
            break
        }
        return items
    }
}

extension BookingsInboxViewModel {
    private func approveErrorMessage(_ error: Error, verb: String) -> String {
        guard let scheduling = error as? SchedulingError else { return "Couldn't \(verb). Try again." }
        switch scheduling {
        case let .conflict(code, message):
            switch code {
            case "PAST_DEADLINE": return "It's past the deadline to \(verb) this booking."
            case "ALREADY_APPROVED": return "This booking was already approved."
            case "INVALID_STATUS": return "This booking can no longer be \(verb)d."
            default: return message ?? "Couldn't \(verb). Try again."
            }
        default:
            return scheduling.userMessage ?? "Couldn't \(verb). Try again."
        }
    }
}

/// A rendered inbox section (a day bucket, or the pending "Needs your approval").
struct BookingSection: Identifiable {
    var id: String {
        title
    }

    let title: String
    let showsApprovalDot: Bool
    let bookings: [BookingDTO]
}

#if DEBUG
extension BookingsInboxViewModel {
    static func previewLoaded(tab: BookingStatusFilter = .upcoming) -> BookingsInboxViewModel {
        let vm = BookingsInboxViewModel(owner: .personal, push: { _ in }, actions: BookingActions(owner: .personal))
        vm.selectedTab = tab
        vm.eventNames = ["et1": "30-min intro call", "et2": "Garden walkthrough"]
        vm.pendingCount = 2
        vm.bookings = [
            .preview(
                id: "b1",
                status: tab == .pending ? "pending" : "confirmed",
                ownerType: "user",
                invitee: "Dana Whitfield",
                start: "2030-06-18T21:00:00Z",
                eventTypeId: "et1"
            ),
            .preview(
                id: "b2",
                status: tab == .pending ? "pending" : "confirmed",
                ownerType: "home",
                invitee: "Mara Reyes",
                start: "2030-06-18T23:30:00Z",
                eventTypeId: "et2"
            )
        ]
        vm.phase = .ready
        vm.didLoad = true
        return vm
    }

    static func previewEmpty() -> BookingsInboxViewModel {
        let vm = BookingsInboxViewModel(owner: .personal, push: { _ in }, actions: BookingActions(owner: .personal))
        vm.phase = .ready
        vm.didLoad = true
        return vm
    }
}
#endif
