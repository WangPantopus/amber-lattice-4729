//
//  MyItemOfferModel.swift
//  Pantopus
//
//  A buyer's own offer on an item, wherever it stands (`docs/product/deal-agent/07-items-contract.md`, sections 3.4, 5 and 5.1):
//  waiting, answered with another price, corrected under it by the seller, accepted, or paid. Only its buyer sees this. Their card
//  is charged by their own yes alone, to the total and the terms the server named with the question.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class MyItemOfferModel {
    enum Step: Equatable {
        case keep, takeBack, agree, haveIt
        /// The second yes, to more than they said they'd pay.
        case agreeOverLimit
        /// What is kept for them, given back without a reason.
        case letGo
    }

    /// A question before a step that can't be undone.
    struct Question: Identifiable {
        let step: Step
        let title: String
        let body: String
        let yes: String
        let no: String

        var id: String {
            title
        }
    }

    enum Went: Equatable {
        /// In words for the listing's own page.
        case done(String)
        /// Said on this page.
        case stays
        /// Asked once more.
        case asksAgain
    }

    private(set) var busy: Step?
    private(set) var problem: String?
    var asking: Question?
    @ObservationIgnored private let listingId: String
    @ObservationIgnored private let api: APIClient

    init(listingId: String, api: APIClient = .shared) {
        self.listingId = listingId
        self.api = api
    }

    func forget() {
        problem = nil
    }

    /// Something else on this page came to nothing.
    func say(_ words: String) {
        problem = words
    }

    // MARK: Asking first

    static func leaves(_ offer: ListingOfferDTO) -> Question {
        // With a card held it is canceled, and from the handover time on the seller is asked first: in the server's words.
        if offer.status == "accepted", let cancel = offer.reservation?.now?.cancel {
            return Question(
                step: .takeBack,
                title: "Cancel this purchase?",
                body: cancel.line,
                yes: cancel.asksSeller == true ? "Cancel and ask the seller" : cancel.label,
                no: "Keep it"
            )
        }
        if offer.status == "accepted" {
            return Question(
                step: .takeBack,
                title: "Release this reservation?",
                body: "The item goes back on sale, and the seller is told.",
                yes: "Release it",
                no: "Keep it"
            )
        }
        if offer.status == "countered", offer.view?.outdated == nil {
            let mine = offer.amount.map { $0 > 0 ? "\(ListingDetailViewModel.usd($0)) " : "" } ?? ""
            return Question(
                step: .takeBack,
                title: "Say no to \(asked(offer))?",
                body: "Your own \(mine)offer is withdrawn with it. You can make a new one.",
                yes: "Say no",
                no: "Not yet"
            )
        }
        return Question(
            step: .takeBack,
            title: "Withdraw your offer?",
            body: "The seller can\u{2019}t accept it any more. You can make a new one.",
            yes: "Withdraw offer",
            no: "Keep it"
        )
    }

    /// Kept for them, and nothing is held.
    static func letsGo(_ label: String) -> Question {
        Question(
            step: .letGo,
            title: "Release this reservation?",
            body: "It\u{2019}s on sale again, and the seller is told. Nothing was charged.",
            yes: label,
            no: "Keep it"
        )
    }

    /// "Do you have it?": the server's words while their card is held for it.
    static func haveIt(_ offer: ListingOfferDTO) -> Question {
        if let confirm = offer.checkout?.confirm {
            return Question(step: .haveIt, title: confirm.title, body: confirm.body, yes: confirm.yes, no: confirm.no ?? "Not yet")
        }
        return Question(step: .haveIt, title: "Do you have it?", body: "This ends the sale.", yes: "I have it", no: "Not yet")
    }

    /// "$400": what the seller asks for instead, all in.
    static func asked(_ offer: ListingOfferDTO) -> String {
        ListingDetailViewModel.usd(offer.counterAmount ?? 0)
    }

    // MARK: Doing it

    func run(_ step: Step, on offer: ListingOfferDTO) async -> Went {
        guard busy == nil else { return .stays }
        problem = nil
        guard NetworkMonitor.shared.isOnline else {
            problem = DealWords.offline
            return .stays
        }
        busy = step
        defer { busy = nil }
        let done = Self.done(step, offer)
        do {
            let answer: ListingOfferResponse = try await GigAdultAsk.send(endpoint(step, offer), api: api)
            return .done(step == .takeBack && answer.offer.status == "accepted" ? Self.asked : done)
        } catch {
            // It is their own limit, so it is asked once and goes through.
            if step == .agree, DealWords.code(of: error) == "OVER_LIMIT" {
                asking = Question(
                    step: .agreeOverLimit,
                    title: "Agree to \(Self.asked(offer))?",
                    body: "\(DealWords.words(for: error)) Your search keeps its limit.",
                    yes: "Agree to \(Self.asked(offer))",
                    no: "Not now"
                )
                return .asksAgain
            }
            guard DealWords.refused(error) == nil else {
                problem = DealWords.words(for: error)
                return .stays
            }
            // Only its answer may have got lost: their own offer says whether it happened.
            let list = ListingOffersEndpoints.list(listingId: listingId)
            guard let offers = try? await api.request(list, as: ListingOffersResponse.self) else {
                problem = DealWords.unsure
                return .stays
            }
            let now = offers.offers.first { $0.id == offer.id }
            if Self.happened(step, now) { return .done(Self.done(step, offer, as: now)) }
            problem = DealWords.notSent
            return .stays
        }
    }

    private func endpoint(_ step: Step, _ offer: ListingOfferDTO) -> Endpoint {
        let version = offer.view?.outdated?.factsVersion
        switch step {
        case .keep:
            return ListingOffersEndpoints.review(
                listingId: listingId, offerId: offer.id, body: ReviewListingOfferBody(factsVersion: version ?? 0, keep: true)
            )
        case .takeBack:
            guard offer.status == "accepted" else { return ListingOffersEndpoints.withdraw(listingId: listingId, offerId: offer.id) }
            return ListingOffersEndpoints.review(
                listingId: listingId, offerId: offer.id, body: ReviewListingOfferBody(factsVersion: version ?? 0, keep: false)
            )
        case .agree, .agreeOverLimit:
            return ListingOffersEndpoints.accept(
                listingId: listingId, offerId: offer.id, termsKey: offer.view?.termsKey, overLimit: step == .agreeOverLimit
            )
        case .letGo:
            return ListingOffersEndpoints.letGo(listingId: listingId, offerId: offer.id)
        case .haveIt:
            let confirm = offer.checkout?.confirm
            return ListingOffersEndpoints.complete(
                listingId: listingId,
                offerId: offer.id,
                body: CompleteListingOfferBody(totalCents: confirm?.totalCents, termsKey: confirm?.termsKey)
            )
        }
    }

    private static func done(_ step: Step, _ offer: ListingOfferDTO) -> String {
        switch step {
        case .keep: "Your offer stays as it is."
        case .takeBack: "Withdrawn."
        case .letGo: "Released. Nothing was charged."
        case .agree, .agreeOverLimit: "You agreed on \(asked(offer))."
        case .haveIt:
            if let cents = offer.checkout?.confirm?.totalCents {
                "Paid \(DealMoney.text(cents: cents)). It\u{2019}s yours."
            } else {
                "Done. It\u{2019}s yours."
            }
        }
    }

    private static let asked = "We asked the seller whether they still have it."

    /// After a lost answer only what the server shows now is said: a yes to pay may still wait for the bank.
    private static func done(_ step: Step, _ offer: ListingOfferDTO, as now: ListingOfferDTO?) -> String {
        switch step {
        case .takeBack where now?.status == "accepted": asked
        case .haveIt where !["paid", "completed"].contains(now?.badge?.key ?? "completed"):
            "Checking payment. Don\u{2019}t leave with it before this says Paid."
        default: done(step, offer)
        }
    }

    private static func happened(_ step: Step, _ now: ListingOfferDTO?) -> Bool {
        guard let now else { return false }
        return switch step {
        case .keep: now.view?.outdated == nil
        case .takeBack, .letGo:
            !["pending", "countered", "accepted"].contains(now.status ?? "")
                || ["asked", "problem"].contains(now.reservation?.now?.state ?? "")
        case .agree, .agreeOverLimit: now.status == "accepted"
        case .haveIt: now.status == "completed"
        }
    }
}
