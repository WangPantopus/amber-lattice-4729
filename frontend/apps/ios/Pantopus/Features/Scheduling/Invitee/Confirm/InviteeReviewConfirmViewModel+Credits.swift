//
//  InviteeReviewConfirmViewModel+Credits.swift
//  Pantopus
//
//  A session of a package the customer already bought, in place of paying: offered on the review of a service that asks
//  for money when one of their packages with this owner covers it. The server takes the session as it makes the
//  booking, and refuses one that is used up meanwhile, so it never charges and never books twice.
//

import Foundation

extension InviteeReviewConfirmViewModel {
    /// What the server says when a session can't be used after all.
    static let creditRefusals: Set<String> = [
        "CREDIT_NOT_FOUND", "CREDIT_WRONG_OWNER", "CREDIT_WRONG_EVENT_TYPE", "CREDIT_EXPIRED", "NO_CREDIT_REMAINING",
        "PAYMENT_NOT_CONFIRMED", "REDEEM_CONFLICT", "CREDIT_WITH_COUPON", "CREDIT_NOT_NEEDED", "SIGNIN_FOR_CREDIT"
    ]

    /// "Use 1 of your 3 sessions", once a package that covers this is known.
    var creditTitle: String? {
        guard let left = credit?.remainingSessions, left > 0 else { return nil }
        return left == 1 ? "Use your last session" : "Use 1 of your \(left) sessions"
    }

    /// Whether a package could pay for this. Not for a service that costs nothing, signed out, or with a coupon
    /// attached (the server takes one or the other).
    var mayHaveCredits: Bool {
        guard attempt.current, attempt.signedIn, !otherRecipient, let event = eventType else { return false }
        // What it costs counts, not only what is paid now: a service paid after the visit uses a session too.
        return ((event.payNowCents ?? event.priceCents ?? 0) > 0 || event.priceText != nil)
            && BookingCoupon.shared.coupon(pageSlug: slug, eventTypeSlug: eventTypeSlug) == nil
    }

    /// The person's own package for this service, or for anything this business does. The button waits for the answer, a
    /// few seconds at most; one that comes later is offered and never picked for them.
    func readCredits() async {
        let limit = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            self?.waitsForCredits = false
        }
        defer {
            limit.cancel()
            waitsForCredits = false
        }
        guard mayHaveCredits, let event = eventType,
              let answer = try? await client.request(SchedulingEndpoints.getMyPackages(), as: MyPackagesResponse.self)
        else { return }
        let isFirstRead = credit == nil
        let owner = page?.ownerId
        let usable = answer.credits.filter { credit in
            guard credit.usable == true, let package = credit.bookingPackage else { return false }
            if let only = package.eventTypeId { return only == event.id }
            return (owner != nil && package.ownerId == owner) || credit.pageSlug == slug
        }
        // One made for this very service first, then the one nearest its end.
        credit = usable.min { one, other in
            let exact = (one.bookingPackage?.eventTypeId != nil, other.bookingPackage?.eventTypeId != nil)
            if exact.0 != exact.1 { return exact.0 }
            return (one.remainingSessions ?? 0) < (other.remainingSessions ?? 0)
        }
        // Nothing was asked yet: a session they already paid for is what they expect to use. Read again, their own choice stays.
        let picks = isFirstRead ? waitsForCredits && state == .ready : usesCredit
        usesCredit = picks && credit != nil && unpaidToken == nil
    }

    /// The session couldn't be used: the server's sentence, and paying is the person's own new choice.
    func creditRefused(_ message: String?) {
        usesCredit = false
        credit = nil
        inlineBanner = InlineBanner(
            tone: .warning,
            icon: .info,
            title: "Your package can't be used for this",
            message: message ?? "You can still book it and pay now."
        )
    }
}
