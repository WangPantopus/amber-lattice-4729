//
//  BusinessOrdersViewModel+Returns.swift
//  Pantopus
//
//  Returns of the shop's orders: the yes or no, and "It came back" with its refund. A lost answer isn't a no: the order is read
//  again first, and a refund sent twice under one `client_request_id` is one refund.
//

import SwiftUI

extension BusinessOrdersViewModel {
    /// A list read apart that hasn't come yet.
    func asksUnread(_ tab: BusinessOrdersTab) -> Bool {
        (tab == .refundAsks && refundAsks == nil) || (tab == .returnAsks && returnAsks == nil)
    }

    func asksFailed(_ tab: BusinessOrdersTab) -> Bool {
        tab == .returnAsks ? returnAsksFailed : refundAsksFailed
    }

    func loadAsks(_ tab: BusinessOrdersTab) async {
        if tab == .returnAsks { await loadReturnAsks() } else { await loadRefundAsks() }
    }

    func loadReturnAsks() async {
        do {
            let answer: BusinessOrdersResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.businessOrders(businessId: businessId, status: BusinessOrdersTab.returnAsks.rawValue), api: api
            )
            returnAsks = answer.orders
            returnAsksFailed = false
        } catch {
            guard !Task.isCancelled, !(error is CancellationError) else { return }
            returnAsksFailed = returnAsks == nil
        }
    }

    func returnActions(for order: BusinessOrderDTO, open: @escaping @MainActor (BusinessOrdersSheet) -> Void) -> BusinessReturnActions {
        BusinessReturnActions(
            accept: {
                Task {
                    if let problem = await self.answerReturn(order, yes: true, note: nil) {
                        self.toast = ToastMessage(text: problem, kind: .error)
                    }
                }
            },
            decline: { open(.declineReturn(order)) },
            cameBack: { open(.returnCameBack(order)) },
            photo: { [businessId, api] in
                let answer: ReturnPhotoDTO = try await StorefrontAPI.send(
                    StorefrontEndpoints.shopReturnPhoto(businessId: businessId, orderId: order.id), api: api
                )
                return answer.url
            }
        )
    }

    /// Nil once the order says how it stands; else what to say.
    func answerReturn(_ order: BusinessOrderDTO, yes: Bool, note: String?) async -> String? {
        guard let id = order.orderReturn?.id, begins(order.id) else { return "This order is being changed. Try again in a moment." }
        defer { ends(order.id) }
        let body = ReturnAnswerBody(id: id, yes: yes, note: note)
        do {
            let answer: BusinessOrderResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.answerReturn(businessId: businessId, orderId: order.id, body: body), api: api
            )
            put(answer.order)
            sayAnswered(order, yes: yes)
            return nil
        } catch {
            let failure = error as? StorefrontFailure
            let now = await read(order.id)
            if let now { put(now) }
            let state = now?.orderReturn?.state
            if failure?.isPlainNo != true, state == (yes ? "accepted" : "declined") {
                sayAnswered(order, yes: yes)
                return nil
            }
            if let message = failure?.refusal?.message { return message }
            return now == nil ? OrderHelpWords.unsure : OrderHelpWords.didNotSend
        }
    }

    private func sayAnswered(_ order: BusinessOrderDTO, yes: Bool) {
        let name = order.customer.firstName
        toast = ToastMessage(text: yes ? "\(name) is told. Refund once you have it back." : "\(name) is told why.", kind: .success)
    }

    /// The photo goes first, so that the customer has it with the reason.
    func uploadReturnPhoto(_ jpeg: Data, for order: BusinessOrderDTO, returnId: String) async -> String? {
        guard begins(order.id) else { return "This order is being changed. Try again in a moment." }
        defer { ends(order.id) }
        do {
            try await put(MultipartUploader.shared.uploadReturnPhoto(
                jpeg, businessId: businessId, orderId: order.id, returnId: returnId
            ))
            return nil
        } catch let failure as StorefrontFailure {
            return failure.message(or: "The photo didn\u{2019}t go. Try again.")
        } catch {
            return "The photo didn\u{2019}t go. Try again."
        }
    }

    /// Nil once the refund is on its way.
    func returnCameBack(_ order: BusinessOrderDTO, body: ReturnCameBackBody) async -> String? {
        guard begins(order.id) else { return "This order is being changed. Try again in a moment." }
        defer { ends(order.id) }
        let stands: ShopOrderReturnDTO?
        do {
            let answer: BusinessOrderResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.returnCameBack(businessId: businessId, orderId: order.id, body: body), api: api
            )
            put(answer.order)
            stands = answer.order.orderReturn
        } catch {
            let failure = error as? StorefrontFailure
            let now = await read(order.id)
            if let now { put(now) }
            stands = now?.orderReturn
            let went = ["refunding", "refunded"].contains(now?.orderReturn?.state)
            if failure?.isPlainNo == true || !went {
                if let message = failure?.refusal?.message { return message }
                return now == nil ? OrderHelpWords.unsure : OrderHelpWords.didNotSend
            }
        }
        // It can wait for the shop's balance: then nothing went out yet, and the server says why.
        toast = stands?.state == "refunded"
            ? ToastMessage(text: "Refund sent.", kind: .success)
            : ToastMessage(text: stands?.line ?? "Saved. The refund goes out as soon as it can.", kind: .neutral)
        return nil
    }
}
