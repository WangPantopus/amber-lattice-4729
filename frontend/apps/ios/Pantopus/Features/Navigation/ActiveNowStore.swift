//
//  ActiveNowStore.swift
//  Pantopus
//
//  What is going on now for the person (Navigation & UX Simplification, founder 2026-12-20, spec 2.1 and 2.2): pickup
//  orders, bills to pay, quotes and requests waiting, a booking today or tomorrow or one with a new time to answer, and
//  for each business they run, its new orders. Today's Needs you lists them (only what is there), the side menu's "Active now"
//  sums them (`activeTotal`, hidden at 0), and its "Open <Business>" chip carries the new orders. Every read is one the
//  app already makes elsewhere; each is optional and shows as soon as it answers. A failure keeps what its part last
//  said; a refusal (a role, a switch that is off, an older server) leaves the part out.
//

import Foundation
import Observation
import SwiftUI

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
    /// Quotes waiting for the person's answer (`/api/me/transactions?filter=action_needed&kind=quote`), but a request's
    /// own: those are counted with their request.
    private(set) var quotes: [CustomerTransactionDTO] = []
    /// Confirmed bookings starting today or tomorrow, soonest first.
    private(set) var bookingsSoon: [BookingDTO] = []
    /// "What do you need?" requests with quotes to compare.
    private(set) var requestsWithQuotes = 0
    /// Requests that wait for the person for another reason (`DispatchDTO.waits`).
    private(set) var requestsToAnswer = 0
    /// Bookings the business asks to move: the person says yes or no to the new time.
    private(set) var newTimes: Set<String> = []
    /// Every part has answered at least once: nothing here is then really nothing going on.
    private(set) var isKnown = false
    /// New orders by business: what every read and notice of a queue last said (`keep`).
    private var newOrdersByBusiness: [String: Int] = [:]
    private var businessNames: [String: String] = [:]
    /// Booking requests and quotes asked, by business, as its Home and its Orders tab last read them.
    private var askedByBusiness: [String: Asked] = [:]
    /// Punch-card rewards ready to use (the side menu's "Orders, bookings & rewards" badge).
    private(set) var rewardsReady = 0

    private var account: String?
    /// The account's: a read begun for another one says nothing.
    private var generation = 0
    /// Which read of everything is the latest: an older one that answers late says nothing.
    private var readNumber = 0
    /// Asked to read before the account was known.
    @ObservationIgnored private var askedEarly = false
    @ObservationIgnored private var ordersReadAt: [String: Date] = [:]
    /// Every quote waiting, and the ones that belong to a listed request.
    @ObservationIgnored private var waitingQuotes: [CustomerTransactionDTO] = []
    @ObservationIgnored private var requestQuotes: Set<String> = []
    private var refreshing: Task<Void, Never>?
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// Bookings that start today (spec 2.2's `upcomingBookingsTodayCount`); one with a new time to answer is counted there.
    var bookingsToday: Int {
        let calendar = Calendar.autoupdatingCurrent
        return bookingsSoon.count { !newTimes.contains($0.id) && Self.start($0).map(calendar.isDateInToday) ?? false }
    }

    /// Ready to pick up now. One the shop brings is packed then, or on its way: nobody has to come for it.
    var readyPickups: [StorefrontOrderDTO] {
        pickups.filter { $0.status == .ready && $0.delivery == nil }
    }

    /// Spec 2.2: every part of the line below, added up.
    var activeTotal: Int {
        activeParts.reduce(0) { $0 + $1.number }
    }

    /// "1 pickup order ready · 1 order in progress · 1 bill to pay · 1 quote waiting": the side menu's "Active now" line,
    /// the same parts in the same words and order as on web and Android, each thing in one of them.
    var activeSummary: String {
        activeParts.filter { $0.number > 0 }
            .map { "\($0.number) \($0.number == 1 ? $0.one : $0.more)" }
            .joined(separator: " \u{00B7} ")
    }

    private struct ActivePart {
        let number: Int
        let one: String
        let more: String
    }

    private var activeParts: [ActivePart] {
        let ready = readyPickups.count
        return [
            ActivePart(number: ready, one: "pickup order ready", more: "pickup orders ready"),
            ActivePart(number: pickups.count - ready, one: "order in progress", more: "orders in progress"),
            ActivePart(number: owed.count, one: "bill to pay", more: "bills to pay"),
            ActivePart(number: bookingsToday, one: "booking today", more: "bookings today"),
            ActivePart(number: newTimes.count, one: "new booking time to answer", more: "new booking times to answer"),
            ActivePart(number: quotes.count + requestsWithQuotes, one: "quote waiting", more: "quotes waiting"),
            ActivePart(number: requestsToAnswer, one: "request to answer", more: "requests to answer")
        ]
    }

    /// The account changed: the next one starts from nothing.
    func signedIn(account: String?) {
        guard account != self.account else { return }
        self.account = account
        cameBack()
        generation += 1
        readNumber += 1
        refreshing?.cancel()
        pickups = []
        owed = []
        quotes = []
        waitingQuotes = []
        requestQuotes = []
        bookingsSoon = []
        requestsWithQuotes = 0
        requestsToAnswer = 0
        newTimes = []
        newOrdersByBusiness = [:]
        businessNames = [:]
        askedByBusiness = [:]
        ordersReadAt = [:]
        rewardsReady = 0
        isKnown = false
        if account != nil, askedEarly {
            askedEarly = false
            refresh()
        }
    }

    /// The app is in front (opened, or back again): the cards on the Lock Screen are followed, and those that are over go.
    func cameBack() {
        guard account != nil else { return }
        GigLiveActivityController.shared.resume()
        OrderLiveActivityController.shared.resume()
    }

    /// Reads everything again; a newer read replaces one still in flight.
    func refresh() {
        guard account != nil else {
            askedEarly = true
            return
        }
        refreshing?.cancel()
        refreshing = Task { [weak self] in await self?.readAll() }
    }

    /// The same, awaited (Today's pull to refresh).
    func reload() async {
        guard account != nil else {
            askedEarly = true
            return
        }
        refreshing?.cancel()
        await readAll()
    }
}

// MARK: - New orders at the person's businesses

extension ActiveNowStore {
    /// New orders at all of the person's businesses.
    var newBusinessOrders: Int {
        businesses.reduce(0) { $0 + $1.newOrders }
    }

    func newOrders(businessId: String) -> Int {
        knownNewOrders(businessId: businessId) ?? 0
    }

    /// The same, nil while nothing has said.
    func knownNewOrders(businessId: String) -> Int? {
        newOrdersByBusiness[businessId]
    }

    /// The person's businesses with new orders, most first.
    var businesses: [BusinessOrders] {
        newOrdersByBusiness.compactMap { id, count in
            guard count > 0, let name = businessNames[id] else { return nil }
            return BusinessOrders(id: id, name: name, newOrders: count)
        }
        .sorted { ($1.newOrders, $0.name) < ($0.newOrders, $1.name) }
    }

    /// A business's new orders, as its queue or its dashboard just read them: the Orders tab's badge, Home's banner,
    /// Today's row and the menu all say this one number.
    func keep(newOrders: Int, businessId: String, name: String? = nil) {
        if let name { businessNames[businessId] = name }
        ordersReadAt[businessId] = Date()
        if newOrdersByBusiness[businessId] != newOrders { newOrdersByBusiness[businessId] = newOrders }
    }

    /// While Business Mode is on the screen, for someone who runs its orders: read now, then every half minute, as the
    /// queue itself reads (one read apart from the queue's own).
    func followOrders(businessId: String, name: String) async {
        businessNames[businessId] = name
        while !Task.isCancelled {
            if Date().timeIntervalSince(ordersReadAt[businessId] ?? .distantPast) > 25 { await readOrders(businessId: businessId) }
            try? await Task.sleep(for: .seconds(30))
        }
    }

    /// What waits at a business besides its new orders.
    struct Asked: Equatable {
        var bookings = 0
        var quotes = 0
    }

    func asked(businessId: String) -> Asked {
        askedByBusiness[businessId] ?? Asked()
    }

    /// Booking requests and quotes asked, side by side, each only for someone who may answer it. Bookings that couldn't
    /// be read keep what they last said.
    func readAsked(businessId: String, bookings: Bool, quotes: Bool) async {
        let read = generation
        async let requests: [BookingDTO]? = await bookings
            ? (try? BookingActions(owner: .business(id: businessId)).list(status: .pending, search: nil)) : []
        async let invites = quotes ? DispatchInviteRows.load(businessId: businessId, filter: "sent", api: .shared).invites : []
        let (pending, sent) = await (requests, invites)
        guard read == generation, !Task.isCancelled else { return }
        var now = asked(businessId: businessId)
        if let pending { now.bookings = pending.count }
        now.quotes = sent.count { $0.status == "sent" && $0.dispatchId != nil }
        if askedByBusiness[businessId] != now { askedByBusiness[businessId] = now }
    }

    /// The booking requests a business's own list has, once it was read or one was answered there.
    func keep(bookingRequests: Int, businessId: String) {
        guard account != nil, asked(businessId: businessId).bookings != bookingRequests else { return }
        askedByBusiness[businessId, default: Asked()].bookings = bookingRequests
    }

    /// A notice about a business's orders (a new one, one called off): the counts already shown are read again.
    func ordersMoved() {
        guard account != nil else { return }
        for id in newOrdersByBusiness.keys {
            Task { [weak self] in await self?.readOrders(businessId: id) }
        }
    }

    /// A notice's type is one of a business's orders (`backend/services/businessCommerce`).
    nonisolated static func isOrderNotice(_ type: String?) -> Bool {
        type?.hasPrefix("business_order_") == true
    }

    private func readOrders(businessId: String) async {
        let read = generation, asked = Date()
        guard case let .count(count) = await Self.waiting(at: businessId, api: api),
              read == generation, !Task.isCancelled else { return }
        // The queue may have said something newer meanwhile (an order just accepted).
        guard ordersReadAt[businessId] ?? .distantPast < asked else { return }
        keep(newOrders: count, businessId: businessId)
    }

    /// A business's orders waiting to be accepted: how many, not the person's to see, or not answered.
    private enum Waiting {
        case count(Int)
        case notTheirs
        case unread
    }

    private static func waiting(at businessId: String, api: APIClient) async -> Waiting {
        do {
            let answer: BusinessOrdersResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.businessOrders(businessId: businessId, status: "active", limit: 1), api: api
            )
            return answer.counts.map { .count($0.placed) } ?? .notTheirs
        } catch {
            return isRefusal(error) ? .notTheirs : .unread
        }
    }
}

// MARK: - Reading

extension ActiveNowStore {
    /// The server said this isn't there for the person: a role, a switch that is off, a server without it.
    nonisolated static func isRefusal(_ error: any Error) -> Bool {
        let status: Int? = switch error {
        case let failure as StorefrontFailure: failure.refusal?.status
        case APIError.notFound, SchedulingError.notFound: 404
        case APIError.forbidden, SchedulingError.forbidden: 403
        case let APIError.clientError(status, _): status
        default: nil
        }
        guard let status else { return false }
        return (400..<500).contains(status) && ![401, 408, 429].contains(status)
    }

    /// Each part shows as soon as it is read.
    private func readAll() async {
        readNumber += 1
        let read = readNumber
        async let pickupsRead = readPickups(read)
        async let owedRead = readOwed(read)
        async let answersRead = readAnswers(read)
        async let bookingsRead = readBookings(read)
        async let businessesRead = readBusinesses(read)
        async let rewardsRead: Void = readRewards(read)
        let answers = await [pickupsRead, owedRead, answersRead, bookingsRead, businessesRead]
        if isCurrent(read), !answers.contains(false) { isKnown = true }
        await rewardsRead
    }

    private func isCurrent(_ read: Int) -> Bool {
        read == readNumber && !Task.isCancelled
    }

    /// The answer, `nothing` when the server refused, and nil when it couldn't be read.
    private static func answer<Value>(refused nothing: Value, _ read: () async throws -> Value) async -> Value? {
        do {
            return try await read()
        } catch {
            return isRefusal(error) ? nothing : nil
        }
    }

    // Each part: keeps what it read, and says whether the server answered.

    private func readPickups(_ read: Int) async -> Bool {
        let api = api
        let open: [StorefrontOrderDTO]? = await Self.answer(refused: []) {
            let answer: MyStorefrontOrdersResponse = try await StorefrontAPI.send(StorefrontEndpoints.myOrders(status: "active"), api: api)
            return answer.orders.filter(\.status.isOpen)
        }
        guard let open, isCurrent(read) else { return false }
        pickups = open.sorted { ($0.status == .ready ? 0 : 1) < ($1.status == .ready ? 0 : 1) }
        // One placed on the web, or for later, gets its card on the Lock Screen here.
        pickups.forEach(OrderLiveActivityController.shared.follow)
        return true
    }

    private func readOwed(_ read: Int) async -> Bool {
        let api = api
        let asked: [BusinessInvoiceDTO]? = await Self.answer(refused: []) {
            let answer: BusinessInvoiceListResponse = try await api.request(
                BusinessInvoicesEndpoints.receivedInvoices(page: 1, pageSize: 50, state: "owed")
            )
            return answer.invoices
        }
        guard let asked, isCurrent(read) else { return false }
        // A person's own "Pay" was paid at once: never something to pay (as the "To pay" list reads it).
        owed = asked.filter { $0.kind != "payment" && $0.wayIn != "person_pay" }
        return true
    }

    /// Quotes and new booking times to answer (bookings while they are in this build), and the requests that wait: a
    /// request's own quotes are not counted a second time.
    private func readAnswers(_ read: Int) async -> Bool {
        let api = api
        let kinds = LaunchFeatures.publicScheduling ? ["quote", "booking"] : ["quote"]
        async let requestsRead = DispatchRequestRows.load(filter: "action_needed", api: api)
        let waiting: [CustomerTransactionDTO]? = await Self.answer(refused: []) {
            let answer: CustomerTransactionsResponse = try await api.request(
                CustomerTransactionsEndpoints.list(filter: "action_needed", kinds: kinds, cursor: nil)
            )
            return answer.items
        }
        let requests = await requestsRead
        guard isCurrent(read) else { return false }
        if let requests {
            requestsWithQuotes = requests.count { $0.waits == .quotes }
            requestsToAnswer = requests.count { $0.waits == .answer }
            // All of them: the one just approved waits on its request too, for its deposit.
            requestQuotes = Set(requests.flatMap(\.quotes).compactMap(\.quoteId))
        }
        if let waiting {
            waitingQuotes = waiting.filter { $0.kind == "quote" }
            newTimes = Set(waiting.filter { $0.action?.key == "answer_new_time" }.map(\.itemId))
        }
        quotes = waitingQuotes.filter { !requestQuotes.contains($0.itemId) }
        return requests != nil && waiting != nil
    }

    /// While online booking is in this build: the person's confirmed bookings that start between now and the end of
    /// tomorrow.
    private func readBookings(_ read: Int) async -> Bool {
        guard LaunchFeatures.publicScheduling else { return true }
        let mine: [BookingDTO]? = await Self.answer(refused: []) {
            let answer: BookingsResponse = try await SchedulingClient.shared.request(SchedulingEndpoints.getMyBookings())
            return answer.bookings
        }
        guard let mine, isCurrent(read) else { return false }
        bookingsSoon = Self.soon(mine)
        return true
    }

    private static func soon(_ bookings: [BookingDTO]) -> [BookingDTO] {
        let now = Date()
        let calendar = Calendar.autoupdatingCurrent
        guard let dayAfter = calendar.date(byAdding: .day, value: 2, to: calendar.startOfDay(for: now)) else { return [] }
        // One still waiting for the business's yes is not an appointment yet.
        let agreed: Set<String> = ["confirmed", "scheduled", "accepted"]
        return bookings
            .compactMap { booking -> (booking: BookingDTO, start: Date)? in
                guard agreed.contains(booking.status), let start = start(booking), start >= now, start < dayAfter else { return nil }
                return (booking, start)
            }
            .sorted { $0.start < $1.start }
            .map(\.booking)
    }

    private static func start(_ booking: BookingDTO) -> Date? {
        booking.startAt.flatMap(SchedulingTime.parseUTC)
    }

    /// The businesses the person has a seat in (ten at most), and each one's orders waiting to be accepted, side by side.
    private func readBusinesses(_ read: Int) async -> Bool {
        let api = api, asked = Date()
        let mine: [BusinessCardModel]? = await Self.answer(refused: []) {
            let answer: MyBusinessesResponse = try await api.request(BusinessesEndpoints.myBusinesses())
            return answer.businesses.map(BusinessCardModel.init(membership:))
        }
        guard let mine, isCurrent(read) else { return false }
        for card in mine {
            businessNames[card.id] = card.name
        }
        let theirs = Set(mine.map(\.id))
        for id in newOrdersByBusiness.keys where !theirs.contains(id) {
            newOrdersByBusiness[id] = nil
        }
        var allRead = true
        await withTaskGroup(of: (String, Waiting).self) { group in
            for id in mine.prefix(10).map(\.id) {
                group.addTask { await (id, Self.waiting(at: id, api: api)) }
            }
            for await (id, waiting) in group where isCurrent(read) {
                switch waiting {
                // The queue or a notice may have said something newer meanwhile.
                case let .count(count) where ordersReadAt[id] ?? .distantPast < asked: keep(newOrders: count, businessId: id)
                case .count: break
                case .notTheirs: newOrdersByBusiness[id] = nil
                case .unread: allRead = false
                }
            }
        }
        return allRead && isCurrent(read)
    }

    private func readRewards(_ read: Int) async {
        guard let answer: MyLoyaltyCardsResponse = try? await StorefrontAPI.send(LoyaltyEndpoints.mine(), api: api),
              isCurrent(read) else { return }
        rewardsReady = answer.cards.reduce(0) { $0 + max($1.progress.rewards, 0) }
    }
}

/// What is going on now, for the account signed in: read again when an order or a bill changes somewhere in the app.
struct FollowsActiveNow: ViewModifier {
    let account: String?

    func body(content: Content) -> some View {
        content
            .task(id: account) { ActiveNowStore.shared.signedIn(account: account) }
            .onReceive(NotificationCenter.default.publisher(for: .storefrontOrdersChanged)) { _ in ActiveNowStore.shared.refresh() }
            .onMoneyChanged { ActiveNowStore.shared.refresh() }
    }
}
