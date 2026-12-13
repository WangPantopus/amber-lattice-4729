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
/// "Book").
enum ServiceBookingStart: Hashable, Identifiable {
    case service(BusinessServiceBooking)
    case page(slug: String)

    var id: String {
        switch self {
        case let .service(service): "service/\(service.id)"
        case let .page(slug): "page/\(slug)"
        }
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
        }
    }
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
                        Button("Cancel", action: onClose)
                            .accessibilityIdentifier("serviceBooking.cancel")
                    }
                }
                .navigationDestination(for: SchedulingRoute.self) { screen($0) }
        }
        .onChange(of: path) { old, new in
            // Done on the confirmed screen: the booking is made, so the whole flow closes.
            if new.isEmpty, case .inviteeConfirmed? = old.last { onClose() }
        }
        .accessibilityIdentifier("serviceBooking")
    }

    private func screen(_ route: SchedulingRoute) -> some View {
        SchedulingRouter.destination(for: route, owner: .personal) { next in
            if case .inviteeConfirmed = next {
                path = [next]
            } else {
                path.append(next)
            }
        }
    }
}
