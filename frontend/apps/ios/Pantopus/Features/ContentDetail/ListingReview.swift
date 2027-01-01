//
//  ListingReview.swift
//  Pantopus
//
//  After a sale both people read "How was your trade?", and that notice opens the listing: here either of them says it, once.
//

import SwiftUI

extension ListingDetailViewModel {
    /// A sale that is done and that the viewer hasn't said anything about yet; nil while the server doesn't tell.
    var toReview: ListingOfferDTO? {
        let mine = isOwnedByMe ? received : [endedOffer].compactMap { $0 }
        return mine.first { $0.status == "completed" && $0.reviewLeft == false }
    }

    /// The other one of the two, as the server names them to the viewer.
    var toReviewName: String? {
        let person = isOwnedByMe ? toReview?.buyer : toReview?.seller
        return person?.displayName?.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var reviewTarget: TransactionReviewSheetTarget? {
        guard let offer = toReview, let person = isOwnedByMe ? offer.buyerId : offer.sellerId else { return nil }
        return TransactionReviewSheetTarget(
            id: offer.id,
            context: .listingSale,
            reviewedId: person,
            reviewedName: toReviewName,
            transactionTitle: rawListing?.title ?? "this sale",
            listingId: listingId,
            offerId: offer.id
        )
    }
}

/// "How was it with Kit N.?", over the listing.
struct ListingReviewCard: View {
    let listing: ListingDetailViewModel
    @State private var writing: TransactionReviewSheetTarget?

    var body: some View {
        // The place stays while the sheet is open: with it the sheet would go before it says that the review was sent.
        VStack(spacing: 0) {
            if let target = listing.reviewTarget {
                DealCard(
                    title: "How was it with \(listing.toReviewName ?? (listing.isOwnedByMe ? "the buyer" : "the seller"))?",
                    line: "Leave a review. Others can read it.",
                    tone: .info,
                    opens: true,
                    identifier: "listing.review"
                ) { writing = target }
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, Spacing.s4)
                    .padding(.bottom, Spacing.s2)
            }
        }
        .sheet(item: $writing) { target in
            TransactionReviewSheetView(
                target: target,
                onSubmit: { await TransactionReviewSender.send($0, about: target) },
                onClose: {
                    writing = nil
                    Task { await listing.refresh() }
                }
            )
            .presentationDetentsFittingContentOnIPad([.medium, .large])
        }
    }
}

/// `POST /api/transaction-reviews`, for whichever page asked.
@MainActor
enum TransactionReviewSender {
    static func send(
        _ draft: TransactionReviewDraft,
        about target: TransactionReviewSheetTarget,
        api: APIClient = .shared
    ) async -> TransactionReviewSubmitResult {
        let body = CreateTransactionReviewBody(
            reviewedId: target.reviewedId,
            context: target.context.wireValue,
            listingId: target.listingId,
            offerId: target.offerId,
            tradeId: target.tradeId,
            gigId: target.gigId,
            rating: draft.rating,
            comment: draft.comment,
            communicationRating: draft.communicationRating,
            accuracyRating: draft.accuracyRating,
            punctualityRating: draft.punctualityRating
        )
        do {
            _ = try await api.request(TransactionReviewsEndpoints.create(body: body), as: EmptyResponse.self)
            return .submitted
        } catch let APIError.clientError(status, _) where status == 409 {
            return .duplicate
        } catch {
            return .failed((error as? APIError)?.errorDescription ?? "Couldn't submit your review.")
        }
    }
}
