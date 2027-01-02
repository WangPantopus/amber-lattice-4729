//
//  InviteeReviewConfirmViewModel+Coupon.swift
//  Pantopus
//
//  A local offer's coupon on a booking's review (`BookingCoupon`). The server says what the booking charges now, leaves
//  for after and gives back with the coupon on it, and the review shows that in place of the service's own words, which
//  are for its full price. Until it has answered nothing is booked: a coupon that couldn't be checked stays, and a booking
//  whose answer was lost may be holding it. Only a coupon whose price is on the screen is sent.
//

import SwiftUI

/// How a booking's coupon stands on its review.
enum ReviewCoupon: Equatable {
    case absent
    case checking
    case applied(OfferPreviewResponse)
    /// Not known whether it can be used: it stays, and can be asked about again.
    case unread(message: String)
    /// Another checkout holds it: somebody at home's, or their own booking whose answer was lost.
    case inUse(message: String)
    /// It can't be used here: the price reads in full, and the coupon isn't sent.
    case refused(message: String)

    var applied: OfferPreviewResponse? {
        if case let .applied(answer) = self { answer } else { nil }
    }
}

extension InviteeReviewConfirmViewModel {
    private static let couponUnread = "We couldn't check this coupon. Please try again."

    /// The service as this booking is charged: less its coupon, in the server's words.
    var chargedEvent: PublicEventTypeView? {
        guard let told = coupon.applied?.booking, var event = eventType else { return eventType }
        event.payNowCents = told.payNowCents
        event.payNowText = told.payNowText
        event.balanceText = told.balanceText
        event.refundText = told.refundText
        return event
    }

    /// Under the service's own price: "Coupon · 25% OFF", and what it takes off.
    var couponRow: (label: String, amount: String)? {
        coupon.applied.map { ("Coupon · \($0.label)", "\u{2212}\($0.discountText)") }
    }

    /// On the button while what is paid isn't known; nil when it is.
    var couponWaitLabel: String? {
        switch coupon {
        case .checking: "Checking coupon…"
        case .unread, .inUse: "Check your coupon first"
        case .absent, .applied, .refused: nil
        }
    }

    /// Asks the server about the coupon that came with this booking, if one did. Never once the booking is made.
    func checkCoupon() {
        guard attempt.current, attempt.signedIn, state == .ready, unpaidToken == nil, coupon != .checking, let event = eventType,
              !cannotBePaidHere, let attached = BookingCoupon.shared.coupon(pageSlug: slug, eventTypeSlug: eventTypeSlug)
        else { return }
        if let why = whyNoCoupon(event) {
            coupon = .refused(message: why)
            return
        }
        coupon = .checking
        Task {
            let answer = await price(attached, priceCents: event.priceCents ?? 0)
            if attempt.current { coupon = answer }
        }
    }

    /// The server takes a coupon only on a business's service that is paid for when it is booked and confirmed at once.
    private func whyNoCoupon(_ event: PublicEventTypeView) -> String? {
        if !showsPaidSurfaces {
            return "Nothing is paid here when you book, so your coupon isn't taken off. Use it on the bill, or in store."
        }
        if event.requiresApproval == true {
            return "This business confirms each booking itself, so your coupon isn't taken off here. Use it on the bill, or in store."
        }
        return event.payNowText == nil || (event.priceCents ?? 0) <= 0 ? Self.notTaken("It can't be used on this booking.") : nil
    }

    private func price(_ attached: BookingCoupon.Attached, priceCents: Int) async -> ReviewCoupon {
        do {
            let answer = try await BookingCoupon.shared.preview(attached, priceCents: priceCents)
            guard answer.offerRedemptionId == attached.redemptionId else {
                return .refused(message: "Your coupon changed, so it isn't taken off. Open it again to use it.")
            }
            // Without the booking's own terms there is no sum to show, so none to pay.
            return answer.booking?.payNowText == nil ? .unread(message: Self.couponUnread) : .applied(answer)
        } catch {
            let words = MoneyErrorBody.message(for: error, fallback: Self.couponUnread)
            if MoneyErrorBody.from(error)?.code == "COUPON_IN_USE" { return .inUse(message: words) }
            switch error as? APIError {
            case .unauthorized, .clientError(status: 429, _), nil: return .unread(message: Self.couponUnread)
            case .notFound: return .refused(message: Self.notTaken("It can't be used on this booking."))
            case let known?: return known.isPlainNo ? .refused(message: Self.notTaken(words)) : .unread(message: Self.couponUnread)
            }
        }
    }

    private static func notTaken(_ why: String) -> String {
        "Your coupon isn't taken off: \(why)"
    }

    /// The booking was refused because of its coupon, and nothing was booked. One that is used or over isn't sent again:
    /// the price reads in full, and paying that is a new choice.
    func couponRefused(_ error: SchedulingError) -> Bool {
        guard coupon.applied != nil else { return false }
        if case .notFound = error {
            // The coupon may be what is gone: the next try goes without it, and says if the page is.
            coupon = .refused(message: Self.notTaken("We can't find it any more."))
            return true
        }
        guard let code = error.code, code == "ALREADY_REDEEMED" || code.hasPrefix("COUPON_") else { return false }
        let words = error.userMessage
        if code == "COUPON_IN_USE" {
            coupon = .inUse(message: words ?? "This coupon is being used in another checkout right now.")
        } else if code == "COUPON_UNAVAILABLE" {
            coupon = .unread(message: words ?? Self.couponUnread)
        } else {
            coupon = .refused(message: Self.notTaken(words ?? "It can't be used on this booking."))
        }
        return true
    }

    /// A booking that is paid now was made with the coupon and for the price on this screen. This time may have been
    /// booked before, at another price: that booking is paid from My bookings, which shows what it costs.
    func bookedAsShown(_ booking: PublicBookingDTO) -> Bool {
        guard let booked = booking.policySnapshot?.dictValue else { return coupon.applied == nil }
        let used = booked["coupon"]?.dictValue
        guard let shown = coupon.applied else { return used == nil }
        return used?["redemption_id"]?.stringValue == shown.offerRedemptionId
            && booked["total_cents"]?.numberValue == Double(shown.netCents)
    }
}

/// On a booking's review, by what it costs: how its coupon stands when it isn't taken off. Draws nothing otherwise.
@MainActor
struct ReviewCouponNote: View {
    let viewModel: InviteeReviewConfirmViewModel

    var body: some View {
        switch viewModel.coupon {
        case .absent, .applied:
            EmptyView()
        case .checking:
            ConfirmBanner(tone: .info, icon: .ticket, title: "Checking your coupon…")
                .accessibilityIdentifier("bookingCoupon.checking")
        case let .unread(message):
            waiting(title: message, message: "The price above is without it.")
        case let .inUse(message):
            // Closing the booking drops the coupon; the offer and its link bring it along again, the business's page doesn't.
            waiting(
                title: message,
                message: "If you already booked, it's in My bookings. "
                    + "To book without the coupon, close this and book from the business's page."
            )
        case let .refused(message):
            ConfirmBanner(tone: .warning, icon: .ticket, title: message)
                .accessibilityIdentifier("bookingCoupon.note")
        }
    }

    private func waiting(title: String, message: String) -> some View {
        ConfirmBanner(tone: .warning, icon: .ticket, title: title, message: message, linkLabel: "Try again") {
            viewModel.checkCoupon()
        }
        .accessibilityIdentifier("bookingCoupon.unread")
    }
}
