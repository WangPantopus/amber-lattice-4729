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

    /// A booking made with a coupon and not paid, which keeps the time and the coupon.
    @MainActor
    struct Unpaid {
        /// The server's name for that hold; nil when a payment was tried, or the name never came: it isn't let go from here.
        let version: String?
        /// The sign-in it was booked with: nobody who signs in later lets go of it, or is told of it.
        fileprivate let session = AuthManager.shared.requestSessionGeneration

        fileprivate var isTheirs: Bool {
            session == AuthManager.shared.requestSessionGeneration
        }
    }

    private var unpaid: [Attached.ID: Unpaid] = [:]
    /// "Check your booking", while it is up.
    @ObservationIgnored private weak var told: UIAlertController?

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
            Task { @MainActor in
                BookingCoupon.shared.clear(coupon)
                await BookingCoupon.shared.letGo(coupon)
            }
        }
    }

    /// The booking `coupon` came with has closed; another window's booking keeps its own, of the same offer too.
    func clear(_ coupon: Attached?) {
        attached.removeAll { $0.id == coupon?.id }
    }

    /// Signed out in the middle of one: the next person's booking takes no coupon of theirs.
    func signedOut() {
        attached = []
        unpaid = [:]
        told?.dismiss(animated: false)
    }

    /// The booking this service's coupon went with isn't paid.
    func booked(pageSlug: String, eventTypeSlug: String, unpaid booking: Unpaid) {
        guard let coupon = coupon(pageSlug: pageSlug, eventTypeSlug: eventTypeSlug) else { return }
        unpaid[coupon.id] = booking
    }

    /// Its payment starts: from now on it may be paid, so leaving no longer lets go of it and only tells where it is.
    /// Answers how it stood.
    func startPaying(pageSlug: String, eventTypeSlug: String) -> Unpaid? {
        guard let coupon = coupon(pageSlug: pageSlug, eventTypeSlug: eventTypeSlug) else { return nil }
        return unpaid.updateValue(Unpaid(version: nil), forKey: coupon.id)
    }

    /// It is paid, or its time was let go: leaving has nothing left to do or to say.
    func settled(pageSlug: String, eventTypeSlug: String) {
        guard let coupon = coupon(pageSlug: pageSlug, eventTypeSlug: eventTypeSlug) else { return }
        unpaid[coupon.id] = nil
    }

    /// They left the checkout unpaid: the booking is let go, and with it the time and the coupon. Asked once; when that
    /// didn't work, or mustn't be asked, they are told where the booking is.
    func letGo(_ coupon: Attached?) async {
        guard let coupon, let booking = unpaid.removeValue(forKey: coupon.id), booking.isTheirs else { return }
        if let version = booking.version {
            let call = MailOffersEndpoints.release(deliveryId: coupon.deliveryId, version: version) {
                guard booking.isTheirs else { throw CancellationError() }
            }
            // Its own task: the screen that waits for it may close meanwhile.
            let answer = Task { try await APIClient.shared.request(call, as: OfferReleaseResponse.self) }
            if await (try? answer.value) != nil { return }
        }
        Task { await sayItIsStillThere(booking) }
    }

    /// Over whatever is on screen: the checkout may be closed by now.
    private func sayItIsStillThere(_ booking: Unpaid) async {
        // Not on a checkout that is still sliding away.
        try? await Task.sleep(for: .milliseconds(600))
        guard booking.isTheirs, var top = AppScenes.currentWindow?.rootViewController else { return }
        while let next = top.presentedViewController, !next.isBeingDismissed {
            top = next
        }
        let alert = UIAlertController(
            title: "Check your booking",
            message: "It may still hold your time and your coupon. You can see it, finish paying or cancel it in My bookings.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "Not now", style: .cancel))
        alert.addAction(UIAlertAction(title: "My bookings", style: .default) { _ in
            DeepLinkRouter.shared.handle(path: "/scheduling/my-bookings")
        })
        told = alert
        top.present(alert, animated: true)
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
