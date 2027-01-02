//
//  OrderTrackerModel.swift
//  Pantopus
//
//  One storefront order as its buyer follows it (Wave D): read when it opens, again when the server says it moved
//  (`order:status` on the person's socket), and every few seconds while it is open in case that word was missed.
//

import Foundation
import Observation

@Observable
@MainActor
final class OrderTrackerModel {
    enum State: Equatable {
        case loading
        case loaded(StorefrontOrderDTO)
        case gone
        case failed(message: String)
    }

    let orderId: String
    private(set) var state: State
    private(set) var isCancelling = false
    private(set) var isOpeningChat = false
    private(set) var isRenewingCode = false
    /// "Yes, it arrived" is on its way.
    private(set) var isSayingArrived = false
    /// "I'm here" is on its way, and why it wasn't taken (`OrderCarSide`).
    private(set) var isSayingHere = false
    var hereProblem: String?
    var toast: ToastMessage?
    var chat: BookingChat?
    var review: BusinessReviewModel?
    /// "Something was wrong".
    let help: OrderHelpModel
    /// Sending something back.
    let returns: OrderReturnModel
    /// Where it goes, for one the shop brings or ships.
    let address: OrderAddressModel
    /// It was reviewed here: the question isn't asked again.
    private(set) var reviewed = false
    /// Open beside My orders while another segment shows: the server's word still comes in, the asking rests.
    @ObservationIgnored var isHidden = false
    @ObservationIgnored private var reads = 0
    private let api: APIClient

    init(orderId: String, seed: StorefrontOrderDTO? = nil, api: APIClient = .shared) {
        self.orderId = orderId
        self.api = api
        help = OrderHelpModel(api: api)
        returns = OrderReturnModel(api: api)
        address = OrderAddressModel(orderId: orderId, api: api)
        state = seed.map(State.loaded) ?? .loading
        help.onOrder = { [weak self] in self?.answered($0) }
        help.onRead = { [weak self] in await self?.readForTap() }
        returns.onOrder = { [weak self] in self?.answered($0) }
        returns.onRead = { [weak self] in await self?.readForTap() }
    }

    var order: StorefrontOrderDTO? {
        if case let .loaded(order) = state { return order }
        return nil
    }

    // MARK: - Reading

    /// Runs while the screen shows.
    func follow() async {
        await read()
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await self.listen() }
            group.addTask { await self.keepReading() }
        }
    }

    private func listen() async {
        let signals = SocketClient.shared.events(
            named: "order:status", as: StorefrontOrderSignal.self, keyDecodingStrategy: .useDefaultKeys
        )
        for await signal in signals where signal.orderId == orderId {
            await read()
        }
    }

    private func keepReading() async {
        while !Task.isCancelled {
            let isMoving = order?.status.isOpen ?? true
            try? await Task.sleep(for: .seconds(order?.status == .pendingPayment ? 4 : isMoving ? 12 : 30))
            guard !Task.isCancelled else { return }
            // Picked up long ago, and a refund may still be waiting for the business or for Stripe.
            // Or it ended, and its card is still being settled.
            let waits = order?.help?.state == .asked || order?.help?.state == .agreed || order.map(OrderMoneyWords.isSettling) == true
                || [.asked, .accepted, .sent, .refunding].contains(order?.returns?.state)
            if !isHidden, isMoving || waits { await read() }
        }
    }

    func read() async {
        _ = await readNow()
    }

    /// What was packed, and its seal: a new link each time.
    func deliverySeal() async throws -> OrderSealPhotoDTO {
        try await StorefrontAPI.send(StorefrontEndpoints.ownDeliverySeal(orderId: orderId), api: api)
    }

    /// The photo it was left at the door with: a new link each time.
    func deliveryPhoto() async throws -> OrderDeliveryPhotoDTO {
        try await StorefrontAPI.send(StorefrontEndpoints.ownDeliveryPhoto(orderId: orderId), api: api)
    }

    /// A read that began before a tap was answered is out of date: it must not take the answer back.
    @discardableResult
    private func readNow() async -> StorefrontOrderDTO? {
        reads += 1
        let mine = reads
        do {
            let answer: StorefrontOrderResponse = try await StorefrontAPI.send(StorefrontEndpoints.order(id: orderId), api: api)
            guard !Task.isCancelled, mine == reads else { return nil }
            show(answer.order)
            return answer.order
        } catch let failure as StorefrontFailure {
            guard !Task.isCancelled, mine == reads else { return nil }
            if let status = failure.refusal?.status, status == 404 || status == 403 {
                // Not theirs to see any more: its address and tracking number leave the screen too.
                state = .gone
            } else if order == nil {
                // One already on screen stays there.
                state = .failed(message: failure.message(or: "Couldn't load this order."))
            }
        } catch {}
        return nil
    }

    /// The order as it is now, for a tap whose answer was lost. Overtaken by another read, it reads again: only a read of
    /// its own can say.
    private func readForTap() async -> StorefrontOrderDTO? {
        for _ in 0..<3 {
            let before = reads
            if let now = await readNow() { return now }
            guard reads > before + 1 else { return nil }
        }
        return nil
    }

    /// The whole order in the answer to a tap.
    private func answered(_ new: StorefrontOrderDTO) {
        reads += 1
        show(new)
        NotificationCenter.default.post(name: .storefrontOrdersChanged, object: nil)
    }

    private func show(_ new: StorefrontOrderDTO) {
        let moved = order.map { $0.status != new.status } ?? false
        state = .loaded(new)
        help.shown(new)
        // Its card on the Lock Screen says the same.
        OrderLiveActivityController.shared.follow(new)
        if moved { NotificationCenter.default.post(name: .storefrontOrdersChanged, object: nil) }
    }

    // MARK: - Doing

    func cancel() async {
        guard !isCancelling else { return }
        isCancelling = true
        defer { isCancelling = false }
        do {
            let answer: StorefrontOrderResponse = try await StorefrontAPI.send(StorefrontEndpoints.cancel(orderId: orderId), api: api)
            answered(answer.order)
            toast = ToastMessage(text: "Order cancelled.", kind: .success)
        } catch let failure as StorefrontFailure {
            // Accepted meanwhile, most likely: what it is now says it best.
            if failure.code != .alreadyClosed {
                toast = ToastMessage(text: failure.message(or: "Couldn't cancel this order. Try again."), kind: .error)
            } else {
                toast = ToastMessage(text: "It moved on just now, so it can't be cancelled here.", kind: .neutral)
            }
            await read()
        } catch {}
    }

    /// A new pickup code: the one before stops working at once.
    func renewCode() async {
        guard !isRenewingCode else { return }
        isRenewingCode = true
        defer { isRenewingCode = false }
        do {
            let answer: StorefrontOrderResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.newPickupCode(orderId: orderId),
                api: api
            )
            answered(answer.order)
            toast = ToastMessage(text: "Your new code is ready. The one before no longer works.", kind: .success)
        } catch let failure as StorefrontFailure {
            toast = ToastMessage(text: failure.message(or: "Couldn't get a new code. Try again."), kind: .error)
            await read()
        } catch {}
    }

    /// "I'm here", at the car, with what they should look for; nil: not there yet. True once the shop has it.
    @discardableResult
    func sayHere(_ word: String?) async -> Bool {
        guard !isSayingHere else { return false }
        isSayingHere = true
        hereProblem = nil
        defer { isSayingHere = false }
        do {
            let endpoint = word.map { StorefrontEndpoints.sayHere(orderId: orderId, word: $0) } ?? StorefrontEndpoints
                .takeBackHere(orderId: orderId)
            let answer: StorefrontOrderResponse = try await StorefrontAPI.send(endpoint, api: api)
            answered(answer.order)
            return true
        } catch let failure as StorefrontFailure {
            await read()
            // Only the answer may have been lost: then the order says that they have it.
            if let side = order?.carSide, side.says(word) { return true }
            hereProblem = failure.message(or: "Couldn't tell them. Try again.")
        } catch {}
        return false
    }

    /// The business's own chat, over the order.
    func message() async {
        guard let order, !isOpeningChat else { return }
        isOpeningChat = true
        defer { isOpeningChat = false }
        do {
            let answer: StartBusinessInquiryResponse = try await api.request(
                BusinessesEndpoints.startInquiry(businessId: order.business.id, subject: "Order \(order.orderNumber)")
            )
            chat = BookingChat(
                personId: order.business.id,
                name: order.business.name,
                roomId: answer.roomId,
                firstWords: "About order \(order.orderNumber): "
            )
        } catch {
            toast = ToastMessage(text: MoneyErrorBody.message(for: error, fallback: "Couldn't open the chat. Try again."), kind: .error)
        }
    }

    /// The parcel came: the shop's payout starts to count.
    func sayArrived() async {
        guard !isSayingArrived else { return }
        isSayingArrived = true
        defer { isSayingArrived = false }
        do {
            let answer: StorefrontOrderResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.orderArrived(orderId: orderId), api: api
            )
            answered(answer.order)
            toast = ToastMessage(text: "Thanks. Your order is finished.", kind: .success)
        } catch let failure as StorefrontFailure {
            // It came back, or somebody called it off, a moment ago: the page shows how it stands.
            let movedOn = failure.refusal?.status == 409
            toast = ToastMessage(
                text: failure.message(or: "That didn\u{2019}t go through. Try again."),
                kind: movedOn ? .neutral : .error
            )
            await read()
        } catch {}
    }

    func numberCopied() {
        toast = ToastMessage(text: "Tracking number copied.", kind: .success)
    }

    func addressCopied() {
        toast = ToastMessage(text: "Address copied.", kind: .success)
    }

    func addressSaved() {
        toast = ToastMessage(text: "Your new address is saved.", kind: .success)
        Task { await read() }
    }

    func writeReview() {
        guard let order, let ask = order.review else { return }
        review = BusinessReviewModel(ask: ask, businessName: order.business.name)
    }

    func reviewClosed(_ message: String?, posted: Bool) {
        review = nil
        if posted { reviewed = true }
        guard let message else { return }
        toast = ToastMessage(text: message, kind: posted ? .success : .neutral)
        Task { await read() }
    }
}

// MARK: - Order again

@MainActor
enum StorefrontReorder {
    /// Opens the business's page, which asks before the order takes the place of what is in the bag there (`openHanded`).
    static func start(_ order: StorefrontOrderDTO) {
        StorefrontOpening.want(.again(lines(of: order)), businessId: order.business.id)
        DeepLinkRouter.shared.handle(path: "/business/\(order.business.id)")
    }

    /// The order's items in its business's bag, which that very order just emptied.
    static func fill(from order: StorefrontOrderDTO) {
        let lines = Self.lines(of: order).filter { !$0.itemId.hasPrefix(deleted) }
        guard !lines.isEmpty else { return }
        StorefrontBags.shared.replace(
            lines, businessId: order.business.id, businessName: order.business.name, wayIn: StorefrontWayIn.reorder
        )
    }

    /// A thing deleted since has no id any more, and is still named.
    private static let deleted = "gone-"

    /// By the names and at the prices of then.
    private static func lines(of order: StorefrontOrderDTO) -> [StorefrontBagLine] {
        order.items.map { item in
            StorefrontBagLine(
                itemId: item.catalogItemId ?? deleted + item.id,
                name: item.name,
                imageURL: nil,
                priceCents: item.unitPriceCents,
                options: item.modifiers.map {
                    StorefrontBagOption(id: $0.optionId, name: $0.optionName, priceDeltaCents: $0.priceDeltaCents)
                },
                note: item.itemNote,
                quantity: item.quantity
            )
        }
    }
}

/// What a business's page opens as soon as it is there: the bag (a coupon from Mail), one item (a Moment, a search, a coupon
/// for that item), an earlier order ("Order again"), or what a link named. Asked once, within a minute.
@MainActor
enum StorefrontOpening {
    enum Wanted: Equatable {
        case bag
        case item(String, at: String? = nil)
        case link(StorefrontLink)
        case again([StorefrontBagLine])
    }

    private struct Asked {
        /// The business's id, or its username in a link.
        let business: String
        let what: Wanted
        let at = Date()
    }

    private static var wanted: Asked?

    static func want(_ what: Wanted, businessId: String) {
        wanted = Asked(business: businessId.lowercased(), what: what)
        NotificationCenter.default.post(name: .storefrontOpens, object: nil)
    }

    /// `/b/:username?…` was opened: where it came from is the page's source, and the rest waits for its storefront.
    static func want(_ link: StorefrontLink, business: String) {
        if let source = link.source { BusinessPageOpenSource.mark(source, businessKey: business) }
        want(.link(link), businessId: business)
    }

    /// `names` are the page's own: its id and its username. `opened`: only a page opened for this takes it. The same
    /// business's page under it wakes up as well, and would open the bag where nobody sees it.
    static func take(for names: [String?], opened: Date) -> Wanted? {
        guard let asked = wanted, asked.at <= opened, names.contains(where: { $0?.lowercased() == asked.business }) else { return nil }
        wanted = nil
        return Date().timeIntervalSince(asked.at) < 60 ? asked.what : nil
    }
}

extension Notification.Name {
    /// A business's page was asked for: an item's sheet or the bag that is still open closes, or it would lie over it.
    static let storefrontOpens = Notification.Name("storefrontOpens")
}
