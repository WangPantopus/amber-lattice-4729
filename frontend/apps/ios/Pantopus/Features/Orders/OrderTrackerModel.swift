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
    var toast: ToastMessage?
    var chat: BookingChat?
    var review: BusinessReviewModel?
    /// It was reviewed here: the question isn't asked again.
    private(set) var reviewed = false
    private let api: APIClient

    init(orderId: String, seed: StorefrontOrderDTO? = nil, api: APIClient = .shared) {
        self.orderId = orderId
        self.api = api
        state = seed.map(State.loaded) ?? .loading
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
            try? await Task.sleep(for: .seconds(order?.status == .pendingPayment ? 4 : 12))
            guard !Task.isCancelled else { return }
            if order?.status.isOpen ?? true { await read() }
        }
    }

    func read() async {
        do {
            let answer: StorefrontOrderResponse = try await StorefrontAPI.send(StorefrontEndpoints.order(id: orderId), api: api)
            guard !Task.isCancelled else { return }
            show(answer.order)
        } catch let failure as StorefrontFailure {
            guard !Task.isCancelled else { return }
            if failure.refusal?.status == 404 {
                state = .gone
            } else if order == nil {
                // One already on screen stays there.
                state = .failed(message: failure.message(or: "Couldn't load this order."))
            }
        } catch {}
    }

    private func show(_ new: StorefrontOrderDTO) {
        let moved = order.map { $0.status != new.status } ?? false
        state = .loaded(new)
        if moved { NotificationCenter.default.post(name: .storefrontOrdersChanged, object: nil) }
    }

    // MARK: - Doing

    func cancel() async {
        guard !isCancelling else { return }
        isCancelling = true
        defer { isCancelling = false }
        do {
            let answer: StorefrontOrderResponse = try await StorefrontAPI.send(StorefrontEndpoints.cancel(orderId: orderId), api: api)
            show(answer.order)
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

    /// The business's own chat, over the order.
    func message() async {
        guard let order, !isOpeningChat else { return }
        isOpeningChat = true
        defer { isOpeningChat = false }
        do {
            let answer: StartBusinessInquiryResponse = try await api.request(
                BusinessesEndpoints.startInquiry(businessId: order.business.id, subject: "Order \(order.orderNumber)")
            )
            chat = BookingChat(personId: order.business.id, name: order.business.name, roomId: answer.roomId)
        } catch {
            toast = ToastMessage(text: MoneyErrorBody.message(for: error, fallback: "Couldn't open the chat. Try again."), kind: .error)
        }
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
    /// Puts an earlier order back in its business's bag, in place of what was there, and opens the business's page.
    /// What isn't sold any more is named by checkout, which asks the server.
    static func start(_ order: StorefrontOrderDTO) {
        if fill(from: order) { StorefrontOpening.want(.bag, businessId: order.business.id) }
        DeepLinkRouter.shared.handle(path: "/business/\(order.business.id)")
    }

    /// The order's items in its business's bag, in place of what was there; false when none of them can be named.
    @discardableResult
    static func fill(from order: StorefrontOrderDTO) -> Bool {
        let lines = order.items.compactMap { item -> StorefrontBagLine? in
            guard let itemId = item.catalogItemId else { return nil }
            return StorefrontBagLine(
                itemId: itemId,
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
        guard !lines.isEmpty else { return false }
        StorefrontBags.shared.replace(
            lines, businessId: order.business.id, businessName: order.business.name, wayIn: StorefrontWayIn.reorder
        )
        return true
    }
}

/// What a business's page opens as soon as its storefront is there: the bag ("Order again", a coupon from Mail), or
/// one item (a Moment, a search, a coupon for that item). Asked once, within a minute.
@MainActor
enum StorefrontOpening {
    enum Wanted: Equatable {
        case bag
        case item(String)
    }

    private struct Asked {
        let businessId: String
        let what: Wanted
        let at = Date()
    }

    private static var wanted: Asked?

    static func want(_ what: Wanted, businessId: String) {
        wanted = Asked(businessId: businessId, what: what)
    }

    static func take(_ businessId: String) -> Wanted? {
        guard let asked = wanted, asked.businessId == businessId else { return nil }
        wanted = nil
        return Date().timeIntervalSince(asked.at) < 60 ? asked.what : nil
    }
}
