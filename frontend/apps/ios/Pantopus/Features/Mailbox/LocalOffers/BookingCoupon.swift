//
//  BookingCoupon.swift
//  Pantopus
//
//  A local offer's coupon riding along with a booking (Wave E): "Order with 25% off" on a coupon whose order target
//  is a service booked and paid online opens the business's own booking flow, and this holds which coupon goes with
//  which service while that flow is up. The booking request then carries `offer_redemption_id`
//  (`POST /api/public/book/:slug/:eventTypeSlug`), and the review screen says what comes off
//  (`POST /api/mailbox/v2/offers/:deliveryId/preview`). Cleared when the flow closes; never kept across launches.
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
        /// "25% OFF".
        let label: String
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

    /// "25% OFF takes $7.00 off: $21.00", from the server; nil when it can't be worked out (the note then names
    /// the coupon alone).
    func previewLine(for coupon: Attached, priceCents: Int, api: APIClient = .shared) async -> String? {
        guard priceCents > 0 else { return nil }
        let answer: OfferPreviewResponse? = try? await api.request(
            MailOffersEndpoints.preview(deliveryId: coupon.deliveryId, subtotalCents: priceCents)
        )
        return answer.map { "\($0.label) takes \($0.discountText) off: \($0.netText)" }
    }
}

/// On a booking's review, under its price: the coupon that opened this booking and what it takes off. Draws nothing
/// for any other booking.
@MainActor
struct BookingCouponNote: View {
    let pageSlug: String
    let eventTypeSlug: String
    let priceCents: Int?

    @State private var line: String?

    var body: some View {
        if let coupon = BookingCoupon.shared.coupon(pageSlug: pageSlug, eventTypeSlug: eventTypeSlug) {
            HStack(alignment: .top, spacing: Spacing.s2) {
                Icon(.ticket, size: 15, color: Theme.Color.warningStrong)
                Text(line ?? "Your coupon (\(coupon.label)) comes off when you pay.")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.warningStrong)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s0)
            }
            .padding(Spacing.s3)
            .background(Theme.Color.warningBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .task(id: priceCents) {
                guard let priceCents else { return }
                line = await BookingCoupon.shared.previewLine(for: coupon, priceCents: priceCents)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("bookingCoupon.note")
        }
    }
}
