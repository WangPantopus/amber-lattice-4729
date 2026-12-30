//
//  BusinessOrdersViewModel+HandOver.swift
//  Pantopus
//
//  An order with a pickup code, at the counter: its money recorded, and the four digits the customer says.
//

import Foundation

extension BusinessOrdersViewModel {
    private static let didNotGo = "That didn't go through. Try again."

    func handOverActions(for order: BusinessOrderDTO) -> BusinessOrderHandOver.Actions {
        BusinessOrderHandOver.Actions(
            onPaid: { paid in Task { await self.recordPayment(order, paid: paid) } },
            onCode: { await self.handOver(order, code: $0) }
        )
    }

    /// Money taken at the counter for an order with a pickup code, or taken off it again.
    func recordPayment(_ order: BusinessOrderDTO, paid: Bool) async {
        await act(on: order, done: paid ? "\(order.totalText) recorded for \(order.orderNumber)." : "The payment was taken off.") {
            StorefrontEndpoints.counterPayment(businessId: self.businessId, orderId: order.id, paid: paid)
        }
    }

    /// The four digits the customer said. Why not, to show beside them; nil once it is handed over, or when the ticket
    /// itself says what it is now. "Nothing was handed over" is said only where that is known.
    func handOver(_ order: BusinessOrderDTO, code: String) async -> String? {
        guard begins(order.id) else { return nil }
        defer { ends(order.id) }
        do {
            let answer: BusinessOrderResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.handOver(businessId: businessId, orderId: order.id, code: code), api: api
            )
            put(answer.order)
            toast = ToastMessage(text: "\(order.orderNumber) is handed over.", kind: .success)
            offerCards(after: answer)
            return nil
        } catch let failure as StorefrontFailure {
            if failure.code == .wrongPickupCode { return nothingHandedOver(failure.message(or: "That isn't their code.")) }
            // Closed for a while after too many, handed over by a colleague, or only the answer was lost: read it again.
            let now = await read(order.id)
            if let now { put(now) }
            if now?.status == .ready, now?.pickupCodeLockedUntil == nil {
                // Read again and still here: it didn't happen, so no "we couldn't tell".
                let why = if case .refused = failure { failure.message(or: Self.didNotGo) } else { Self.didNotGo }
                return nothingHandedOver(why)
            }
            // Picked up: by this very tap when only its answer was lost, or by a colleague. Either way they have it.
            if now?.status == .completed {
                toast = ToastMessage(text: "\(order.orderNumber) is handed over.", kind: .success)
            } else if let now, !now.status.isOpen {
                toast = ToastMessage(text: "\(order.orderNumber) had already moved on.", kind: .neutral)
            }
            return now == nil ? "We couldn't tell whether that went through. Check the order before you hand it over." : nil
        } catch {
            return nil
        }
    }

    private func nothingHandedOver(_ why: String) -> String {
        "\(why) Nothing was handed over."
    }
}
