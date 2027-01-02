//
//  GoodsItemActions.swift
//  Pantopus
//
//  What people do with an item (Track A Sub-Wave 2C; addendum `ta-goods` 2C.4–2C.9), through the goods routes: the
//  owner approves or declines an offer with one tap (the terms digest of the offer they saw), takes it down, records
//  the handoff, confirms a return, refunds; the other person offers, pays the card holds, says "Picked up" /
//  "Returned" (rentals with photos), asks a helper to bring it, or takes the offer back; either flags a problem. The
//  server says every state; after each step the page reads the item again. One `client_request_id` per step.
//

import Foundation
import Observation

@Observable
@MainActor
final class GoodsItemActions {
    let dispatchId: String
    private(set) var working: String?
    var problem: String?
    var answer: String?
    let api: APIClient
    private let reload: @MainActor () async -> Void
    let toast: @MainActor (ToastMessage) -> Void

    init(
        dispatchId: String,
        api: APIClient = .shared,
        reload: @escaping @MainActor () async -> Void,
        toast: @escaping @MainActor (ToastMessage) -> Void
    ) {
        self.dispatchId = dispatchId
        self.api = api
        self.reload = reload
        self.toast = toast
    }

    func run(_ step: String, done: String?, _ work: () async throws -> Void) async {
        guard working == nil else { return }
        working = step
        problem = nil
        defer { working = nil }
        do {
            try await work()
            await reload()
            if let done { toast(ToastMessage(text: done, kind: .success)) }
        } catch {
            await reload()
            problem = DispatchFailure.message(error, fallback: "Couldn't do that. Try again.")
        }
    }

    // MARK: - The owner

    func approve(_ offer: GoodsOfferDTO, note: String?) async {
        guard let digest = offer.termsDigest else { return }
        let words = note?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let body = GoodsApproveBody(
            termsDigest: digest,
            accessInstructions: words.isEmpty ? nil : String(words.prefix(500)),
            clientRequestId: UUID().uuidString.lowercased()
        )
        await run("approve.\(offer.id)", done: "Approved. They'll be asked to pay, then you'll hear when to hand it off.") {
            let _: DispatchEnvelope = try await api.request(DispatchGoodsEndpoints.approve(id: dispatchId, offerId: offer.id, body: body))
        }
    }

    func decline(_ offer: GoodsOfferDTO) async {
        await run("decline.\(offer.id)", done: nil) {
            let _: DispatchEnvelope = try await api.request(DispatchGoodsEndpoints.decline(id: dispatchId, offerId: offer.id))
        }
    }

    func unpublish() async {
        await run("unpublish", done: "Taken down.") {
            let _: DispatchEnvelope = try await api.request(DispatchGoodsEndpoints.unpublish(id: dispatchId))
        }
    }

    func refund() async {
        await run("refund", done: "The refund was sent to the bank.") {
            let _: DispatchEnvelope = try await api.request(DispatchGoodsEndpoints.refund(id: dispatchId))
        }
    }

    /// `handed_off`, `picked_up`, `returned`, `return_confirmed`; rentals send their photos.
    func handoff(_ step: String, photos: [String] = []) async {
        let body = GoodsHandoffBody(
            step: step,
            mediaFileIds: photos.isEmpty ? nil : photos,
            notes: nil,
            clientRequestId: UUID().uuidString.lowercased()
        )
        await run(step, done: "Done. Thank you.") {
            let _: DispatchEnvelope = try await api.request(DispatchGoodsEndpoints.handoff(id: dispatchId, body: body))
        }
    }

    func cancel(relist: Bool?) async {
        await run("cancel", done: relist == true ? "It's open again." : "Called off. Any hold was released in full.") {
            let _: DispatchEnvelope = try await api.request(DispatchGoodsEndpoints.cancel(id: dispatchId, relist: relist))
        }
    }

    func attention(kind: String) async {
        await run("attention", done: "The Pantopus team will look into it. Payment is on hold meanwhile.") {
            let _: DispatchEnvelope = try await api.request(DispatchGoodsEndpoints.attention(id: dispatchId, kind: kind))
        }
    }

    // MARK: - The other person

    /// True once it went out, also when the owner isn't taking offers at that price.
    func offer(amountCents: Int?, window: DispatchWindowDTO, days: Int? = nil) async -> Bool {
        let body = GoodsOfferBody(amountCents: amountCents, window: window, days: days, clientRequestId: UUID().uuidString.lowercased())
        guard working == nil else { return false }
        working = "offer"
        problem = nil
        defer { working = nil }
        do {
            let answer: GoodsOfferEnvelope = try await GigAdultAsk.send(DispatchGoodsEndpoints.offer(id: dispatchId, body: body), api: api)
            await reload()
            if answer.offer?.state == "not_accepted" {
                problem = answer.offer?.message ?? "The owner isn't taking offers at that price."
            } else {
                toast(ToastMessage(text: "Offer sent. You'll hear when they answer.", kind: .success))
            }
            return true
        } catch {
            problem = DispatchFailure.message(error, fallback: "Couldn't send the offer. Try again.")
            return false
        }
    }

    func withdraw() async {
        await run("withdraw", done: "Offer taken back. Any hold was released.") {
            let _: GoodsOfferEnvelope = try await api.request(DispatchGoodsEndpoints.withdraw(id: dispatchId))
        }
    }

    /// The card holds for an approved offer: the sheet the server names, then the next, until none is wanted.
    func pay(digest: String) async {
        guard working == nil else { return }
        working = "pay"
        problem = nil
        defer { working = nil }
        do {
            // A sale has one hold, a rental two; a third round would mean the server keeps asking: stop there.
            for _ in 0..<3 {
                let body = DispatchReapproveBody(termsDigest: digest, clientRequestId: UUID().uuidString.lowercased())
                let answer: GoodsPayAnswer = try await api.request(DispatchGoodsEndpoints.pay(id: dispatchId, body: body))
                guard let sheet = answer.pay else { break }
                switch await CheckoutCoordinator().present(sheet.sheetParams) {
                case .paid:
                    let _: DispatchEnvelope? = try? await api.request(DispatchGoodsEndpoints.payConfirm(id: dispatchId))
                case .canceled:
                    problem = "Nothing more was held. Pay by the time shown to keep it."
                    await reload()
                    return
                case let .declined(message), let .failed(message):
                    problem = message
                    await reload()
                    return
                }
            }
            await reload()
            toast(ToastMessage(text: "Held on your card. You're set for pickup.", kind: .success))
        } catch {
            await reload()
            problem = DispatchFailure.message(error, fallback: "Couldn't start the card hold. Try again.")
        }
    }

    /// True once it was asked.
    func ask(_ question: String) async -> Bool {
        let words = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, working == nil else { return false }
        working = "ask"
        defer { working = nil }
        let reply: GoodsQuestionAnswer? = try? await api.request(DispatchGoodsEndpoints.ask(
            id: dispatchId,
            question: String(words.prefix(300))
        ))
        answer = reply?.answer ?? "The owner hasn't said. You can still make an offer."
        return true
    }

    func pickupRun() async {
        // As built (2C.14) the run takes the item's own pickup time: only the request id is sent.
        let body = GoodsPickupRunBody(clientRequestId: UUID().uuidString.lowercased())
        await run("pickupRun", done: "Asked privately. You'll hear when someone can bring it.") {
            let _: DispatchEnvelope = try await api.request(DispatchGoodsEndpoints.pickupRun(id: dispatchId, body: body))
        }
    }

    /// Demand Watch on a want: a quiet heads-up when one comes up.
    func watch(_ on: Bool) async {
        await run("watch", done: on ? "We'll let you know quietly when one comes up." : "Stopped watching.") {
            if on {
                let _: DispatchEnvelope = try await GigAdultAsk.send(DispatchGoodsEndpoints.watch(wantId: dispatchId), api: api)
            } else {
                _ = try await api.request(DispatchGoodsEndpoints.unwatch(wantId: dispatchId), as: EmptyResponse.self)
            }
        }
    }
}

/// `{ offer }`.
public struct GoodsOfferEnvelope: Decodable, Sendable {
    public let offer: GoodsOfferDTO?

    private enum CodingKeys: String, CodingKey {
        case offer
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        offer = c.lenient(GoodsOfferDTO.self, forKey: .offer)
    }
}

/// `{ answer, answered_from }`.
public struct GoodsQuestionAnswer: Decodable, Sendable {
    public let answer: String?

    private enum CodingKeys: String, CodingKey {
        case answer
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        answer = c.lenient(String.self, forKey: .answer)
    }
}
