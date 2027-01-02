//
//  BookingCoupon.swift
//  Pantopus
//
//  A local offer's coupon riding along with a booking (Wave E): "Order with 25% off" on a coupon whose order target
//  is a service booked and paid online opens the business's own booking flow, and this holds which coupon goes with
//  which service while that flow is up. The booking request then carries `offer_redemption_id`
//  (`POST /api/public/book/:slug/:eventTypeSlug`), and the review screen shows what is paid with it
//  (`InviteeReviewConfirmViewModel+Coupon.swift`, `POST /api/mailbox/v2/offers/:deliveryId/preview`). Cleared when the
//  flow closes; never kept across launches.
//  Two windows can each have a booking open, with a coupon of its own.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class BookingCoupon {
    static let shared = BookingCoupon()

    struct Attached: Hashable, Identifiable {
        /// This booking's own, however often the coupon is opened.
        let id = UUID()
        let pageSlug: String
        let eventTypeSlug: String
        let redemptionId: String
        let deliveryId: String
    }

    /// The coupons of the bookings open now, the newest last.
    private var attached: [Attached] = []

    @discardableResult
    func attach(_ coupon: Attached) -> Attached {
        attached.append(coupon)
        return coupon
    }

    /// `attach`, for as long as what opened the booking keeps the answer: a window closed in the middle of a booking tells
    /// nobody, and the next booking of that service took the coupon.
    func attachWhileKept(_ coupon: Attached) -> Kept {
        Kept(attach(coupon))
    }

    final class Kept {
        private let coupon: Attached

        fileprivate init(_ coupon: Attached) {
            self.coupon = coupon
        }

        deinit {
            let coupon = coupon
            Task { @MainActor in BookingCoupon.shared.clear(coupon) }
        }
    }

    /// The booking `coupon` came with has closed; another window's booking keeps its own, of the same offer too.
    func clear(_ coupon: Attached?) {
        attached.removeAll { $0.id == coupon?.id }
    }

    /// Signed out in the middle of one: the next person's booking takes no coupon of theirs.
    func signedOut() {
        attached = []
    }

    /// The coupon for this service's booking, if one rides along.
    func coupon(pageSlug: String, eventTypeSlug: String) -> Attached? {
        attached.last { $0.pageSlug == pageSlug && $0.eventTypeSlug == eventTypeSlug }
    }

    /// What `coupon` takes off its service's price, and what booking that service then charges, leaves for after and gives
    /// back. Nothing is held.
    func preview(_ coupon: Attached, priceCents: Int, api: APIClient = .shared) async throws -> OfferPreviewResponse {
        try await api.request(MailOffersEndpoints.preview(
            deliveryId: coupon.deliveryId,
            OfferPreviewRequest(subtotalCents: priceCents, pageSlug: coupon.pageSlug, eventTypeSlug: coupon.eventTypeSlug)
        ))
    }
}
