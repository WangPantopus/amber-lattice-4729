//
//  BusinessActivityLogViewModel.swift
//  Pantopus
//
//  `GET /api/businesses/:businessId/audit-log` in pages of fifty, projected into the shared ListOfRows shell.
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

    private let businessId: String
    private let api: APIClient
    private var entries: [BusinessActivityEntryDTO] = []
    private var hasMore = true
    private var isReading = false
    private static let page = 50

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    public func load() async {
        guard entries.isEmpty else { return }
        state = .loading
        await read(from: 0)
    }

    public func refresh() async {
        await read(from: 0)
    }

    public func loadMoreIfNeeded() async {
        guard hasMore, !entries.isEmpty else { return }
        await read(from: entries.count)
    }

    public func retryLoadMore() async {
        loadMoreError = nil
        await loadMoreIfNeeded()
    }

    private func read(from offset: Int) async {
        guard !isReading else { return }
        isReading = true
        defer { isReading = false }
        do {
            let answer: BusinessActivityResponse = try await api.request(
                BusinessTeamEndpoints.activity(businessId: businessId, limit: Self.page, offset: offset)
            )
            hasMore = answer.entries.count >= Self.page
            loadMoreError = nil
            // Something done meanwhile moves the pages: no line is listed twice.
            var seen = Set<String>()
            entries = ((offset == 0 ? [] : entries) + answer.entries).filter { seen.insert($0.id).inserted }
            show()
        } catch {
            guard entries.isEmpty else {
                if offset > 0, !Task.isCancelled { loadMoreError = "Couldn't load more." }
                return
            }
            if case .forbidden? = error as? APIError {
                state = .error(message: "Only people who manage the team can see this.")
            } else {
                state = .error(message: "Couldn't load the activity log. Pull to retry.")
            }
        }
    }

    private func show() {
        guard !entries.isEmpty else {
            state = .empty(.init(
                icon: .history,
                headline: "Nothing yet",
                subcopy: "What your team changes shows up here.",
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            ))
            return
        }
        var sections: [(day: String, rows: [RowModel])] = []
        for entry in entries {
            let date = entry.createdAt.flatMap(Self.date)
            let day = date.map(Self.dayWords) ?? "Earlier"
            if sections.last?.day == day {
                sections[sections.count - 1].rows.append(Self.row(entry, at: date))
            } else {
                sections.append((day, [Self.row(entry, at: date)]))
            }
        }
        state = .loaded(
            sections: sections.map { RowSection(id: $0.day, header: $0.day, rows: $0.rows) },
            hasMore: hasMore
        )
    }

    private static func row(_ entry: BusinessActivityEntryDTO, at date: Date?) -> RowModel {
        let who = entry.actorSeat?.displayName?.nilIfBlank ?? entry.actor?.name?.nilIfBlank
            ?? (entry.actor == nil ? "Pantopus or a former member" : "Someone on your team")
        let time = date.map { $0.formatted(date: .omitted, time: .shortened) }
        return RowModel(
            id: entry.id,
            title: BusinessActivityWords.words(for: entry),
            subtitle: [who, time].compactMap { $0 }.joined(separator: " \u{00B7} "),
            template: .fileChevron,
            leading: .typeIcon(
                BusinessActivityWords.icon(for: entry.action),
                background: Theme.Color.businessBg,
                foreground: Theme.Color.business
            ),
            trailing: .none
        )
    }

    private static func date(_ raw: String) -> Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: raw) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: raw)
    }

    private static func dayWords(_ date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return "Today" }
        if calendar.isDateInYesterday(date) { return "Yesterday" }
        let sameYear = calendar.isDate(date, equalTo: Date(), toGranularity: .year)
        return sameYear
            ? date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
            : date.formatted(.dateTime.month(.abbreviated).day().year())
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
