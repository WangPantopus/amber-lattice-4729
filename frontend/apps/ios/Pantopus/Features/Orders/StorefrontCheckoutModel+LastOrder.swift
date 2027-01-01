//
//  StorefrontCheckoutModel+LastOrder.swift
//  Pantopus
//
//  The order that was started from this bag before. It stays on file until the server has said that nothing of it is left on a
//  card: another one never begins while it may be in, or may still have a hold, and never without a word where money isn't back.
//

import Foundation

/// What became of an order that was started from a bag before.
enum StorefrontOrderOutcome {
    /// Its card isn't authorized yet.
    case open
    /// The business has it, or had it.
    case `in`
    /// It came to nothing, and nothing of it is left on a card.
    case over
    /// It came to nothing, and nobody knows yet that its card hold is gone.
    case settling
    /// It came to nothing, and money that was charged isn't all back.
    case charged
}

extension StorefrontOrderCore {
    var became: StorefrontOrderOutcome {
        if status == .pendingPayment { return .open }
        // One paid at pickup that the business declined, or never answered, did reach it.
        let ended = status == .cancelled || (paymentMode == .prepaid && (status == .expired || status == .declined))
        guard ended else { return .in }
        guard paymentMode == .prepaid else { return .over }
        switch paymentState {
        case .released, .refunded: return .over
        case .paid, .partiallyRefunded: return .charged
        default: return .settling
        }
    }
}

extension StorefrontCheckoutModel {
    static let wentThrough = "Your last order here went through. See it in Orders, bookings & rewards "
        + "before you order what's in your bag."

    /// The bag came up with an order on file: it is shown when it is in after all, and off file once it is over for certain.
    func settleAttempt() async {
        guard let orderId = bag?.attempt?.orderId else { return }
        do {
            let answer: StorefrontOrderResponse = try await StorefrontAPI.send(StorefrontEndpoints.confirmCard(orderId: orderId), api: api)
            finish(answer.order)
        } catch let failure as StorefrontFailure where failure.settlesOrder {
            guard let order = await asItIs(orderId) else { return }
            if order.became == .in { finish(order) }
            if order.became == .open { await callOff(orderId) }
        } catch {}
    }

    /// That order is no longer on file here. Another one that was begun meanwhile stays.
    func offFile(_ orderId: String) {
        bags.drop(order: orderId, businessId: businessId, account: owner)
    }

    /// The order as the server has it now; nil while nobody knows. Off file once it is over for certain, and only then.
    func asItIs(_ orderId: String) async -> StorefrontOrderDTO? {
        let answer: StorefrontOrderResponse? = try? await StorefrontAPI.send(StorefrontEndpoints.order(id: orderId), api: api)
        if answer?.order.became == .over { offFile(orderId) }
        return answer?.order
    }

    /// Calls the order off and answers how it stands; nil while nobody knows.
    @discardableResult
    func callOff(_ orderId: String) async -> StorefrontOrderDTO? {
        let answer: StorefrontOrderResponse? = try? await StorefrontAPI.send(StorefrontEndpoints.cancel(orderId: orderId), api: api)
        guard let order = answer?.order else { return await asItIs(orderId) }
        if order.became == .over { offFile(orderId) }
        return order
    }

    /// Why no new order may follow this one that came to nothing; nil when one may, and it is off file.
    func whyNot(after order: StorefrontOrderDTO) -> String? {
        let charged = order.became == .charged
        if order.became == .over || (charged && toldOf == order.id) {
            offFile(order.id)
            return nil
        }
        if charged { toldOf = order.id }
        return charged
            ? "Your last order here ended, and your payment isn't back yet: Orders, bookings & rewards says how it stands. "
            + "To order again all the same, tap once more."
            : "Your last order here ended, and its card hold is still being let go. Try again in a minute."
    }

    /// The request was refused. On its first try nothing was made of it. A request that was sent before stays on file: that answer
    /// may be the one that was lost, and a refusal can come before the server looks for it.
    func wasRefused(_ requestId: String, firstTry: Bool) async {
        if let attempt = bag?.attempt, attempt.requestId == requestId, let begun = attempt.orderId {
            _ = await asItIs(begun)
        } else if firstTry {
            bags.drop(request: requestId, businessId: businessId, account: owner)
        }
    }

    /// An order was made with another bag under this request: what became of that one comes first.
    func reused(_ orderId: String?, sentAs requestId: String) async {
        let again = "Your bag changed while the last order was starting. Place your order again."
        // Without a word on which one, nobody knows: it stays on file, and the line under the bag says so (`unknownOrder`).
        let begun = bag?.attempt.flatMap { $0.requestId == requestId ? $0.orderId : nil }
        guard let made = orderId ?? begun else { return }
        bags.made(made, by: requestId, businessId: businessId, account: owner)
        let now = await asItIs(made)
        // Nobody authorized a card for it: it is given up for the new one.
        let order = now?.became == .open ? await callOff(made) : now
        switch order?.became {
        case .none, .open:
            // Still on file, the line under the bag says that nobody knows (`unknownOrder`). Gone, it stands in nobody's way.
            notice = bag?.attempt == nil ? again : nil
        case .in:
            offFile(made)
            notice = Self.wentThrough
        default:
            notice = order.flatMap { whyNot(after: $0) } ?? again
        }
    }
}
