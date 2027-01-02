//
//  OtherWaysPage.swift
//  Pantopus
//
//  A booking link that can't be used now, switched off or paused, where the business offers something else for the
//  service: walk in, an estimate, a call or its website. Opened again once booking is back, the same link books.
//

import SwiftUI

struct OtherWaysPage: View {
    let other: OtherWays

    @State private var visit: WalkInVisit?
    @State private var chat: BookingChat?
    @State private var isAsking = false
    @State private var problem: String?
    @Environment(\.openURL) private var openURL
    @Environment(\.leavesServiceBooking) private var leave

    var body: some View {
        ScrollView {
            // In the picker's columns: the service on the left, the rest where the times would be.
            WideColumns {
                summary.schedulingSection(.leading, order: 0)
                DiscoveryNotice(
                    icon: .calendarClock,
                    title: "No online booking right now",
                    message: "Here is what you can do instead. Bookings already made still stand."
                )
                .schedulingSection(.trailing, order: 1)
                ways.schedulingSection(.trailing, order: 2)
            }
            .wideColumnsMargins()
            .padding(.vertical, Spacing.s4)
        }
        .wideColumnsScreen()
        .sheet(item: $visit) { WalkInSheet(visit: $0) }
        .navigationDestination(item: $chat) { BookingChatScreen(chat: $0).readableColumn() }
        .accessibilityIdentifier("scheduling.otherWays")
    }

    private var summary: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(other.service)
                .pantopusTextStyle(.small)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Text("with \(other.businessName)")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .quotePanel()
    }

    private var ways: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ServiceWaysList(service: other.service, ways: other.ways, onPick: open)
                .disabled(isAsking)
            if let problem {
                Text(problem)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("scheduling.otherWays.problem")
            }
        }
        .quotePanel()
    }

    private func open(_ way: ServiceWay) {
        problem = nil
        switch way.action {
        case .book:
            // Never among them: this link can't be booked now.
            break
        case let .walkIn(places):
            visit = WalkInVisit(service: other.service, business: other.businessName, ids: places, among: other.places)
        case .estimate:
            Task { await askForEstimate() }
        case let .call(number):
            openURL(number)
        case let .website(page):
            openURL(page)
        }
    }

    /// The same conversation as on the business's page, with the words waiting unsent. Signed out, or without what it is
    /// asked with, the business's page opens at this service, after signing in where that is needed.
    private func askForEstimate() async {
        guard case .signedIn = AuthManager.shared.state, let businessId = other.businessId, let itemId = other.itemId else {
            openPage()
            return
        }
        guard !isAsking else { return }
        isAsking = true
        defer { isAsking = false }
        do {
            let answer: StartBusinessInquiryResponse = try await APIClient.shared.request(BusinessesEndpoints.startInquiry(
                businessId: businessId,
                subject: "Inquiry for @\(other.username)",
                catalogItemId: itemId,
                intent: "quote",
                source: .businessPage
            ))
            chat = BookingChat(
                personId: businessId,
                name: other.businessName,
                roomId: answer.roomId,
                firstWords: answer.draftText ?? "Hi! I’d like a quote for \(other.service)."
            )
        } catch let APIError.forbidden(message?) {
            problem = message
        } catch {
            problem = MoneyErrorBody.message(for: error, fallback: "Couldn't open the conversation. Try again.")
        }
    }

    private func openPage() {
        if let itemId = other.itemId { StorefrontOpening.want(.item(itemId), businessId: other.username) }
        leave?.close()
        DeepLinkRouter.shared.handle(path: "/b/\(other.username)")
    }
}

/// Closes the booking a screen is part of, for a page that opens under it. Nil where it is a page of its own.
struct LeavesServiceBooking: Equatable {
    let close: @MainActor () -> Void

    static func == (_: Self, _: Self) -> Bool {
        true
    }
}

extension EnvironmentValues {
    @Entry var leavesServiceBooking: LeavesServiceBooking?
}

extension DiscoverySlotPickerViewModel {
    var title: String {
        if case .otherWays = phase { return "Other ways" }
        return "Pick a time"
    }

    static func message(for error: SchedulingError) -> String {
        if case .notFound = error { return "This link isn't available" }
        return error.userMessage ?? "Something went wrong. Try again."
    }
}
