//
//  ServiceBookingFlow.swift
//  Pantopus
//
//  "Book" on a business's service (business Wave C, behind
//  `public_scheduling`): the existing pick-a-time, details, review and
//  confirmed screens, over the business's page. Leaving the confirmed screen
//  goes back to the page, never to the form that was just sent.
//

import SwiftUI

/// A service a time can be picked for.
public struct BusinessServiceBooking: Sendable, Hashable, Identifiable {
    public let pageSlug: String
    public let eventTypeSlug: String
    /// What is paid, in the server's words.
    public let payText: String?

    public var id: String {
        "\(pageSlug)/\(eventTypeSlug)"
    }

    /// Nil unless the server says where to pick a time, and online booking is in this build. While the app takes no
    /// money for bookings (`paidEnabled`), a service that asks for some isn't booked here: nobody holds a time they
    /// can't pay for.
    init?(_ item: BusinessCatalogItemDTO) {
        guard LaunchFeatures.publicScheduling, item.bookUrl != nil,
              SchedulingFeatureFlags.paidEnabled || item.booking?.takesMoney != true,
              let page = item.booking?.pageSlug, !page.isEmpty,
              let event = item.booking?.eventTypeSlug, !event.isEmpty else { return nil }
        pageSlug = page
        eventTypeSlug = event
        payText = item.booking?.payText
    }

    /// A service named by its slugs (a local offer's order target, Wave E).
    init(pageSlug: String, eventTypeSlug: String, payText: String?) {
        self.pageSlug = pageSlug
        self.eventTypeSlug = eventTypeSlug
        self.payText = payText
    }
}

/// Where picking a time starts on a business's page: one service's times, or the business's booking page (the dock's
/// "Book"). From a link, also a link made for one booking, and a booking already made.
enum ServiceBookingStart: Hashable, Identifiable {
    case service(BusinessServiceBooking)
    case page(slug: String)
    case once(token: String)
    case booked(token: String)

    var id: String {
        switch self {
        case let .service(service): "service/\(service.id)"
        case let .page(slug): "page/\(slug)"
        case let .once(token): "once/\(token)"
        case let .booked(token): "booked/\(token)"
        }
    }

    /// Nothing is being booked: the first screen is closed, not cancelled.
    fileprivate var isBooked: Bool {
        if case .booked = self { return true }
        return false
    }

    fileprivate var route: SchedulingRoute {
        switch self {
        case let .service(service):
            .inviteeSlotPicker(
                slug: service.pageSlug,
                eventTypeSlug: service.eventTypeSlug,
                tz: TimeZone.current.identifier,
                oneOffToken: nil
            )
        case let .page(slug):
            .inviteeLanding(slug: slug)
        case let .once(token):
            // Its address is `/book/o/<token>`: "o" stands where a page's name does, and the token where the service's is.
            .inviteeSlotPicker(
                slug: OneOffBooking.slug,
                eventTypeSlug: token,
                tz: TimeZone.current.identifier,
                oneOffToken: token
            )
        case let .booked(token):
            .inviteeManageBooking(token: token)
        }
    }
}

/// A link made for one booking (`/book/o/<token>`). It goes through the same screens and the same booking call as a
/// page's service, with the token in the service's place; only what it offers is read from the link itself.
enum OneOffBooking {
    static let slug = "o"
}

struct ServiceBookingFlow: View {
    let start: ServiceBookingStart
    let onClose: @MainActor () -> Void

    @State private var path: [SchedulingRoute] = []

    var body: some View {
        NavigationStack(path: $path) {
            screen(start.route)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button(start.isBooked ? "Close" : "Cancel", action: onClose)
                            .accessibilityIdentifier("serviceBooking.cancel")
                    }
                }
                // Its first page's own key: the pages opened over it, the chat with the business too, go back with theirs.
                .closesOnEscape(start.isBooked ? "Close" : "Cancel", perform: onClose)
                .navigationDestination(for: SchedulingRoute.self) { screen($0) }
        }
        .environment(\.leavesServiceBooking, LeavesServiceBooking(close: onClose))
        // A cover over a page that may be open beside a list: its screens aren't, so they keep their Back and title.
        .notBesideList()
        .onChange(of: path) { old, new in
            // Done on the confirmed screen: the booking is made, so the whole flow closes.
            if new.isEmpty, case .inviteeConfirmed? = old.last { onClose() }
        }
        .accessibilityIdentifier("serviceBooking")
    }

    /// Each screen keeps the reading column on a big screen, as a tab's pushed screens do: this cover has its own stack,
    /// and padding from outside a stack doesn't reach the screens in it. Phones are unchanged.
    private func screen(_ route: SchedulingRoute) -> some View {
        SchedulingRouter.destination(for: route, owner: .personal) { next in
            if case .inviteeConfirmed = next {
                path = [next]
            } else {
                path.append(next)
            }
        }
        .readableColumn()
    }
}
