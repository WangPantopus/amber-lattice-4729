//
//  WhosFreeViewModel.swift
//  Pantopus
//
//  Stream I11 — F7 Who's Free · Household Availability. A glanceable heat grid
//  composed from each member's personal availability (`GET /whos-free`, home
//  alias). Free / busy / unknown per member × time-of-day bucket; tap a free
//  block to start a find-a-time or quick-add an event. Members are resolved from
//  the home occupants (the scheduling read returns bare UUIDs). See
//  `reference/calendarly-backend-api.md`.
//

import Foundation

@Observable
@MainActor
final class WhosFreeViewModel {
    enum Phase: Equatable {
        case loading
        case ready
        case error(message: String)
    }

    enum ViewMode: String, Hashable {
        case day
        case week
    }

    enum CellState: Hashable {
        case free
        case busy
        /// Soft-hold / maybe block — design amber `fef3c7`. The home `whos-free`
        /// read only emits free slots today, so this isn't produced from live data
        /// yet (see `deferredBackend`); the grid + legend model it for parity.
        case tentative
        /// Outside the member's working/awake window — design hatched `f9fafb`.
        /// Not distinguished by the current wire contract; modelled for parity.
        case offHours
        case unknown
    }

    struct GridRow: Identifiable, Hashable {
        let member: FindATimeMember
        let cells: [CellState]
        var id: String {
            member.id
        }
    }

    /// One day of the week a big screen shows whole, with the phone's rows for that day alone.
    struct WeekDay: Identifiable, Hashable {
        /// Days from today.
        let offset: Int
        /// Its first moment, in `tz`.
        let start: Date
        /// "Today", "Tomorrow", "Tue, Dec 23".
        let title: String
        let rows: [GridRow]
        var id: Int {
            offset
        }

        func only(memberId: String) -> WeekDay {
            WeekDay(offset: offset, start: start, title: title, rows: rows.filter { $0.member.id == memberId })
        }
    }

    /// 2-hour buckets the design columns map to (8a … 6p).
    static let bucketHours = [8, 10, 12, 14, 16, 18]
    static let columnLabels = ["8a", "10a", "12p", "2p", "4p", "6p"]

    // Dependencies / route context.
    let homeId: String
    private(set) var tz: String
    private let push: @MainActor (SchedulingRoute) -> Void
    private let client: SchedulingClient

    private var owner: SchedulingOwner {
        .home(homeId: homeId)
    }

    // State.
    private(set) var phase: Phase = .loading
    private(set) var rows: [GridRow] = []
    private(set) var hasUnknownMember = false
    /// The seven days from today, day by day; empty until a big screen shows the whole week.
    private(set) var week: [WeekDay] = []
    var viewMode: ViewMode = .day
    private(set) var isActing = false
    var actionMessage: String?
    var actionError: String?

    private var showsWholeWeek = false
    /// The phone's grid was on Day before the whole week showed: it comes back to that.
    private var comesBackToDay = false
    /// The last answer and the day it starts on, to draw the whole week from when a phone-wide Week becomes wide.
    private var loaded: Answer?
    /// Counts the loads, so an answer for a day or week no longer shown is dropped.
    private var loadCount = 0

    private struct Answer {
        /// The first moment of the day it was read on: its "Today".
        let today: Date
        let occupants: OccupantsResponse
        let free: MemberFreeResponse
    }

    init(
        homeId: String,
        tz: String,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient
    ) {
        self.homeId = homeId
        self.tz = tz
        self.push = push
        self.client = client
    }

    // MARK: - Derived

    /// True when no member has a single free block in what is shown.
    var hasNoFreeTime: Bool {
        // The whole week is its seven days: the server's answer runs a day past them.
        let shown = showsWholeWeek ? week.flatMap(\.rows) : rows
        return !shown.isEmpty && shown.allSatisfy { row in row.cells.allSatisfy { $0 != .free } }
    }

    /// The first member who hasn't shared free/busy (all-unknown row) — drives the
    /// opted-out explainer banner ("<name> hasn't shared free/busy").
    var firstUnknownMemberName: String? {
        rows.first { row in row.cells.allSatisfy { $0 == .unknown } }?.member.displayName
    }

    var columnLabels: [String] {
        Self.columnLabels
    }

    // MARK: - Load

    func load() async {
        phase = .loading
        loadCount += 1
        let load = loadCount
        let startOfDay = today
        let days = viewMode == .day ? 1 : 7
        let end = tzCalendar.date(byAdding: .day, value: days, to: startOfDay) ?? startOfDay
        do {
            let occupants: OccupantsResponse = try await client.request(
                HomesEndpoints.listOccupants(homeId: homeId)
            )
            guard load == loadCount else { return }
            let free: MemberFreeResponse = try await client.request(
                SchedulingEndpoints.whosFree(
                    owner: owner,
                    // Day keys must be formatted in the same zone the
                    // start-of-day was computed in — the UTC overload shifts
                    // the requested window by a day for non-UTC homes.
                    from: SchedulingTime.isoDay(startOfDay, tz: tz),
                    to: SchedulingTime.isoDay(end, tz: tz),
                    tz: tz
                )
            )
            guard load == loadCount else { return }
            let answer = Answer(today: startOfDay, occupants: occupants, free: free)
            loaded = answer
            buildGrid(occupants: occupants, free: free)
            if showsWholeWeek { buildWeek(from: answer) }
            phase = .ready
        } catch {
            guard load == loadCount else { return }
            phase = .error(message: Self.message(for: error))
        }
    }

    func refresh() async {
        await load()
    }

    /// Top-bar "Add" — open the find-a-time setup to plan a household time.
    func startFindATime() {
        push(.findATimeSetup(homeId: homeId))
    }

    func setViewMode(_ mode: ViewMode) {
        guard mode != viewMode else { return }
        viewMode = mode
        Task { await load() }
    }

    /// A big screen shows the whole week, day by day; anything narrower goes back to the phone's grid, as it was.
    func showWholeWeek(_ shows: Bool) {
        guard shows != showsWholeWeek else { return }
        showsWholeWeek = shows
        guard shows else {
            if comesBackToDay { read(.day) }
            return
        }
        comesBackToDay = viewMode == .day
        if comesBackToDay {
            read(.week)
        } else if phase != .loading {
            // The Week it showed, unless that was read on an earlier day. One being read draws itself when it comes.
            if let loaded, loaded.today == today { buildWeek(from: loaded) } else { read(.week) }
        }
    }

    private func read(_ mode: ViewMode) {
        viewMode = mode
        // Before the first load there is nothing to load again: it asks for this itself.
        guard loadCount > 0 else { return }
        phase = .loading
        Task { await load() }
    }

    private func buildWeek(from answer: Answer) {
        let calendar = tzCalendar
        let today = answer.today
        let members = answer.occupants.occupants.filter(\.isActive).map(FindATimeMember.init(occupant:))
        let sharedIds = Set(answer.free.members)
        // Each member's free slots by the day they start on.
        let slotsByDay = answer.free.freeByMember.mapValues { slots in
            Dictionary(grouping: slots) { slot -> Int? in
                guard let start = SchedulingTime.parseUTC(slot.start) else { return nil }
                return calendar.dateComponents([.day], from: today, to: calendar.startOfDay(for: start)).day
            }
        }
        week = (0..<7).map { offset in
            let start = calendar.date(byAdding: .day, value: offset, to: today) ?? today
            let rows = members.map { member in
                guard sharedIds.contains(member.id) else { return Self.unknownRow(member) }
                return Self.row(member, slots: slotsByDay[member.id]?[offset] ?? [], tz: tz)
            }
            let title = Self.dayTitle(offset: offset, start: start, tz: calendar.timeZone)
            return WeekDay(offset: offset, start: start, title: title, rows: rows)
        }
    }

    private static func dayTitle(offset: Int, start: Date, tz: TimeZone) -> String {
        switch offset {
        case 0: return "Today"
        case 1: return "Tomorrow"
        default:
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = tz
            formatter.dateFormat = "EEE, MMM d"
            return formatter.string(from: start)
        }
    }

    private static func unknownRow(_ member: FindATimeMember) -> GridRow {
        GridRow(member: member, cells: Array(repeating: .unknown, count: bucketHours.count))
    }

    private static func row(_ member: FindATimeMember, slots: [SlotDTO], tz: String) -> GridRow {
        let freeHours = freeHours(slots: slots, tz: tz)
        let cells = bucketHours.map { hour -> CellState in
            let bucket = Set(hour..<(hour + 2))
            return bucket.isDisjoint(with: freeHours) ? .busy : .free
        }
        return GridRow(member: member, cells: cells)
    }

    private func buildGrid(occupants: OccupantsResponse, free: MemberFreeResponse) {
        let members = occupants.occupants.filter(\.isActive).map(FindATimeMember.init(occupant:))
        let sharedIds = Set(free.members)
        hasUnknownMember = false

        rows = members.map { member in
            if !sharedIds.contains(member.id) {
                hasUnknownMember = true
                return Self.unknownRow(member)
            }
            return Self.row(member, slots: free.freeByMember[member.id] ?? [], tz: tz)
        }
    }

    /// The set of local hours a member is free, derived from their free slots.
    private static func freeHours(slots: [SlotDTO], tz: String) -> Set<Int> {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: tz) ?? .current
        var hours: Set<Int> = []
        for slot in slots {
            guard let start = SchedulingTime.parseUTC(slot.start),
                  let end = SchedulingTime.parseUTC(slot.end) else { continue }
            let startHour = calendar.component(.hour, from: start)
            // Round the end hour up so a 9:00–9:30 slot still covers hour 9.
            let endComponents = calendar.dateComponents([.hour, .minute], from: end)
            let rawEnd = (endComponents.hour ?? startHour) + ((endComponents.minute ?? 0) > 0 ? 1 : 0)
            let endHour = max(startHour + 1, min(rawEnd, 24))
            for hour in startHour..<endHour {
                hours.insert(hour)
            }
        }
        return hours
    }

    // MARK: - Cell tap actions

    func rangeLabel(member: FindATimeMember, bucketIndex: Int, day: WeekDay? = nil) -> String {
        let hour = Self.bucketHours[bucketIndex]
        let hours = "\(Self.hourLabel(hour))–\(Self.hourLabel(hour + 2))"
        return [member.displayName, day?.title, hours, "free"].compactMap(\.self).joined(separator: " · ")
    }

    /// "Find a time here" — seed a single-member find-a-time anchored on the
    /// tapped day and open F5.
    func findATimeHere(member: FindATimeMember, day: WeekDay? = nil) {
        let startOfDay = day?.start ?? today
        let to = tzCalendar.date(byAdding: .day, value: viewMode == .day || day != nil ? 0 : 6, to: startOfDay) ?? startOfDay
        FindATimeDraftStore.draft = FindATimeDraft(
            homeId: homeId,
            title: "Family time",
            members: [member],
            requiredMemberIds: [member.id],
            mode: .collective,
            durationMin: 30,
            from: SchedulingTime.isoDay(startOfDay, tz: tz),
            to: SchedulingTime.isoDay(to, tz: tz),
            tz: tz,
            precomputedSlots: nil
        )
        push(.findATimeSuggested(homeId: homeId, tz: tz))
    }

    /// "Add event" — quick-add a 1-hour household event at the tapped block, today unless a day was tapped.
    func addEvent(member: FindATimeMember, bucketIndex: Int, day: WeekDay? = nil) async {
        guard !isActing else { return }
        isActing = true
        actionError = nil
        let calendar = tzCalendar
        let startOfDay = day?.start ?? today
        let hour = Self.bucketHours[bucketIndex]
        // The hour on the clock, also on a day the clocks change.
        guard let start = calendar.date(bySettingHour: hour, minute: 0, second: 0, of: startOfDay),
              let end = calendar.date(byAdding: .hour, value: 1, to: start) else {
            isActing = false
            return
        }
        let request = CreateHomeEventRequest(
            eventType: CalendarEventCategory.family.rawValue,
            title: "Family time",
            startAt: Self.isoUTC(start),
            endAt: Self.isoUTC(end),
            assignedTo: [member.id],
            requestRsvp: false
        )
        do {
            let _: HomeEventResponse = try await client.request(
                HomesEndpoints.createHomeEvent(homeId: homeId, request: request)
            )
            actionMessage = if let day {
                "Added “Family time” for \(member.displayName): \(day.title), \(Self.hourLabel(hour))."
            } else {
                "Added “Family time” at \(Self.hourLabel(hour)) for \(member.displayName)."
            }
        } catch {
            actionError = Self.message(for: error)
        }
        isActing = false
    }

    // MARK: - Helpers

    /// Today's first moment, in `tz`.
    private var today: Date {
        tzCalendar.startOfDay(for: Date())
    }

    private var tzCalendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: tz) ?? .current
        return calendar
    }

    private static func isoUTC(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.string(from: date)
    }

    private static func hourLabel(_ hour24: Int) -> String {
        let normalized = ((hour24 % 24) + 24) % 24
        let period = normalized < 12 ? "AM" : "PM"
        var hour12 = normalized % 12
        if hour12 == 0 { hour12 = 12 }
        return "\(hour12) \(period)"
    }

    private static func message(for error: Error) -> String {
        if let schedulingError = error as? SchedulingError {
            return schedulingError.userMessage ?? "Couldn't load availability."
        }
        return "Couldn't load availability."
    }
}
