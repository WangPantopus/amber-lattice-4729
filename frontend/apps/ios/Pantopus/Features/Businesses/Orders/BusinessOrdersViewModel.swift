//
//  BusinessOrdersViewModel.swift
//  Pantopus
//
//  The storefront's order queue, run from the counter (Wave D; `orders.manage`). Everything still open is one list,
//  split here into New, In progress and Ready; finished orders load a page at a time. New orders arrive over the
//  business's socket room; after a dropped connection, and every half minute in any case, the list is read again. What
//  each order may be asked to do is the server's answer (`allowed_actions`), never worked out here.
//

import Foundation
import Observation

@Observable
@MainActor
final class BusinessOrdersViewModel {
    enum State: Equatable {
        case loading
        case loaded
        case failed(message: String)
    }

    /// A pickup paid at the counter just finished while the business can't take cards yet.
    struct Unlock: Equatable {
        let totalText: String
    }

    let businessId: String
    private(set) var state: State = .loading
    private(set) var open: [BusinessOrderDTO] = [] {
        didSet { ActiveNowStore.shared.keep(newOrders: orders(.placed).count, businessId: businessId) }
    }

    private(set) var finished: [BusinessOrderDTO] = []
    private(set) var finishedLoaded = false
    private(set) var finishedFailed = false
    /// The orders whose request for a refund waits, the first to end first; nil until they are asked for.
    var refundAsks: [BusinessOrderDTO]?
    var refundAsksFailed = false
    private var refundAsksCount = 0
    private(set) var settings: CommerceSettingsDTO? {
        didSet {
            // The side menu says "Open for orders" beside the very button that pauses them.
            guard oldValue != nil, settings != oldValue else { return }
            NotificationCenter.default.post(name: .businessOrderingChanged, object: businessId)
        }
    }

    /// The server takes orders for later: they have a tab of their own.
    private(set) var takesSchedule = false
    var tab: BusinessOrdersTab = .placed {
        didSet {
            if tab == .completed, !finishedLoaded { Task { await loadFinished() } }
            if tab == .refundAsks, oldValue != tab { Task { await loadRefundAsks() } }
        }
    }

    /// The order a notice opened the queue at.
    private(set) var focused: String?
    /// The orders something is being done to.
    private(set) var busy: Set<String> = []
    private(set) var isChangingSettings = false
    /// What this screen holds of orders the shop brings (`BusinessOrdersViewModel+Delivery`).
    let brought = BusinessDeliveryMemory()
    private(set) var unlock: Unlock?
    /// Minutes picked for an order not accepted yet.
    private var picked: [String: Int] = [:]
    var toast: ToastMessage?
    /// Counts new orders heard, for the tap in the hand.
    private(set) var arrivals = 0

    private var finishedCursor: String?
    /// Counts what the server said of single orders, and when each was last heard of: a list that was asked for before that is behind.
    @ObservationIgnored private var heardCount = 0
    @ObservationIgnored private(set) var heardAt: [String: Int] = [:]
    let api: APIClient
    /// Pages of open orders one read asks for, a hundred each.
    private static let mostPages = 10

    init(businessId: String, orderId: String? = nil, api: APIClient = .shared) {
        self.businessId = businessId
        focused = orderId
        self.api = api
    }

    // MARK: - The tabs

    var tabs: [BusinessOrdersTab] {
        BusinessOrdersTab.allCases.filter {
            switch $0 {
            case .scheduled: takesSchedule
            case .refundAsks: refundAsksCount > 0 || tab == .refundAsks
            case .onTheWay: tab == .onTheWay || !orders(.onTheWay).isEmpty
            default: true
            }
        }
    }

    /// A new order for later is under New, where it waits for an answer, and under Scheduled, with the day's others.
    func orders(_ tab: BusinessOrdersTab) -> [BusinessOrderDTO] {
        switch tab {
        case .placed: open.filter { $0.status == .placed }
        case .scheduled: open.filter { $0.isHeldForLater || ($0.status == .placed && $0.scheduledForAt != nil) }
            .sorted { ($0.scheduledForAt ?? "") < ($1.scheduledForAt ?? "") }
        case .inProgress: open.filter { ($0.status == .accepted || $0.status == .preparing) && !isApart($0) }
        case .ready: Self.carsFirst(open.filter { $0.status == .ready && !$0.hasLeft })
        case .onTheWay: Self.decisionsFirst(open.filter(\.hasLeft))
        case .completed: finished
        case .refundAsks: refundAsks ?? []
        }
    }

    /// Kept out of In progress until it is time to start it.
    private func isApart(_ order: BusinessOrderDTO) -> Bool {
        takesSchedule && order.isHeldForLater
    }

    func count(_ tab: BusinessOrdersTab) -> Int? {
        switch tab {
        case .completed: nil
        case .refundAsks: refundAsksCount
        default: orders(tab).count
        }
    }

    var hasMoreFinished: Bool {
        finishedCursor != nil
    }

    // MARK: - Reading

    /// Runs while the queue shows.
    func follow() async {
        await load()
        DeliveryPhotos.shared.sendWaiting()
        let waiting = orders(.placed).count
        await showFocused()
        showWantedAsks()
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await self.listen("business:order:new", isNew: true) }
            group.addTask { await self.listen("business:order:updated", isNew: false) }
            group.addTask { await self.listenForTheEnd() }
            group.addTask { await self.stayInRoom() }
            group.addTask { await self.keepReading() }
        }
        SocketClient.shared.emit("business:orders:leave", payload: ["businessId": businessId])
        brought.forgetAddresses()
        // The business's home under this screen says how many wait.
        if orders(.placed).count != waiting {
            NotificationCenter.default.post(name: .storefrontQueueMoved, object: businessId)
        }
    }

    func load() async {
        let asked = heardCount
        do {
            let answer: BusinessOrdersResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.businessOrders(businessId: businessId, status: "active"), api: api
            )
            // Every open order, however many: they come oldest first, so a new one is on the last page.
            var found = answer.orders
            var cursor = answer.nextCursor
            var pages = 1
            while let next = cursor, pages < Self.mostPages {
                let more: BusinessOrdersResponse = try await StorefrontAPI.send(
                    StorefrontEndpoints.businessOrders(businessId: businessId, status: "active", cursor: next), api: api
                )
                found += more.orders
                cursor = more.nextCursor
                pages += 1
            }
            guard !Task.isCancelled else { return }
            var seen = Set<String>()
            found = found.filter { seen.insert($0.id).inserted }
            found = withNewer(found, than: asked)
            // One that came while the socket was down is as new as one it told of.
            let known = Set(open.map(\.id))
            if state == .loaded, found.contains(where: { $0.status == .placed && !known.contains($0.id) }) { arrivals += 1 }
            open = found
            brought.read(found)
            takesSchedule = answer.counts?.scheduled != nil
            refundAsksCount = answer.counts?.refundAsks ?? 0
            if let settings = answer.settings { self.settings = settings }
            state = .loaded
            if tab == .refundAsks { await loadRefundAsks() }
        } catch let failure as StorefrontFailure {
            let isShut = Self.isShut(failure)
            guard !Task.isCancelled, isShut || state != .loaded else { return }
            if isShut { empty() }
            state = .failed(message: Self.words(for: failure, or: "Couldn't load your orders."))
        } catch {}
    }

    /// Nothing of a customer stays with somebody who no longer handles the orders.
    private func empty() {
        open = []
        finished = []
        finishedLoaded = false
        finishedCursor = nil
        refundAsks = nil
        refundAsksCount = 0
        brought.forgetAll()
        settings = nil
        unlock = nil
    }

    func refresh() async {
        await load()
        if finishedLoaded { await loadFinished() }
    }

    func loadFinished() async {
        do {
            let answer = try await finishedPage(nil)
            finished = answer.orders
            finishedCursor = answer.nextCursor
            finishedLoaded = true
            finishedFailed = false
        } catch {
            finishedFailed = finished.isEmpty
        }
    }

    func loadMoreFinished() async {
        guard let cursor = finishedCursor else { return }
        finishedCursor = nil
        guard let answer = try? await finishedPage(cursor) else {
            finishedCursor = cursor
            return
        }
        let known = Set(finished.map(\.id))
        finished += answer.orders.filter { !known.contains($0.id) }
        finishedCursor = answer.orders.isEmpty ? nil : answer.nextCursor
    }

    private func finishedPage(_ cursor: String?) async throws -> BusinessOrdersResponse {
        try await StorefrontAPI.send(
            StorefrontEndpoints.businessOrders(businessId: businessId, status: "completed", cursor: cursor, limit: 30), api: api
        )
    }

    /// A notice names one order: its tab opens, with that order first even when it finished long ago.
    private func showFocused() async {
        guard let focused else { return }
        if let found = open.first(where: { $0.id == focused }) {
            tab = isApart(found) ? .scheduled : Self.tab(of: found)
            return
        }
        guard let order = await read(focused) else { return }
        put(order)
        tab = isApart(order) ? .scheduled : Self.tab(of: order)
    }

    func focusShown() {
        focused = nil
    }

    /// Another order's notice while the queue is open: it goes to that order, read again when it isn't in the list yet.
    func focus(_ orderId: String) async {
        focused = orderId
        guard state == .loaded else { return }
        if !open.contains(where: { $0.id == orderId }) { await load() }
        await showFocused()
    }

    func read(_ orderId: String) async -> BusinessOrderDTO? {
        let answer: BusinessOrderResponse? = try? await StorefrontAPI.send(
            StorefrontEndpoints.businessOrder(businessId: businessId, orderId: orderId), api: api
        )
        return answer?.order
    }

    // MARK: - Live

    private func listen(_ event: String, isNew: Bool) async {
        let signals = SocketClient.shared.events(
            named: event, as: BusinessOrderSignal.self, keyDecodingStrategy: .useDefaultKeys
        )
        for await signal in signals {
            let known = open.contains { $0.id == signal.order.id }
            put(signal.order)
            if isNew, !known { arrivals += 1 }
            // The room's copy is made for everyone in it: this member's own (a refund, for one) is read on its own.
            if let own = await read(signal.order.id) { put(own) }
        }
    }

    /// In the room for as long as the queue shows: joined again after every reconnection, with a fresh list, since
    /// what came meanwhile went by unheard.
    private func stayInRoom() async {
        var joinedBefore = false
        for await connection in SocketClient.shared.connectionStates() where connection == .connected {
            let ack = await SocketClient.shared.emitWithAck(
                "business:orders:join", payload: ["businessId": businessId], as: BusinessOrdersRoomAck.self
            )
            if joinedBefore || ack?.ok != true { await load() }
            joinedBefore = true
        }
    }

    private func keepReading() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(30))
            guard !Task.isCancelled else { return }
            await load()
        }
    }

    /// One change of an order at a time; false while another is on its way.
    func begins(_ orderId: String) -> Bool {
        busy.insert(orderId).inserted
    }

    func ends(_ orderId: String) {
        busy.remove(orderId)
    }

    /// The order as it stands now, for a sheet that was opened about it.
    func shown(_ order: BusinessOrderDTO) -> BusinessOrderDTO {
        open.first { $0.id == order.id } ?? finished.first { $0.id == order.id }
            ?? refundAsks?.first { $0.id == order.id } ?? order
    }

    func put(_ order: BusinessOrderDTO) {
        heardCount += 1
        heardAt[order.id] = heardCount
        brought.moved(order)
        if let at = refundAsks?.firstIndex(where: { $0.id == order.id }) { refundAsks?[at] = order }
        open.removeAll { $0.id == order.id }
        let wasFinished = finished.firstIndex { $0.id == order.id }
        if order.status.isOpen {
            if let wasFinished { finished.remove(at: wasFinished) }
            // Oldest first, as the counter works through them.
            let at = open.firstIndex { ($0.placedAt ?? "") > (order.placedAt ?? "") } ?? open.endIndex
            open.insert(order, at: at)
        } else if let wasFinished {
            finished[wasFinished] = order
        } else {
            finished.insert(order, at: 0)
        }
    }
}

// MARK: - Doing

extension BusinessOrdersViewModel {
    func minutes(for order: BusinessOrderDTO) -> Int {
        picked[order.id] ?? order.prepMinutes ?? settings?.defaultPrepMinutes ?? 15
    }

    func pick(_ minutes: Int, for order: BusinessOrderDTO) {
        picked[order.id] = minutes
    }

    func accept(_ order: BusinessOrderDTO) async {
        let minutes = minutes(for: order)
        await act(on: order, done: "\(order.orderNumber) accepted. \(order.customer.firstName) was told.") {
            StorefrontEndpoints.accept(businessId: self.businessId, orderId: order.id, prepMinutes: minutes)
        }
    }

    func move(_ order: BusinessOrderDTO, to status: BusinessOrderStatusBody.Status) async {
        let done = switch status {
        case .preparing: "\(order.orderNumber) started."
        case .ready where order.delivery != nil: "\(order.orderNumber) is packed."
        case .ready: "\(order.orderNumber) is ready. \(order.customer.firstName) was told."
        case .completed: "\(order.orderNumber) picked up."
        case .noShow: "\(order.orderNumber) marked as not picked up."
        }
        await act(on: order, done: done) {
            StorefrontEndpoints.move(businessId: self.businessId, orderId: order.id, to: status)
        }
    }

    /// Says no to a new order, or calls off one already accepted. `soldOut` are the items to stop selling.
    func decline(_ order: BusinessOrderDTO, reason: BusinessOrderDeclineReason, note: String, soldOut: Set<String>) async -> Bool {
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let body = BusinessOrderDeclineBody(
            reason: reason,
            note: words.isEmpty ? nil : String(words.prefix(200)),
            soldOutItemIds: reason == .soldOut && !soldOut.isEmpty ? soldOut.sorted() : nil
        )
        return await act(on: order, done: "\(order.orderNumber) declined. \(order.customer.firstName) was told.") {
            StorefrontEndpoints.decline(businessId: self.businessId, orderId: order.id, body: body)
        }
    }

    @discardableResult
    func act(on order: BusinessOrderDTO, done: String, _ endpoint: @escaping () -> Endpoint) async -> Bool {
        guard !busy.contains(order.id) else { return false }
        busy.insert(order.id)
        defer { busy.remove(order.id) }
        do {
            let answer: BusinessOrderResponse = try await StorefrontAPI.send(endpoint(), api: api)
            put(answer.order)
            toast = ToastMessage(text: done, kind: .success)
            offerCards(after: answer)
            return true
        } catch let failure as StorefrontFailure {
            if failure.code == .alreadyClosed {
                // Someone else on the team, the customer or the clock got there first: what it is now says it.
                toast = ToastMessage(text: "\(order.orderNumber) had already moved on.", kind: .neutral)
            } else {
                toast = ToastMessage(text: Self.words(for: failure, or: "That didn't go through. Try again."), kind: .error)
            }
            if let now = await read(order.id) { put(now) } else { await load() }
            return false
        } catch {
            return false
        }
    }
}

// MARK: - A refund asked for

extension BusinessOrdersViewModel {
    /// "We can't refund this". The sentence of a refusal to show in the sheet, or nil once the order says how it stands.
    func declineRefund(_ order: BusinessOrderDTO, note: String) async -> String? {
        guard !busy.contains(order.id) else { return nil }
        busy.insert(order.id)
        defer { busy.remove(order.id) }
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let answer: BusinessOrderResponse = try await StorefrontAPI.send(
                OrderHelpEndpoints.decline(businessId: businessId, orderId: order.id, note: words.isEmpty ? nil : words), api: api
            )
            put(answer.order)
            toast = ToastMessage(text: "\(order.customer.firstName) was told that you can\u{2019}t.", kind: .success)
            return nil
        } catch {
            let failure = error as? StorefrontFailure
            // Someone on the team was faster, it ended, or only the answer was lost: what it is now says it.
            let now = await read(order.id)
            if let now { put(now) }
            if let now, now.refundAsk?.decline == nil {
                // Only a no that the order has is told as one: a colleague may have given the money back meanwhile.
                let isNo = now.refundAsk?.state == "said_no"
                let words = isNo ? "\(order.customer.firstName) was told that you can\u{2019}t." : "This is how it stands now."
                toast = ToastMessage(text: failure?.refusal?.message ?? words, kind: .neutral)
                return nil
            }
            if let refusal = failure?.refusal { return refusal.message ?? OrderHelpWords.didNotSend }
            return now == nil ? OrderHelpWords.unsure : OrderHelpWords.didNotSend
        }
    }
}

// MARK: - The shop

extension BusinessOrdersViewModel {
    func pause(_ pause: CommerceSettingsPatch.Pause) async {
        let said = switch pause {
        case .resume: "You're taking orders again."
        case .minutes, .restOfDay: "New orders are paused."
        }
        _ = await change(.pausing(pause), done: said)
    }

    /// More of the page can be ordered: the settings, counted again.
    func nowOrderable(_ answer: ItemsMadeOrderableResponse) {
        settings = answer.settings
        toast = ToastMessage(text: "People can order \(answer.updated == 1 ? "1 item" : "\(answer.updated) items") now.", kind: .success)
    }

    func startTakingOrders() async {
        var patch = CommerceSettingsPatch()
        patch.orderingEnabled = true
        _ = await change(patch, done: "You're taking orders.")
    }

    /// The sentence of a refusal, or nil when it was saved.
    func change(_ patch: CommerceSettingsPatch, done: String) async -> String? {
        guard !isChangingSettings else { return nil }
        isChangingSettings = true
        defer { isChangingSettings = false }
        do {
            let answer: CommerceSettingsResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.updateSettings(businessId: businessId, patch: patch), api: api
            )
            settings = answer.settings
            toast = ToastMessage(text: done, kind: .success)
            return nil
        } catch let failure as StorefrontFailure {
            let text = Self.words(for: failure, or: "Couldn't save that. Try again.")
            toast = ToastMessage(text: text, kind: .error)
            return text
        } catch {
            return "Couldn't save that. Try again."
        }
    }

    /// A pickup was just paid at the counter, and the business can't take cards yet.
    func offerCards(after answer: BusinessOrderResponse) {
        if answer.showsStripeUnlock { unlock = Unlock(totalText: answer.order.totalText) }
    }

    func closeUnlock() {
        unlock = nil
    }
}
