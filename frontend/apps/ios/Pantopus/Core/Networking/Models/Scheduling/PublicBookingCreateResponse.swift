//
//  PublicBookingCreateResponse.swift
//  Pantopus
//
//  The answer to a booking made on a booking page or from a one-time link.
//

import Foundation

/// `POST /api/public/book/:slug/:eventTypeSlug` (and one-off) → 201. Carries
/// the one-time `manageToken` (PERSIST it) and `clientSecret` if priced.
public struct PublicBookingCreateResponse: Decodable, Sendable, Hashable {
    public let booking: PublicBookingDTO
    public let eventType: PublicEventTypeView?
    public let page: PublicCreatePage?
    /// The invitee's only handle for manage/reschedule/cancel/.ics — PERSIST it.
    public let manageToken: String
    /// Stripe payment-intent secret when the event type is priced.
    public let clientSecret: String?
    /// Names the hold on the coupon this booking was made with: only in the first answer, and only to who pays. What
    /// `MailOffersEndpoints.release` sends back to let go of this checkout and never of a newer one.
    public let couponReservationVersion: String?

    enum CodingKeys: String, CodingKey {
        case booking, eventType, page, manageToken, clientSecret
        case couponReservationVersion = "coupon_reservation_version"
    }
}
