//
//  CustomerHubBeside.swift
//  Pantopus
//
//  "Orders, bookings & rewards" on a big screen: what a row of its Active and Receipts segments opens stands beside the
//  list. A pickup order's pass, a request, an invoice, a booking and a quote's conversation do; a plan opens in the Plans
//  tab and packages are a list of their own, as before. Phones, the closed Duo and narrow windows push, or change tab.
//

import SwiftUI

/// What a row opens beside the list.
enum CustomerHubOpening {
    case order(id: String)
    case request(id: String)
    case invoice(id: String)
    case booking(id: String)
    /// A quote, in its conversation.
    case quote(roomId: String)
}

/// What each row opened. A bill just paid leaves the rows, and its page stays open.
@MainActor
final class CustomerHubOpenings {
    private var byRow: [String: CustomerHubOpening] = [:]

    func opening(ofRow id: String, in viewModel: CustomerHubViewModel) -> CustomerHubOpening? {
        guard let found = viewModel.opening(ofRow: id) else { return byRow[id] }
        byRow[id] = found
        return found
    }
}

extension CustomerHubViewModel {
    /// Nil for a row that opens elsewhere, or nothing.
    func opening(ofRow id: String) -> CustomerHubOpening? {
        if let order = Self.rest(of: id, after: "customerHub.pickup.") { return .order(id: order) }
        if let request = Self.rest(of: id, after: "customerHub.dispatch.") { return .request(id: request) }
        guard let key = Self.rest(of: id, after: "customerHub.row."),
              let item = items.first(where: { $0.key == key }) ?? comingUp.first(where: { $0.key == key })
        else { return nil }
        if item.kind == "booking" { return .booking(id: item.itemId) }
        guard let link = item.deepLink else { return nil }
        if let invoice = Self.rest(of: link, after: "/app/invoice/") { return .invoice(id: invoice) }
        return Self.rest(of: link, after: "/app/chat/").map { .quote(roomId: $0) }
    }

    private static func rest(of text: String, after prefix: String) -> String? {
        text.hasPrefix(prefix) && text.count > prefix.count ? String(text.dropFirst(prefix.count)) : nil
    }
}

extension ListOfRowsView where DataSource == CustomerHubViewModel {
    /// Where there is no root to ask for its screens, the list stays as it is.
    func opensItsItems(
        of viewModel: CustomerHubViewModel,
        beside openBeside: OpenBeside?,
        keeping openings: CustomerHubOpenings
    ) -> Self {
        guard let openBeside else { return self }
        return opensBeside { row in
            guard let opening = openings.opening(ofRow: row.id, in: viewModel) else { return nil }
            let screen: AnyView? = switch opening {
            case let .order(id): openBeside(HubRoute.order(id: id))
            case let .request(id): openBeside(HubRoute.dispatchDetail(id: id, businessId: nil))
            case let .invoice(id): openBeside(HubRoute.invoiceDetail(invoiceId: id))
            case let .booking(id): AnyView(CustomerBookingBeside(bookingId: id, viewModel: viewModel).id(id))
            case let .quote(roomId): AnyView(CustomerQuoteBeside(roomId: roomId, openBeside: openBeside).id(roomId))
            }
            return screen.map { AnyView($0.modifier(MovesItsRow(viewModel: viewModel))) }
        }
    }
}

/// Paid, accepted or picked up in the opened item: its row follows, and the item stays open. Only then are the rows read
/// again: that starts over from the first page, so going from one item to the next leaves the list where it is. (A request
/// and a booking tell the list themselves.)
private struct MovesItsRow: ViewModifier {
    let viewModel: CustomerHubViewModel
    @Environment(\.besideList) private var besideList

    func body(content: Content) -> some View {
        content
            .onMoneyChanged { besideList?.itemChanged() }
            .onReceive(NotificationCenter.default.publisher(for: .quoteCardChanged)) { _ in besideList?.itemChanged() }
            .onReceive(NotificationCenter.default.publisher(for: .storefrontOrdersChanged)) { _ in besideList?.itemChanged() }
            .onAppear { viewModel.itemsOpen += 1 }
            .onDisappear { viewModel.itemsOpen -= 1 }
    }
}

/// A booking's own page is behind its manage link, which is read first, as a tap does before it pushes it.
private struct CustomerBookingBeside: View {
    let bookingId: String
    let viewModel: CustomerHubViewModel
    @State private var token: String?
    @State private var problem: String?
    /// The page tells its list on its first read too, when nothing has changed yet: that one isn't passed on.
    @State private var isRead = false
    @Environment(\.besideList) private var besideList

    var body: some View {
        ZStack {
            if let token {
                SchedulingRouter.destination(for: .inviteeManageBooking(token: token), owner: .personal) {
                    viewModel.onOpenScheduling($0)
                }
                .readableColumn()
                .environment(\.besideList, afterFirstRead)
            } else if let problem {
                EmptyState(
                    icon: .alertCircle,
                    headline: "Couldn't open this booking",
                    subcopy: problem,
                    cta: EmptyState.CTA(title: "Try again") { await read() }
                )
                .centeredClearOfFold()
                .accessibilityIdentifier("customerHub.booking.error")
            } else {
                OpeningBeside()
            }
        }
        .task { if token == nil { await read() } }
    }

    private var afterFirstRead: BesideList? {
        besideList.map { list in
            BesideList(close: list.close) {
                if isRead { list.itemChanged() } else { isRead = true }
            }
        }
    }

    private func read() async {
        problem = nil
        do {
            token = try await viewModel.manageToken(ofBooking: bookingId)
        } catch {
            guard !Task.isCancelled else { return }
            problem = CustomerHubViewModel.bookingProblem(error)
        }
    }
}

/// A quote's conversation, found as a chat link finds it: with the person's or the business's name, Report and Block.
private struct CustomerQuoteBeside: View {
    let roomId: String
    let openBeside: OpenBeside
    @State private var conversation: InboxConversationDestination?
    @Environment(AuthManager.self) private var auth

    var body: some View {
        ZStack {
            if let conversation {
                openBeside(HubRoute.chatConversation(conversation))
                    .environment(\.chatConversationShowsBack, false)
                    .leavesWithItsSubTab()
            } else {
                OpeningBeside()
            }
        }
        .task {
            guard conversation == nil, case let .signedIn(user) = auth.state else { return }
            conversation = await InboxTabRoot.linkedConversation(roomId: roomId, viewerId: user.id)
        }
    }
}

private struct OpeningBeside: View {
    var body: some View {
        VStack(spacing: Spacing.s3) {
            Shimmer(height: 52, cornerRadius: Radii.lg)
            Shimmer(height: 148, cornerRadius: Radii.lg)
            Shimmer(height: 72, cornerRadius: Radii.lg)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s4)
        .readableColumn()
        .accessibilityIdentifier("customerHub.opening")
    }
}
