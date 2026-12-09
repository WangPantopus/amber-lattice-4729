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
}

struct ServiceBookingFlow: View {
    let service: BusinessServiceBooking
    let onClose: @MainActor () -> Void

    @State private var path: [SchedulingRoute] = []

    var body: some View {
        NavigationStack(path: $path) {
            screen(.inviteeSlotPicker(
                slug: service.pageSlug,
                eventTypeSlug: service.eventTypeSlug,
                tz: TimeZone.current.identifier,
                oneOffToken: nil
            ))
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
