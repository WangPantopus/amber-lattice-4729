//
//  LocalOfferDetailViewModel+Household.swift
//  Pantopus
//
//  An opened offer's smaller calls: what was tapped (for the business's totals, never who), sharing it with the others at
//  home, and the business's own page.
//

import Foundation

extension LocalOfferDetailViewModel {
    enum Tap: String {
        case directions, profile, website, order
    }

    /// Notes what was tapped. Nothing waits for it, and a failure is never shown.
    func tapped(_ what: Tap) {
        let api = api
        let endpoint = MailOffersEndpoints.tap(deliveryId: deliveryId, what: what.rawValue)
        Task { _ = try? await api.request(endpoint, as: EmptyResponse.self) }
    }

    /// "Share with household": the others who get this home's mail are told, once for each offer; the answer says who.
    func shareWithHousehold() async {
        guard !isSharing else { return }
        isSharing = true
        defer { isSharing = false }
        do {
            let answer: OfferShareResponse = try await api.request(MailOffersEndpoints.share(deliveryId: deliveryId))
            toast = ToastMessage(text: answer.text, kind: .success)
        } catch {
            toast = ToastMessage(
                text: (error as? APIError)?.errorDescription ?? "Couldn't share this just now. Try again in a moment.", kind: .error
            )
        }
    }

    /// The business's own page, over the offer: the visit says it came from here.
    func openBusinessPage() {
        guard let offer else { return }
        tapped(.profile)
        storefront = MomentsViewerProfile(
            id: offer.business.id,
            isBusiness: true,
            source: offer.creative.format == "customer_note" ? .mailNote : .mailOffer
        )
    }
}
