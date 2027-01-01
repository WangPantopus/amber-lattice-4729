//
//  CheckoutLinks.swift
//  Pantopus
//
//  The web's `/pay/*`, `/book/*`, `/booking/*` and `/claim-receipt` pages, opened in the app: a payment link, a
//  business's counter, its booking page or one service's times, a link made for one booking, a booking someone made, and
//  saving a receipt paid without an account. They come from a tapped link, a scanned QR or a button in the app, and open
//  over whatever is on screen, a sheet included.
//

import SwiftUI
import UIKit

@MainActor
enum CheckoutLinks {
    /// Opens `url` in the app when it is one of our own checkout links. False for any other address, which is then the
    /// caller's to open. `onClosed` runs once the person is back on the screen below, which stays in place under it.
    @discardableResult
    static func open(_ url: URL, onClosed: (@MainActor () -> Void)? = nil) -> Bool {
        guard isOurs(url) else { return false }
        let destination = DeepLinkRouter.shared.resolve(url: url)
        guard isCheckout(destination), destination.isAvailableAtLaunch else { return false }
        present(destination, onClosed: onClosed)
        return true
    }

    static func isCheckout(_ destination: DeepLinkRouter.Destination) -> Bool {
        switch destination {
        case .payLink, .counterPay, .bookPage, .bookService, .bookOnce, .manageBooking, .claimReceipt: true
        default: false
        }
    }

    /// For a screen's `openURL`: our checkout links open here, anything else in the browser as before.
    static var openURL: OpenURLAction {
        OpenURLAction { open($0) ? .handled : .systemAction }
    }

    /// Opens over the window `sceneID` (`\.appSceneID`), or the one in use, and stays there.
    static func present(
        _ destination: DeepLinkRouter.Destination,
        in sceneID: String? = nil,
        onClosed: (@MainActor () -> Void)? = nil
    ) {
        let checkout = CheckoutWindow.shared.checkout(in: sceneID)
        let shown = Shown()
        let close: @MainActor () -> Void = { [weak checkout] in
            if let controller = shown.controller { checkout?.close(controller) }
            shown.releaseCoupon()
            onClosed?()
        }
        guard let screen = screen(for: destination, shown: shown, onClose: close) else { return }
        // A payment is never swiped away half done; each of these has its own Close.
        let controller = UIHostingController(
            rootView: screen.dismissesKeyboardOnTapOutside().environment(\.appSceneID, checkout?.sceneID)
        )
        shown.controller = controller
        if checkout?.show(controller, leave: close) != true { close() }
    }

    /// The screen a Close belongs to, and the coupon riding along with its booking.
    @MainActor
    private final class Shown {
        weak var controller: UIViewController?
        var coupon: BookingCoupon.Attached?

        /// The booking closed, by its own Close or to make way for a tapped notification: the coupon stops riding along,
        /// and one a checkout still holds is let go. A used one stays used; the server knows which.
        func releaseCoupon() {
            guard let coupon else { return }
            self.coupon = nil
            BookingCoupon.shared.clear(coupon)
            Task {
                _ = try? await APIClient.shared.request(
                    MailOffersEndpoints.release(deliveryId: coupon.deliveryId),
                    as: OfferReleaseResponse.self
                )
            }
        }
    }

    /// The same page on the web, for a link into a feature this build doesn't have. From inside the app the system opens
    /// our own address in the browser.
    static func openOnWeb(_ destination: DeepLinkRouter.Destination) {
        let path: [String]
        var query: [URLQueryItem] = []
        switch destination {
        case let .bookPage(slug): path = ["book", slug]
        case let .bookService(slug, service, _, time):
            path = ["book", slug, service]
            if case let .slot(start, minutes?, hostID) = time {
                let format = ISO8601DateFormatter()
                format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
                query = [
                    URLQueryItem(name: "opening", value: format.string(from: start)),
                    URLQueryItem(name: "minutes", value: String(minutes))
                ]
                if let hostID { query.append(URLQueryItem(name: "host", value: hostID)) }
            } else if case let .slot(start, nil, hostID) = time {
                guard hostID == nil else { return }
                query = [URLQueryItem(name: "slot", value: start.formatted(.iso8601))]
            } else if case let .day(day) = time {
                query = [URLQueryItem(name: "preferredDay", value: day)]
            }
        case let .bookOnce(token): path = ["book", "o", token]
        case let .manageBooking(token): path = ["booking", token]
        default: return
        }
        guard let origin = URL(string: InviteLinks.siteURLString) else { return }
        let page = path.reduce(origin) { $0.appending(path: $1) }
        UIApplication.shared.open(query.isEmpty ? page : page.appending(queryItems: query))
    }

    // MARK: - The screens

    private static func screen(
        for destination: DeepLinkRouter.Destination,
        shown: Shown,
        onClose: @escaping @MainActor () -> Void
    ) -> AnyView? {
        switch destination {
        case let .payLink(token, coupon, stopsEmails):
            return AnyView(PayLinkCheckoutView(token: token, coupon: coupon, stopsEmails: stopsEmails, onClose: onClose))
        case let .counterPay(username, coupon):
            return AnyView(CounterPayDoor(username: username, coupon: coupon, onClose: onClose))
        case let .bookPage(slug):
            return AnyView(ServiceBookingFlow(start: .page(slug: slug), onClose: onClose))
        case let .bookService(slug, service, coupon, time):
            if case let .slot(start, minutes, hostID) = time {
                BookingSlotAsk.want(start, slug: slug, eventTypeSlug: service, minutes: minutes, hostID: hostID)
            } else if case let .day(day) = time {
                BookingSlotAsk.prefer(day, slug: slug, eventTypeSlug: service)
            }
            shown.coupon = coupon.map { coupon in
                BookingCoupon.shared.attach(BookingCoupon.Attached(
                    pageSlug: slug,
                    eventTypeSlug: service,
                    redemptionId: coupon.redemptionId,
                    deliveryId: coupon.deliveryId,
                    label: "Coupon"
                ))
            }
            let start = ServiceBookingStart.service(BusinessServiceBooking(pageSlug: slug, eventTypeSlug: service, payText: nil))
            return AnyView(ServiceBookingFlow(start: start, onClose: onClose))
        case let .bookOnce(token):
            return AnyView(ServiceBookingFlow(start: .once(token: token), onClose: onClose))
        case let .manageBooking(token):
            return AnyView(ServiceBookingFlow(start: .booked(token: token), onClose: onClose))
        case let .claimReceipt(token):
            return AnyView(ClaimReceiptView(token: token, onClose: onClose))
        default:
            return nil
        }
    }

    /// One of our own addresses: the app's scheme, pantopus.com, or this build's web site.
    static func isOurs(_ url: URL) -> Bool {
        if url.scheme?.lowercased() == "pantopus" { return true }
        guard ExternalLink.isWeb(url), let host = url.host?.lowercased() else { return false }
        let bare = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
        return ["pantopus.com", "pantopus.app", "staging.pantopus.com"].contains(bare)
            || host == URL(string: InviteLinks.siteURLString)?.host?.lowercased()
    }
}

/// The counter from its link, which names the business by its username: who it is comes first.
@MainActor
struct CounterPayDoor: View {
    let username: String
    let coupon: DeepLinkRouter.LinkCoupon?
    let onClose: @MainActor () -> Void
    @State private var target: CounterPayTarget?
    /// The counter as it was just read, so the sheet needn't read it again.
    @State private var page: CounterPageResponse?
    @State private var problem: String?

    var body: some View {
        if let target {
            CounterPaySheet(target: target, page: page, onClose: onClose) { PaymentProblemChat.open($0) }
        } else {
            NavigationStack {
                Group {
                    if let problem {
                        EmptyState(
                            icon: .store,
                            headline: "Couldn't open this counter",
                            subcopy: problem,
                            cta: EmptyState.CTA(title: "Try again") { await read() }
                        )
                        .centeredClearOfFold()
                        .background(Theme.Color.appBg)
                        // Inside the stack, where it reaches the page: Cancel stays in the window's corner.
                        .readableColumn()
                    } else {
                        PayingPage(hasTwoSides: true) { CounterPayLoading() }
                    }
                }
                .navigationTitle("Pay")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { onClose() }
                            .accessibilityIdentifier("counterPay.close")
                    }
                }
            }
            .task { await read() }
        }
    }

    private func read() async {
        problem = nil
        do {
            let page: CounterPageResponse = try await APIClient.shared.request(MailOffersEndpoints.counterPage(username: username))
            guard let business = page.business else {
                problem = "This business isn't on Pantopus."
                return
            }
            self.page = page
            target = CounterPayTarget(
                businessId: business.id,
                businessName: business.name,
                username: business.username ?? username,
                coupon: coupon.map {
                    CounterPayTarget.Coupon(
                        deliveryId: $0.deliveryId,
                        redemptionId: $0.redemptionId,
                        label: nil,
                        minPurchaseCents: 0
                    )
                }
            )
        } catch {
            if case .notFound? = error as? APIError {
                problem = "This business isn't on Pantopus."
            } else {
                problem = MoneyErrorBody.message(for: error, fallback: "Check your connection and try again.")
            }
        }
    }
}

/// "Something's wrong with this payment": the business's chat, with the payment's reference already written.
@MainActor
enum PaymentProblemChat {
    static func open(_ problem: PaidScreenDTO.Problem) {
        guard let businessId = problem.businessUserId else { return }
        Task {
            do {
                let answer = try await APIClient.shared.request(
                    BusinessesEndpoints.startInquiry(businessId: businessId, subject: "About a payment"),
                    as: StartBusinessInquiryResponse.self
                )
                if let words = problem.prefill { ChatComposerStart.request(words, for: answer.roomId, or: businessId) }
                DeepLinkRouter.shared.handle(path: "/chat/\(answer.roomId)")
            } catch {
                sayItDidNotOpen(
                    MoneyErrorBody.message(for: error, fallback: "Check your connection and try again."),
                    problem: problem
                )
            }
        }
    }

    /// The receipt is closed by now, so this is said over whatever is on screen.
    private static func sayItDidNotOpen(_ message: String, problem: PaidScreenDTO.Problem) {
        guard var top = AppScenes.currentWindow?.rootViewController else { return }
        while let next = top.presentedViewController, !next.isBeingDismissed {
            top = next
        }
        let alert = UIAlertController(title: "Couldn't open the chat", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Not now", style: .cancel))
        alert.addAction(UIAlertAction(title: "Try again", style: .default) { _ in open(problem) })
        top.present(alert, animated: true)
    }
}
