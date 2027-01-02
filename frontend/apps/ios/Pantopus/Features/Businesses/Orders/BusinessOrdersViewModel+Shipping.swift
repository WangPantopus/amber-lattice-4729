//
//  BusinessOrdersViewModel+Shipping.swift
//  Pantopus
//
//  The steps of an order the shop ships. What the server says is what may be done; each step names the one the ticket showed, so an old
//  screen changes nothing.
//

import Foundation

/// What came of one of those steps.
enum BusinessShippingOutcome: Equatable {
    case done
    /// A colleague was faster, or the order is over: it was said, and a sheet about it goes.
    case moved
    /// Something on the sheet isn't right, or it didn't go through: nothing changed.
    case stays(field: String?, words: String)
}

extension BusinessOrdersViewModel {
    /// `inSheet`: what goes wrong is said on the sheet that sent it, not over the queue behind it.
    @discardableResult
    func ship(_ step: OrderShippingStepBody, on order: BusinessOrderDTO, inSheet: Bool = false) async -> BusinessShippingOutcome {
        guard begins(order.id) else { return .stays(field: nil, words: "This order is being changed. Try again in a moment.") }
        defer { ends(order.id) }
        brought.stepBegins(order.id)
        do {
            let answer: BusinessOrderResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.moveShipping(businessId: businessId, orderId: order.id, body: step), api: api
            )
            // Every step closes the address: it is asked for anew.
            brought.stepEnds(order.id, from: step.seen, to: nil)
            put(answer.order)
            follow(answer.order)
            toast = ToastMessage(text: Self.said(step, order), kind: .success)
            return .done
        } catch {
            brought.stepEnds(order.id, from: step.seen, to: step.seen)
            let fallback = "That didn't go through. Try again."
            guard let failure = error as? StorefrontFailure else { return .stays(field: nil, words: fallback) }
            let words = Self.words(for: failure, or: fallback)
            // Nothing was done with what was typed.
            if inSheet, failure.refusal?.status == 400 { return .stays(field: failure.refusal?.field, words: words) }
            let now = await read(order.id)
            if let now {
                put(now)
                follow(now)
            } else {
                await load()
            }
            // Only the answer was lost.
            if !failure.isPlainNo, let now, Self.took(step, now) {
                brought.set(nil, for: order.id)
                toast = ToastMessage(text: Self.said(step, order), kind: .success)
                return .done
            }
            let movedOn = failure.refusal?.status == 409
            if movedOn || !inSheet { toast = ToastMessage(text: words, kind: movedOn ? .neutral : .error) }
            return movedOn ? .moved : .stays(field: nil, words: words)
        }
    }

    /// The order stands where this very step leads.
    private static func took(_ step: OrderShippingStepBody, _ order: BusinessOrderDTO) -> Bool {
        guard let shipping = order.shipping, shipping.rev == step.seen + 1 else { return false }
        return switch step.step {
        case .ship: shipping.state == .out
        case .number: shipping.state == .out && shipping.carrier == step.carrier?.rawValue
        case .said: shipping.saidDeliveredAt != nil
        case .back: step.why == .notSent ? shipping.state == .here : shipping.state == .back || !order.status.isOpen
        case .lost: shipping.state == .lost
        }
    }

    private static func said(_ step: OrderShippingStepBody, _ order: BusinessOrderDTO) -> String {
        let number = order.orderNumber
        let customer = order.customer.firstName
        switch step.step {
        case .ship: return "\(customer) knows \(number) is on its way."
        case .number: return "Saved."
        case .said: return "\(customer) is asked whether \(number) arrived."
        case .lost: return "\(customer) knows \(number) was lost."
        case .back:
            if step.why == .notSent { return "\(number) is back to packed. \(customer) hears that it hasn\u{2019}t left yet." }
            // Being cancelled already: they were told of that.
            return order.shipping?.isCalledOff == true ? "\(number) is back at the shop." : "\(customer) knows \(number) came back."
        }
    }
}
