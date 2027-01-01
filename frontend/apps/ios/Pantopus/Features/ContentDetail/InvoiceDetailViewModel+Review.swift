//
//  InvoiceDetailViewModel+Review.swift
//  Pantopus
//
//  The verified paying-customer review on a paid invoice (Growth G2.3). The
//  server says whether there is one to write (`review` on the invoice read);
//  the stars and the words post through the same model the review sheet uses.
//

import Foundation

/// What a paid invoice shows about reviewing the business.
enum PaidInvoiceReviewOffer {
    case none
    /// Stars, a few words, Post.
    case ask(BusinessReviewModel)
    /// Posted, now or before.
    case posted(businessName: String)
    /// It can't be posted (any more); the sentence says why.
    case closed(message: String)
}

extension InvoiceDetailViewModel {
    /// Reads the server's answer. Without one (an older server, a person's request, an unpaid invoice) nothing shows.
    func readReview(_ response: BusinessInvoiceResponse) {
        let name = response.invoice.askerName
        guard response.invoice.status == "paid", let review = response.review else {
            reviewOffer = .none
            return
        }
        if review.alreadyReviewed {
            reviewOffer = .posted(businessName: name)
            return
        }
        guard let ask = review.ask else {
            reviewOffer = .none
            return
        }
        // The same one read again keeps what was tapped and typed.
        if case let .ask(model) = reviewOffer, model.ask.id == ask.id { return }
        reviewOffer = .ask(BusinessReviewModel(ask: ask, businessName: name, api: api))
    }

    func postReview() async {
        guard case let .ask(model) = reviewOffer else { return }
        switch await model.post() {
        case .posted: reviewOffer = .posted(businessName: model.businessName)
        case let .closed(message): reviewOffer = .closed(message: message)
        case .stay: break
        }
    }
}
