//
//  BusinessActivityLogViewModel.swift
//  Pantopus
//
//  `GET /api/businesses/:businessId/audit-log` in pages of fifty, projected into the shared ListOfRows shell. On a big
//  screen who and when are picked beside the list (`BusinessActivityFilterColumn`), and it reads bigger pages.
//

import Foundation
import Observation

@Observable
@MainActor
public final class BusinessActivityLogViewModel: ListOfRowsDataSource {
    public var title: String {
        "Activity log"
    }

    public var topBarAction: TopBarAction? {
        nil
    }

    public var tabs: [ListOfRowsTab] {
        []
    }

    public var selectedTab: String = ""

    public var fab: FABAction? {
        nil
    }

    public private(set) var state: ListOfRowsState = .loading
    /// The next page couldn't be read: the list says so under its last line, with a retry, and doesn't ask by itself.
    public private(set) var loadMoreError: String?

    /// Who and when are picked beside the list. They narrow it only while they show there: without them (a narrow
    /// window, the closed Duo) the list is everyone's, as on a phone.
    var showsFilters = false {
        didSet {
            if oldValue != showsFilters, !lines.isEmpty { show() }
        }
    }

    /// Whose changes are listed beside the filters; nil for everyone's.
    private(set) var person: BusinessActivityPerson?
    /// From how long ago.
    private(set) var span = BusinessActivitySpan.all
    /// Who made the changes read so far, the latest first.
    private(set) var people: [BusinessActivityPerson] = []
    /// Counts the picks that make the list anew: it opens at its top, whatever the last one was scrolled to.
    private(set) var picks = 0
    /// Older changes aren't read yet, so someone may still be missing from `people`.
    private var hasMore = true

    private let businessId: String
    private let api: APIClient
    private var lines: [BusinessActivityLine] = []
    private var isReading = false
    private var isLookingBack = false
    /// The log isn't on screen: a read back for one person's few changes stops after the page under way.
    private var isClosed = false
    /// It stopped so, and goes on once the log is back.
    private var stoppedShort = false
    /// Lines asked for at a time. A big screen shows more of them, and names who made them beside the list.
    private static var page: Int {
        WideLayout.isBigScreen ? 200 : 50
    }

    /// Enough new rows to fill any screen, so the end of the list is reached again by scrolling to it.
    private static let screenful = 30

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    public func load() async {
        isClosed = false
        guard lines.isEmpty else {
            if stoppedShort { await loadMoreIfNeeded() }
            return
        }
        state = .loading
        await read(from: 0)
    }

    public func refresh() async {
        // Picking someone makes the list anew, which would stop a read that belongs to the old one's pull to refresh.
        await Task {
            await read(from: 0)
            if showsFilters, listed.count < Self.screenful { await loadMoreIfNeeded() }
        }.value
    }

    /// The next page. With a person or a time picked, a page can hold little or nothing for the list: it reads on until
    /// there is a screenful, or no more. A pick made meanwhile is looked for from the next page on.
    public func loadMoreIfNeeded() async {
        guard !lines.isEmpty, !isLookingBack else { return }
        isLookingBack = true
        defer { isLookingBack = false }
        var pick = picks
        var found = 0
        stoppedShort = false
        while mayHaveMore, found < Self.screenful {
            if isClosed {
                stoppedShort = true
                return
            }
            let read = lines.count
            let had = listed.count
            guard await self.read(from: read), lines.count > read else { return }
            if pick == picks {
                found += listed.count - had
            } else {
                pick = picks
                found = 0
            }
        }
    }

    func close() {
        isClosed = true
    }

    public func retryLoadMore() async {
        loadMoreError = nil
        await loadMoreIfNeeded()
    }

    /// True when a page was read.
    @discardableResult
    private func read(from offset: Int) async -> Bool {
        guard !isReading else { return false }
        isReading = true
        defer { isReading = false }
        let page = Self.page
        do {
            let answer: BusinessActivityResponse = try await api.request(
                BusinessTeamEndpoints.activity(businessId: businessId, limit: page, offset: offset)
            )
            hasMore = answer.entries.count >= page
            loadMoreError = nil
            // Something done meanwhile moves the pages: no line is listed twice.
            var seen = Set<String>()
            lines = ((offset == 0 ? [] : lines) + answer.entries.map(BusinessActivityLine.init))
                .filter { seen.insert($0.id).inserted }
            var named = Set<String>()
            people = lines.compactMap { named.insert($0.person.id).inserted ? $0.person : nil }
            show()
            return true
        } catch {
            guard lines.isEmpty else {
                if offset > 0, !Task.isCancelled { loadMoreError = "Couldn't load more." }
                return false
            }
            if case .forbidden? = error as? APIError {
                state = .error(message: "Only people who manage the team can see this.")
            } else {
                state = .error(message: "Couldn't load the activity log. Pull to retry.")
            }
            return false
        }
    }

    private func show() {
        guard !lines.isEmpty else {
            state = .empty(.init(
                icon: .history,
                headline: "Nothing yet",
                subcopy: "What your team changes shows up here.",
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            ))
            return
        }
        let listed = listed
        guard !listed.isEmpty || mayHaveMore else {
            state = .empty(nothingListed)
            return
        }
        var sections: [(day: String, rows: [RowModel])] = []
        for line in listed {
            let day = line.date.map(Self.dayWords) ?? "Earlier"
            if sections.last?.day == day {
                sections[sections.count - 1].rows.append(Self.row(line))
            } else {
                sections.append((day, [Self.row(line)]))
            }
        }
        state = .loaded(
            sections: sections.map { RowSection(id: $0.day, header: $0.day, rows: $0.rows) },
            hasMore: mayHaveMore
        )
    }

    private static func row(_ line: BusinessActivityLine) -> RowModel {
        let time = line.date.map { $0.formatted(date: .omitted, time: .shortened) }
        return RowModel(
            id: line.id,
            title: BusinessActivityWords.words(for: line.entry),
            subtitle: [line.person.name, time].compactMap { $0 }.joined(separator: " \u{00B7} "),
            template: .fileChevron,
            leading: .typeIcon(
                BusinessActivityWords.icon(for: line.entry.action),
                background: Theme.Color.businessBg,
                foreground: Theme.Color.business
            ),
            trailing: .none
        )
    }

    static func dayWords(_ date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return "Today" }
        if calendar.isDateInYesterday(date) { return "Yesterday" }
        let sameYear = calendar.isDate(date, equalTo: Date(), toGranularity: .year)
        return sameYear
            ? date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
            : date.formatted(.dateTime.month(.abbreviated).day().year())
    }
}

// MARK: - Who and when, beside the list (big screens)

extension BusinessActivityLogViewModel {
    /// The people to pick from: the picked one stays, though a refresh left only their older changes, not read yet.
    var pickablePeople: [BusinessActivityPerson] {
        guard let person, !people.contains(where: { $0.id == person.id }) else { return people }
        return people + [person]
    }

    /// Lists one person's changes, or everyone's (nil).
    func pick(_ person: BusinessActivityPerson?) {
        guard person?.id != self.person?.id else { return }
        self.person = person
        listAnew()
    }

    /// Lists the changes from this long ago.
    func pick(_ span: BusinessActivitySpan) {
        guard span != self.span else { return }
        self.span = span
        listAnew()
    }

    private func listAnew() {
        // While the first lines are still being read, the list on screen is the one reading them.
        guard !lines.isEmpty else { return }
        loadMoreError = nil
        picks += 1
        show()
    }

    /// The lines the list shows: all of them, or the picked person's from the picked time.
    private var listed: [BusinessActivityLine] {
        guard showsFilters else { return lines }
        let days = span.days()
        return lines.filter { line in
            guard person == nil || line.person.id == person?.id else { return false }
            guard let days else { return true }
            return line.date.map(days.contains) ?? false
        }
    }

    /// Older lines may still hold some for the list. The log is newest first: read back past the picked time, it has
    /// them all.
    var mayHaveMore: Bool {
        guard hasMore, showsFilters, let days = span.days(), let oldest = lines.last?.date else { return hasMore }
        return oldest >= days.lowerBound
    }

    private var nothingListed: ListOfRowsState.EmptyContent {
        let who = person.map { "\($0.name) changed nothing" } ?? "Nobody changed anything"
        return .init(
            icon: .history,
            headline: "No changes",
            subcopy: "\(who) \(span.words).",
            ctaTitle: "Show everything",
            onCTA: { [weak self] in
                Task { @MainActor in
                    self?.pick(nil)
                    self?.pick(.all)
                }
            },
            tint: Theme.Color.businessBg,
            accent: Theme.Color.business
        )
    }
}

/// A line of the log with what the list and its filters read from it, worked out once.
struct BusinessActivityLine: Identifiable {
    let entry: BusinessActivityEntryDTO
    let date: Date?
    let person: BusinessActivityPerson

    var id: String {
        entry.id
    }

    init(_ entry: BusinessActivityEntryDTO) {
        self.entry = entry
        let date = entry.createdAt.flatMap(Self.date)
        let name = entry.actorSeat?.displayName?.nilIfBlank ?? entry.actor?.name?.nilIfBlank
            ?? (entry.actor == nil ? "Pantopus or a former member" : "Someone on your team")
        self.date = date
        person = BusinessActivityPerson(id: entry.actor?.id ?? name, name: name, latest: date)
    }

    private static func date(_ raw: String) -> Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: raw) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: raw)
    }
}

/// Someone who changed something, with the time of their latest change read so far.
struct BusinessActivityPerson: Identifiable, Hashable {
    let id: String
    let name: String
    let latest: Date?
}

/// How far back the log is listed beside its filters.
enum BusinessActivitySpan: String, CaseIterable {
    case all, today, yesterday, week, month

    var label: String {
        switch self {
        case .all: "Any time"
        case .today: "Today"
        case .yesterday: "Yesterday"
        case .week: "Last 7 days"
        case .month: "Last 30 days"
        }
    }

    /// Ends "Nobody changed anything …".
    var words: String {
        switch self {
        case .all: "yet"
        case .today: "today"
        case .yesterday: "yesterday"
        case .week: "in the last 7 days"
        case .month: "in the last 30 days"
        }
    }

    /// Its days, today included except for yesterday; nil for any time.
    func days(now: Date = Date(), calendar: Calendar = .current) -> Range<Date>? {
        let today = calendar.startOfDay(for: now)
        func day(_ offset: Int) -> Date {
            calendar.date(byAdding: .day, value: offset, to: today) ?? today
        }
        return switch self {
        case .all: nil
        case .today: today..<day(1)
        case .yesterday: day(-1)..<today
        case .week: day(-6)..<day(1)
        case .month: day(-29)..<day(1)
        }
    }
}

/// Each logged action in plain words. One this app doesn't know yet reads as its own name, without the underscores.
enum BusinessActivityWords {
    private static let known: [String: String] = [
        "create_business": "Set up the business",
        "update_profile": "Updated the profile",
        "publish": "Published the page",
        "unpublish": "Took the page down",
        "create_location": "Added a location",
        "update_location": "Changed a location",
        "delete_location": "Removed a location",
        "set_hours": "Changed the weekly hours",
        "create_special_hours": "Added holiday hours",
        "update_special_hours": "Changed holiday hours",
        "delete_special_hours": "Removed holiday hours",
        "create_catalog_item": "Added a service",
        "update_catalog_item": "Changed a service",
        "delete_catalog_item": "Archived a service",
        "reorder_catalog": "Reordered the services",
        "catalog.booking_on": "Turned on online booking for a service",
        "catalog.booking_off": "Turned off online booking for a service",
        "catalog.import_published": "Published an imported catalog",
        "catalog.sold_out": "Marked an item sold out",
        "catalog.back_in_stock": "Put an item back in stock",
        "commerce.settings_update": "Changed the order settings",
        "orders.accept": "Accepted an order",
        "orders.completed": "Handed over an order",
        "orders.no_show": "Marked an order not picked up",
        "orders.decline": "Declined an order",
        "orders.cancel": "Cancelled an order",
        "pos.connect": "Connected a POS",
        "pos.update": "Changed a connected POS",
        "pos.disconnect": "Disconnected a POS",
        "create_page": "Added a page",
        "publish_page": "Published a page",
        "delete_page": "Deleted a page",
        "invite_member": "Invited someone to the team",
        "create_invite": "Invited someone to the team",
        "accept_invite": "Joined the team",
        "remove_member": "Removed someone from the team",
        "self_leave": "Left the team",
        "change_role": "Changed someone's role",
        "apply_role_preset": "Changed someone's role",
        "toggle_permission": "Changed someone's permissions",
        "transfer_ownership": "Transferred ownership",
        "finance.invoice_send": "Sent an invoice",
        "finance.invoice_void": "Cancelled an invoice",
        "finance.pay_link_create": "Made a payment link",
        "finance.refund": "Refunded a customer",
        "finance.counter_qr_tips": "Changed tips at the counter",
        "quotes.send": "Sent a quote",
        "quotes.revise": "Changed a quote",
        "quotes.withdraw": "Withdrew a quote",
        "quotes.bill": "Sent a quote's final bill",
        "quotes.book_visit": "Booked a quote's visit",
        "quotes.unschedule": "Took a quote's visit off the calendar",
        "customers.meta_update": "Updated a customer's note or tags",
        "review.responded": "Replied to a review",
        "pulse.reply": "Replied on Pulse",
        "moments.post": "Shared a Business Moment",
        "coupons.redeem": "Redeemed a coupon",
        "mail_campaign.create": "Started a mail campaign",
        "mail_campaign.update": "Changed a mail campaign",
        "mail_campaign.funded": "Paid for a mail campaign",
        "mail_campaign.fund_started": "Started paying for a mail campaign",
        "mail_campaign.pause": "Paused a mail campaign",
        "mail_campaign.resume": "Resumed a mail campaign",
        "mail_campaign.end": "Ended a mail campaign",
        "mail_campaign.send_note": "Sent a note to customers",
        "stripe_connect": "Set up payouts",
        "update_private": "Updated the legal details",
        "upload_verification_evidence": "Sent verification documents",
        "self_attest": "Confirmed the business's details",
        "claim_founding_offer": "Claimed the founding offer"
    ]

    static func words(for entry: BusinessActivityEntryDTO) -> String {
        let plain = entry.action.replacingOccurrences(of: "_", with: " ").replacingOccurrences(of: ".", with: " ")
        let words = known[entry.action] ?? plain.prefix(1).uppercased() + plain.dropFirst()
        return entry.detail.map { "\(words): \($0)" } ?? words
    }

    static func icon(for action: String) -> PantopusIcon {
        if action.hasPrefix("finance") || action.hasPrefix("quotes") || action == "stripe_connect" { return .receiptText }
        if action.hasPrefix("mail_campaign") || action.hasPrefix("coupons") { return .mail }
        if action.hasPrefix("orders") || action.hasPrefix("commerce") { return .shoppingBag }
        if action.contains("location") { return .mapPin }
        if action.contains("hours") { return .clock }
        if action.contains("catalog") { return .tag }
        let team = ["member", "invite", "role", "permission", "leave", "ownership"]
        if team.contains(where: action.contains) { return .users }
        return action.hasPrefix("review") ? .star : .pencil
    }
}

private extension String {
    var nilIfBlank: String? {
        trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : self
    }
}
