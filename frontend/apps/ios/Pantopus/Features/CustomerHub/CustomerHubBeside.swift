//
//  CustomerHubBeside.swift
//  Pantopus
//
//  "Orders, bookings & rewards" on a big screen: what a row of its Active and Receipts segments opens stands beside the
//  list. A pickup order's pass, a request, an invoice, a booking and a quote's conversation do (its business's page while
//  it has none); a plan opens in the Plans tab and packages are a list of their own, as before. Phones, the closed Duo and
//  narrow windows push, or change tab.
//

import SwiftUI

extension Notification.Name {
    /// A booking or a request changed on its page beside a list of the hub. (A bill, a quote and an order say so
    /// themselves.)
    static let customerHubItemChanged = Notification.Name("app.pantopus.customerHub.itemChanged")
}

extension View {
    /// Something of the hub's was paid, answered, moved, cancelled or picked up: a list's rows may be old.
    func onCustomerHubChanged(_ follow: @escaping @MainActor () -> Void) -> some View {
        onMoneyChanged { follow() }
            .onReceive(NotificationCenter.default.publisher(for: .quoteCardChanged)) { _ in follow() }
            .onReceive(NotificationCenter.default.publisher(for: .storefrontOrdersChanged)) { _ in follow() }
            .onReceive(NotificationCenter.default.publisher(for: .customerHubItemChanged)) { _ in follow() }
    }

    /// For a business's page beside a list of the hub: a booking made there is heard by the hub's lists.
    func tellsHubOfBookings() -> some View {
        onReceive(NotificationCenter.default.publisher(for: .bookingsChanged)) { _ in
            NotificationCenter.default.post(name: .customerHubItemChanged, object: nil)
        }
    }
}

/// What a row opens beside the list.
enum CustomerHubOpening {
    case order(id: String)
    case request(id: String)
    case invoice(id: String)
    case booking(id: String)
    /// A quote, in its conversation.
    case quote(roomId: String)
    /// A quote without a conversation: its business's page.
    case business(username: String)

    /// The button that opens it from the note beside the list.
    var openWords: String {
        switch self {
        case .order: "Follow this order"
        case .request: "Open request"
        case .invoice: "Open invoice"
        case .booking: "Open booking"
        case .quote: "Open quote"
        case .business: "Open business"
        }
    }

    /// Its amount is what is asked for: a booking's row has the whole price, of which only a part may be due.
    var isBill: Bool {
        switch self {
        case .invoice, .quote, .business: true
        case .order, .request, .booking: false
        }
    }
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
    /// Beside Active while nothing is open: what waits first, in its row's words, with a button that does what a tap on the
    /// row does. Nil in Receipts, where nothing waits.
    func besideNote(open: @escaping @MainActor (RowModel) -> Void) -> BesideListNote? {
        guard let (row, hasTime) = nextUp, case let .typeIcon(icon, _, _) = row.leading,
              case let .amountWithChip(amount, status, _, _) = row.trailing
        else { return nil }
        let opening = opening(ofRow: row.id)
        let lines = [row.title, row.subtitle, row.body, opening?.isBill == true ? amount : nil]
        // A row that opens nothing beside the list is a package's, a plan's or what is owed for one.
        let elsewhere = row.id.hasPrefix("customerHub.row.package:") ? "Open packages" : "Open plan"
        return BesideListNote(
            icon: icon,
            title: hasTime ? "Up next" : status.isEmpty ? nil : status,
            line: lines.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "\n"),
            action: BesideListNote.Action(title: opening?.openWords ?? elsewhere, identifier: "customerHub.openNext") { open(row) },
            identifier: "customerHub.besideNote"
        )
    }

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
        if let room = Self.rest(of: link, after: "/app/chat/") { return .quote(roomId: room) }
        return Self.rest(of: link, after: "/b/").map { .business(username: $0) }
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
        return opensBeside(icon: .receiptText) { row in
            guard let opening = openings.opening(ofRow: row.id, in: viewModel) else { return nil }
            let screen: AnyView? = switch opening {
            case let .order(id): openBeside(HubRoute.order(id: id))
            case let .request(id): openBeside(HubRoute.dispatchDetail(id: id, businessId: nil))
            case let .invoice(id): openBeside(HubRoute.invoiceDetail(invoiceId: id))
            case let .booking(id): AnyView(CustomerBookingBeside(bookingId: id, viewModel: viewModel).id(id))
            case let .quote(roomId): AnyView(CustomerQuoteBeside(roomId: roomId, openBeside: openBeside).id(roomId))
            case let .business(username):
                openBeside(HubRoute.businessProfile(businessId: username)).map { AnyView($0.tellsHubOfBookings()) }
            }
            // The same bill or booking can be open in Active and in Receipts.
            let isMadeAnew = switch opening {
            case .invoice, .booking: true
            case .order, .request, .quote, .business: false
            }
            return screen.map { AnyView($0.modifier(MovesItsRow(viewModel: viewModel, isMadeAnew: isMadeAnew))) }
        }
        .besideNote { open in viewModel.besideNote(open: open) }
    }
}

/// Paid, accepted or picked up in the opened item, or elsewhere in the hub: the rows follow, and the item stays open. Only
/// then are they read again (and when a quote's card is first drawn, which says so too): that starts over from the first
/// page, so going from one item to the next leaves the list where it is.
private struct MovesItsRow: ViewModifier {
    let viewModel: CustomerHubViewModel
    /// Reads itself again when its segment shows again after something changed in another one: the same bill, paid there.
    let isMadeAnew: Bool
    @State private var isOld = false
    @State private var copy = 0
    @Environment(\.besideList) private var besideList
    @Environment(\.isHiddenSubTab) private var isHidden

    func body(content: Content) -> some View {
        content
            .id(copy)
            // A booking and a request tell their own list only: the hub's others hear it too.
            .environment(\.besideList, besideList.map { list in
                BesideList(close: list.close) {
                    NotificationCenter.default.post(name: .customerHubItemChanged, object: nil)
                }
            })
            .onCustomerHubChanged {
                besideList?.itemChanged()
                if isMadeAnew, isHidden { isOld = true }
            }
            .onChange(of: isHidden) { _, hidden in
                guard !hidden, isOld else { return }
                isOld = false
                copy += 1
            }
            .onAppear { viewModel.itemsOpen += 1 }
            .onDisappear { viewModel.itemsOpen -= 1 }
    }
}

extension CustomerHubViewModel {
    func manageToken(ofBooking id: String) async throws -> String {
        try await api.request(ServiceBookingEndpoints.manageMine(bookingId: id), as: MyBookingManageResponse.self).manageToken
    }

    static func bookingProblem(_ error: any Error) -> String {
        MoneyErrorBody.message(for: error, fallback: "Couldn't open this booking. Try again.")
    }

    /// Whether the booking's row still says what its page has just read: not one moved, paid or cancelled on the web since.
    func rowSays(_ page: ManageBookingResponse) -> Bool {
        let key = "booking:\(page.booking.id)"
        guard let row = items.first(where: { $0.key == key }) ?? comingUp.first(where: { $0.key == key }) else { return true }
        if let shown = row.startsAt.flatMap(SchedulingTime.parseUTC),
           let now = page.booking.startAt.flatMap(SchedulingTime.parseUTC), shown != now { return false }
        let waitsToBePaid = page.money?.payNow != nil
        return switch row.status {
        case "to_pay": waitsToBePaid
        case "requested": page.booking.status == "pending" && !waitsToBePaid
        // A new time is suggested: the page doesn't say so.
        case "new_time": ["pending", "confirmed"].contains(page.booking.status)
        default: row.status == page.booking.status
        }
    }
}

/// A booking's own page is behind its manage link, which is read first, as a tap does before it pushes it.
private struct CustomerBookingBeside: View {
    let bookingId: String
    let viewModel: CustomerHubViewModel
    @State private var page: InviteeManageBookingViewModel?
    @State private var problem: String?
    /// The page tells its list on its first read too, when nothing was done yet: passed on only when the row is older.
    @State private var isRead = false
    @Environment(\.besideList) private var besideList

    var body: some View {
        ZStack {
            if let page {
                InviteeManageBookingView(viewModel: page)
                    .readableColumn()
                    .environment(\.besideList, afterFirstRead(of: page))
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
        .task { if page == nil { await read() } }
    }

    private func afterFirstRead(of page: InviteeManageBookingViewModel) -> BesideList? {
        besideList.map { list in
            BesideList(close: list.close) {
                let rowIsOlder = page.response.map { !viewModel.rowSays($0) } ?? false
                if isRead || rowIsOlder { list.itemChanged() }
                isRead = true
            }
        }
    }

    private func read() async {
        problem = nil
        do {
            page = try await InviteeManageBookingViewModel(
                token: viewModel.manageToken(ofBooking: bookingId),
                push: viewModel.onOpenScheduling,
                client: SchedulingClient.shared
            )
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
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Opening")
        .accessibilityIdentifier("customerHub.opening")
    }
}
