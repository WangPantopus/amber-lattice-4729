//
//  ActiveNowStore.swift
//  Pantopus
//
//  What is going on now for the person (Navigation & UX Simplification, founder 2026-12-20, spec 2.1 and 2.2): pickup
//  orders on their way, bills to pay, quotes waiting, a booking today or tomorrow, requests with quotes, and for each
//  business they run, its new orders. Today's Needs you lists them (only what is there), the side menu's "Active now"
//  sums them (`activeTotal`, hidden at 0), and its "Open <Business>" chip carries the new orders. Every read is one the
//  app already makes elsewhere; each is optional: a failure or an older server leaves its part out (0, so hidden).
//

import Foundation
import Observation

@Observable
@MainActor
final class ActiveNowStore {
    static let shared = ActiveNowStore()

    /// A business the person runs and its orders waiting to be accepted.
    struct BusinessOrders: Equatable, Identifiable {
        let id: String
        let name: String
        let newOrders: Int
    }

    /// Pickup orders not yet picked up (Wave D), readiest first.
    private(set) var pickups: [StorefrontOrderDTO] = []
    /// What the person was asked to pay (invoices and people's requests).
    private(set) var owed: [BusinessInvoiceDTO] = []
    /// Quotes waiting for the person's answer (`/api/me/transactions?filter=action_needed&kind=quote`).
    private(set) var quotes: [CustomerTransactionDTO] = []
    /// Bookings starting today or tomorrow, soonest first.
    private(set) var bookingsSoon: [BookingDTO] = []
    /// "What do you need?" requests with quotes to compare.
    private(set) var requestsWithQuotes = 0
    /// The person's businesses with new orders, most first.
    private(set) var businesses: [BusinessOrders] = []
    /// Punch-card rewards ready to use (the side menu's "Orders, bookings & rewards" badge).
    private(set) var rewardsReady = 0

    private var account: String?
    private var generation = 0
    private var refreshing: Task<Void, Never>?
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// Bookings that start today (spec 2.2's `upcomingBookingsTodayCount`).
    var bookingsToday: Int {
        let calendar = Calendar.autoupdatingCurrent
        return bookingsSoon.filter { start($0).map(calendar.isDateInToday) ?? false }.count
    }

    /// Ready to pick up now.
    var readyPickups: [StorefrontOrderDTO] {
        pickups.filter { $0.status == .ready }
    }

    /// Spec 2.2: unpaid bills + pickup orders on their way + bookings today + requests with quotes (and quotes waiting,
    /// which the Active tab lists beside them).
    var activeTotal: Int {
        owed.count + pickups.count + bookingsToday + requestsWithQuotes + quotes.count
    }

    /// New orders at all of the person's businesses.
    var newBusinessOrders: Int {
        businesses.reduce(0) { $0 + $1.newOrders }
    }

    func newOrders(businessId: String) -> Int {
        businesses.first { $0.id == businessId }?.newOrders ?? 0
    }

    /// The account changed: the next one starts from nothing.
    func signedIn(account: String?) {
        guard account != self.account else { return }
        self.account = account
        cameBack()
        generation += 1
        refreshing?.cancel()
        pickups = []
        owed = []
        quotes = []
        bookingsSoon = []
        requestsWithQuotes = 0
        businesses = []
        rewardsReady = 0
    }

    /// The app is in front (opened, or back again): the cards on the Lock Screen are followed, and those that are over go.
    func cameBack() {
        guard account != nil else { return }
        GigLiveActivityController.shared.resume()
        OrderLiveActivityController.shared.resume()
    }

    /// Reads everything again; a newer read replaces one still in flight.
    func refresh() {
        guard account != nil else { return }
        refreshing?.cancel()
        let read = generation
        refreshing = Task { [weak self] in await self?.read(read) }
    }

    /// The same, awaited (Today's pull to refresh).
    func reload() async {
        guard account != nil else { return }
        refreshing?.cancel()
        await read(generation)
    }

    private func read(_ read: Int) async {
        let client = api
        async let pickupsRead = Self.pickups(api: client)
        async let owedRead = Self.owed(api: client)
        async let quotesRead = Self.quotes(api: client)
        async let bookingsRead = Self.bookingsSoon()
        async let requestsRead = DispatchRequestRows.load(filter: "action_needed", api: client)
        async let businessesRead = Self.businesses(api: client)
        async let rewardsRead: MyLoyaltyCardsResponse? = try? await StorefrontAPI.send(LoyaltyEndpoints.mine(), api: client)
        let (pickups, owed, quotes, bookings) = await (pickupsRead, owedRead, quotesRead, bookingsRead)
        let (requests, businesses, rewards) = await (requestsRead, businessesRead, rewardsRead)
        guard !Task.isCancelled, read == generation else { return }
        if let pickups {
            self.pickups = pickups
            // One placed on the web, or for later, gets its card on the Lock Screen here.
            pickups.forEach(OrderLiveActivityController.shared.follow)
        }
        if let owed { self.owed = owed }
        if let quotes { self.quotes = quotes }
        if let bookings { bookingsSoon = bookings }
        requestsWithQuotes = requests.count
        if let businesses { self.businesses = businesses }
        if let rewards { rewardsReady = rewards.cards.reduce(0) { $0 + max($1.progress.rewards, 0) } }
    }

    /// "1 pickup order ready · 1 bill to pay · 1 quote waiting": the side menu's "Active now" line, every part of it, as
    /// web and Android say it (ux-verify's walk, 2026-12-20).
    var activeSummary: String {
        var parts: [String] = []
        let ready = readyPickups.count
        if ready > 0 {
            parts.append(ready == 1 ? "1 pickup order ready" : "\(ready) pickup orders ready")
        } else if !pickups.isEmpty {
            parts.append(pickups.count == 1 ? "1 order on its way" : "\(pickups.count) orders on their way")
        }
        if !owed.isEmpty { parts.append(owed.count == 1 ? "1 bill to pay" : "\(owed.count) bills to pay") }
        if bookingsToday > 0 { parts.append(bookingsToday == 1 ? "1 booking today" : "\(bookingsToday) bookings today") }
        let quoted = quotes.count + requestsWithQuotes
        if quoted > 0 { parts.append(quoted == 1 ? "1 quote waiting" : "\(quoted) quotes waiting") }
        return parts.joined(separator: " \u{00B7} ")
    }

    private func start(_ booking: BookingDTO) -> Date? {
        booking.startAt.flatMap(SchedulingTime.parseUTC)
    }

    // MARK: Reads

    private static func pickups(api: APIClient) async -> [StorefrontOrderDTO]? {
        let answer: MyStorefrontOrdersResponse? = try? await StorefrontAPI.send(StorefrontEndpoints.myOrders(status: "active"), api: api)
        return answer.map { response in
            response.orders.filter(\.status.isOpen).sorted { ($0.status == .ready ? 0 : 1) < ($1.status == .ready ? 0 : 1) }
        }
    }

    private static func owed(api: APIClient) async -> [BusinessInvoiceDTO]? {
        let answer: BusinessInvoiceListResponse? = try? await api.request(
            BusinessInvoicesEndpoints.receivedInvoices(page: 1, pageSize: 50, state: "owed")
        )
        // A person's own "Pay" was paid at once: never something to pay (as the "To pay" list reads it).
        return answer?.invoices.filter { $0.kind != "payment" && $0.wayIn != "person_pay" }
    }

    private static func quotes(api: APIClient) async -> [CustomerTransactionDTO]? {
        let answer: CustomerTransactionsResponse? = try? await api.request(
            CustomerTransactionsEndpoints.list(filter: "action_needed", kinds: ["quote"], cursor: nil)
        )
        return answer?.items
    }

    /// While online booking is in this build: the person's bookings that start between now and the end of tomorrow.
    private static func bookingsSoon() async -> [BookingDTO]? {
        guard LaunchFeatures.publicScheduling else { return [] }
        let answer: BookingsResponse? = try? await SchedulingClient.shared.request(SchedulingEndpoints.getMyBookings())
        guard let answer else { return nil }
        let now = Date()
        let calendar = Calendar.autoupdatingCurrent
        guard let dayAfter = calendar.date(byAdding: .day, value: 2, to: calendar.startOfDay(for: now)) else { return [] }
        let live: Set<String> = ["confirmed", "scheduled", "accepted", "pending", "requested"]
        return answer.bookings
            .filter { live.contains($0.status) }
            .compactMap { booking -> (BookingDTO, Date)? in
                guard let start = booking.startAt.flatMap(SchedulingTime.parseUTC), start >= now, start < dayAfter else { return nil }
                return (booking, start)
            }
            .sorted { $0.1 < $1.1 }
            .map(\.0)
    }

    /// Each business the person has a seat in (at most five), and its orders waiting to be accepted; one the person
    /// can't run orders for is refused by the server and left out.
    private static func businesses(api: APIClient) async -> [BusinessOrders]? {
        guard let mine: MyBusinessesResponse = try? await api.request(BusinessesEndpoints.myBusinesses()) else { return nil }
        let cards = mine.businesses.map(BusinessCardModel.init(membership:)).prefix(5)
        var found: [BusinessOrders] = []
        for card in cards {
            let answer: BusinessOrdersResponse? = try? await StorefrontAPI.send(
                StorefrontEndpoints.businessOrders(businessId: card.id, status: "active", limit: 1), api: api
            )
            if let placed = answer?.counts?.placed, placed > 0 {
                found.append(BusinessOrders(id: card.id, name: card.name, newOrders: placed))
            }
        }
        return found.sorted { $0.newOrders > $1.newOrders }
    }
}
