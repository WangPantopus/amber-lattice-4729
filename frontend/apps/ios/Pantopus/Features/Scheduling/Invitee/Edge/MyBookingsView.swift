//
//  MyBookingsView.swift
//  Pantopus
//
//  D11 My Bookings — customer (Stream I7). The signed-in user's bookings in one
//  place: an Upcoming / Past segmented control over time-bucketed groups, each
//  row carrying the host pillar, the local time and an honest status pill.
//  Loading skeleton / empty / loaded / error states, wrapped in the offline
//  banner. Tokens only.
//

import SwiftUI

struct MyBookingsView: View {
    @State private var viewModel: MyBookingsViewModel
    /// A bill opened from its row: over the list, in whichever tab the list is.
    @State private var bill: InvoiceSheetItem?
    /// The row the arrow keys are on.
    @State private var keyedRow: String?
    /// A booking opens beside the list (a big screen).
    @State private var isBeside = false
    /// The height the hub's page has before the first booking.
    @State private var emptyPageHeight: CGFloat = 0
    /// Drawn as the Bookings segment of "Orders, bookings & rewards" (`ActivityHubView`): the title is the hub's.
    private let embedded: Bool
    /// The hub's "Session packages" row, while there are sessions left; nil outside the hub.
    private let onOpenPackages: (@MainActor () -> Void)?

    init(viewModel: MyBookingsViewModel, embedded: Bool = false, onOpenPackages: (@MainActor () -> Void)? = nil) {
        _viewModel = State(wrappedValue: viewModel)
        self.embedded = embedded
        self.onOpenPackages = onOpenPackages
    }

    var body: some View {
        @Bindable var viewModel = viewModel
        // On a big screen the list keeps a column and the booking opens beside it; elsewhere the list alone, and a tap
        // pushes the booking as before.
        return ListBesideDetail(
            opened: $viewModel.opened,
            hasRows: viewModel.mayHaveRows,
            onItemChanged: { Task { await follow() } },
            list: { beside in
                bookings
                    .onChange(of: beside, initial: true) { _, isBeside in
                        self.isBeside = isBeside
                        viewModel.opensBeside = isBeside
                    }
            },
            detail: { booking in
                SchedulingRouter.destination(for: .inviteeManageBooking(token: booking.token), owner: .personal) {
                    viewModel.open($0)
                }
                .readableColumn()
            },
            placeholder: { besideNote }
        )
        .accessibilityHidden(wordsTakeTheScreen)
        .overlay {
            if wordsTakeTheScreen {
                words
                    .background(Theme.Color.appBg)
                    // The hub's scroll, so they can be pulled too; they stay while it reads.
                    .refreshable { await Task { await follow() }.value }
                    .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            }
        }
        .navigationTitle(embedded ? ActivityHubView.title : "My bookings")
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("scheduling.myBookings")
    }

    private var bookings: some View {
        ZStack(alignment: .bottom) {
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            if let toast = viewModel.toastMessage {
                ToastView(message: ToastMessage(text: toast, kind: .neutral))
                    .padding(.bottom, Spacing.s16)
                    .besideFold()
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .dismissToast(after: toast, minimum: 2) {
                        viewModel.toastMessage = nil
                    }
            }
        }
        .background(Theme.Color.appBg)
        .task { await viewModel.load() }
        .task { if onOpenPackages != nil { await viewModel.loadPackages() } }
        .onBookingsChanged { await follow() }
        .invoiceSheet($bill)
        // Its own task: a redraw cancels the pull's, and with it the read.
        .refreshable { await Task { await viewModel.refresh() }.value }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
    }

    /// Reads again after a change. One cancelled beside the list gives its session back to the package it was booked with.
    private func follow() async {
        await viewModel.reread()
        if onOpenPackages != nil { await viewModel.loadPackages() }
    }

    /// Before the first booking, or when they couldn't be read, there is no row to pick and no segment to keep in
    /// place: on a big screen the words stand in the middle of it, off the Duo's fold, not in the list's column.
    private var wordsTakeTheScreen: Bool {
        isBeside && viewModel.hasOnlyWords && viewModel.opened == nil
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            loading
        case .empty, .error:
            if wordsTakeTheScreen { Color.clear } else { words }
        case .loaded:
            loaded
        }
    }

    @ViewBuilder
    private var words: some View {
        if case let .error(message) = viewModel.state {
            EmptyState(
                icon: .calendar,
                headline: "We couldn't load your bookings",
                subcopy: message,
                cta: .init(title: "Try again") { await viewModel.refresh() }
            )
        } else {
            emptyState
        }
    }

    /// Beside the list while nothing is open: what waits to be paid, else what comes next, with a button that opens it.
    private var besideNote: BesideListNote {
        if let toPay = viewModel.toPay.first {
            return note("To pay", icon: .creditCard, of: toPay, last: toPay.money?.text)
        }
        if viewModel.segment == .upcoming, let next = viewModel.nextUp {
            return note("Up next", icon: .calendarClock, of: next, last: next.whereText)
        }
        return BesideListNote(icon: .calendarCheck, title: "My bookings", line: "Pick one to see it here.")
    }

    private func note(_ title: String, icon: PantopusIcon, of booking: BookingDTO, last: String?) -> BesideListNote {
        let tz = booking.inviteeTimezone ?? SchedulingTime.deviceTimeZoneIdentifier
        let lines = [
            booking.serviceName ?? booking.withName ?? titleLabel(booking.ownerType),
            EdgeFormat.dayTime(booking.startAt, tz: tz) ?? "Time to be confirmed",
            booking.serviceName == nil ? nil : booking.withName.map { "with \($0)" },
            last
        ]
        return BesideListNote(
            icon: icon,
            title: title,
            line: lines.compactMap { $0 }.joined(separator: "\n"),
            action: BesideListNote.Action(title: "Open booking", identifier: "scheduling.myBookings.openNext") { open(booking) }
        )
    }

    // MARK: - Loaded

    private var loaded: some View {
        ScrollViewReader { proxy in
            rows.arrowKeysMove(selection: $keyedRow, through: rowsInOrder.map(\.id), scrollingWith: proxy) { id in
                if let row = rowsInOrder.first(where: { $0.id == id }) { open(row.booking) }
            }
        }
    }

    private struct BookingRow: Identifiable {
        let booking: BookingDTO
        let isToPay: Bool

        var id: String {
            isToPay ? "pay.\(booking.id)" : booking.id
        }
    }

    /// The rows top to bottom: what is left to pay, then the segment's groups.
    private var rowsInOrder: [BookingRow] {
        let toPay = viewModel.toPay.map { BookingRow(booking: $0, isToPay: true) }
        return toPay + currentGroups.flatMap(\.bookings).map { BookingRow(booking: $0, isToPay: false) }
    }

    private func open(_ booking: BookingDTO) {
        guard viewModel.opened?.id != booking.id else { return }
        Task { await viewModel.rowTapped(booking) }
    }

    private var rows: some View {
        ScrollView {
            VStack(spacing: Spacing.s3) {
                if !viewModel.toPay.isEmpty {
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        EdgeOverline(text: "To pay", alert: true)
                        ForEach(viewModel.toPay) { bookingRow($0, isToPay: true) }
                    }
                }
                packagesRow
                segmented
                if showTagline {
                    Text("Everything you've booked, in one place.")
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity, alignment: .center)
                        .multilineTextAlignment(.center)
                }
                if currentGroups.isEmpty {
                    segmentEmpty
                } else {
                    ForEach(currentGroups) { group in
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            EdgeOverline(text: group.title, alert: group.attention)
                            ForEach(group.bookings) { booking in
                                bookingRow(booking)
                            }
                        }
                    }
                }
            }
            .padding(Spacing.s4)
        }
    }

    private var currentGroups: [BookingGroup] {
        viewModel.segment == .upcoming ? viewModel.upcomingGroups : viewModel.pastGroups
    }

    /// The design shows the tagline only on the populated Upcoming frame.
    private var showTagline: Bool {
        viewModel.segment == .upcoming && !currentGroups.isEmpty
    }

    private var segmented: some View {
        HStack(spacing: 3) {
            segmentButton(title: "Upcoming", value: .upcoming)
            segmentButton(title: "Past", value: .past)
        }
        .padding(3)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private func segmentButton(title: String, value: MyBookingsViewModel.Segment) -> some View {
        let isSelected = viewModel.segment == value
        return Button { viewModel.segment = value } label: {
            Text(title)
                .font(.system(size: 12.5, weight: isSelected ? .bold : .semibold))
                .foregroundStyle(isSelected ? Theme.Color.primary700 : Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity)
                .padding(.vertical, Spacing.s2)
                .background(isSelected ? Theme.Color.appSurface : Color.clear)
                .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                .edgeShadow(isSelected ? .sm : nil)
                .contentShape(Rectangle())
                .pointerCardHover(cornerRadius: Radii.sm)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("scheduling.myBookings.segment.\(title)")
    }
}

// MARK: - Rows & states

extension MyBookingsView {
    private func bookingRow(_ booking: BookingDTO, isToPay: Bool = false) -> some View {
        let isPast = viewModel.segment == .past && !isToPay
        let tz = booking.inviteeTimezone ?? SchedulingTime.deviceTimeZoneIdentifier
        let showBookAgain = isPast && !(booking.pageSlug ?? "").isEmpty
        let isOpened = viewModel.opened?.id == booking.id

        return VStack(spacing: 0) {
            // Main row content
            Button { open(booking) } label: {
                HStack(spacing: 11) {
                    EdgePillarAvatar(name: booking.withName ?? booking.inviteeName, ownerType: booking.ownerType, size: 42)
                    VStack(alignment: .leading, spacing: 2) {
                        // Design primary line is the event-type name. The lean
                        // /my-bookings payload omits it, so we fall back to the
                        // pillar label as the title (event name is deferredBackend).
                        Text(booking.serviceName ?? booking.withName ?? titleLabel(booking.ownerType))
                            .font(.system(size: 13.5, weight: .bold))
                            .foregroundStyle(Theme.Color.appText)
                            .tracking(-0.1)
                            .lineLimit(1)
                        // When, with whom (a business's booking names its business) and where: a line each, so that no
                        // date breaks in two.
                        ForEach([
                            EdgeFormat.dayTime(booking.startAt, tz: tz) ?? "Time to be confirmed",
                            booking.serviceName == nil ? nil : booking.withName.map { "with \($0)" },
                            booking.whereText
                        ].compactMap { $0 }, id: \.self) { line in
                            Text(line)
                                .font(.system(size: 11))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: Spacing.s2)
                    VStack(alignment: .trailing, spacing: 6) {
                        statusPill(for: booking.status)
                        if !showBookAgain && !isToPay {
                            Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                        }
                    }
                }
                .multilineTextAlignment(.leading)
                .padding(.horizontal, 13)
                .padding(.vertical, Spacing.s3)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .opacity(viewModel.openingId == booking.id ? 0.5 : 1)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(isOpened ? .isSelected : [])

            // Past rows: Book again footer (design: my-bookings-frames.jsx:184-189)
            if showBookAgain {
                Rectangle()
                    .fill(Theme.Color.appBorder)
                    .frame(height: 1)
                HStack {
                    Spacer()
                    Button { viewModel.bookAgain(booking) } label: {
                        HStack(spacing: 5) {
                            Icon(.rotateCcw, size: 12, strokeWidth: 2.3, color: Theme.Color.primaryInk)
                            Text("Book again")
                                .font(.system(size: 11.5, weight: .bold))
                                .foregroundStyle(Theme.Color.primaryInk)
                                .tracking(-0.05)
                        }
                        .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("scheduling.myBookings.bookAgain.\(booking.id)")
                }
                .padding(.horizontal, 13)
                .padding(.vertical, Spacing.s2)
            }

            // Pay footer (design: my-bookings-frames.jsx:191-196), in the server's words.
            if isToPay, let money = booking.money { payFooter(money, of: booking) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .arrowKeyHighlight(keyedRow == BookingRow(booking: booking, isToPay: isToPay).id)
        .background(isOpened ? Theme.Color.primary50 : Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .pointerCardHover(cornerRadius: Radii.xl)
        .edgeShadow(.sm)
        .opacity(isPast ? 0.66 : 1)
        .accessibilityElement(children: .contain)
        .id(BookingRow(booking: booking, isToPay: isToPay).id)
    }

    @ViewBuilder
    private func payFooter(_ money: BookingMoneyDTO, of booking: BookingDTO) -> some View {
        let identifier = "scheduling.myBookings.pay.\(booking.id)"
        if money.payNow == nil {
            BookingPayFooter(money: money, identifier: identifier, onBill: openBill)
        } else {
            BookingPayFooter(money: money, identifier: identifier) { startPaying(booking) }
        }
    }

    private func openBill(_ invoiceId: String) {
        bill = InvoiceSheetItem(id: invoiceId)
    }

    private func startPaying(_ booking: BookingDTO) {
        Task { await viewModel.payNow(booking) }
    }

    /// Status pill with a local "Approve pending" label for the pending-approval
    /// state. All other statuses delegate to the shared pill which maps pending →
    /// INFO-blue (my-bookings-frames.jsx:157 — INFO_BG/F0F9FF, INFO/0369A1).
    @ViewBuilder
    private func statusPill(for status: String) -> some View {
        let key = status.lowercased().replacingOccurrences(of: "-", with: "_")
        if key == "pending_approval" || key == "approve_pending" {
            // Design frame 5: "Approve pending" INFO-blue pill (same tone as
            // the shared pending pill; only the label differs).
            HStack(spacing: 3) {
                Icon(.clock, size: 9, strokeWidth: 2.2, color: Theme.Color.info)
                Text("Approve pending")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(Theme.Color.info)
                    .lineLimit(1)
            }
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 3)
            .background(Theme.Color.infoBg)
            .overlay(Capsule().strokeBorder(Theme.Color.infoLight, lineWidth: 1))
            .clipShape(Capsule())
        } else if key == "balance_due" {
            // Design frame 5: "Balance due" WARN-amber pill.
            HStack(spacing: 3) {
                Icon(.alertCircle, size: 9, strokeWidth: 2.2, color: Theme.Color.warning)
                Text("Balance due")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(Theme.Color.warning)
                    .lineLimit(1)
            }
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 3)
            .background(Theme.Color.warningBg)
            .overlay(Capsule().strokeBorder(Theme.Color.warningLight, lineWidth: 1))
            .clipShape(Capsule())
        } else {
            SchedulingStatusPill(status: status)
        }
    }

    /// Design primary-line fallback: the host pillar as a title until the
    /// backend joins the event-type name into the lean payload.
    private func titleLabel(_ ownerType: String?) -> String {
        "\(EdgeOwnerTheme.owner(forOwnerType: ownerType).theme.title) booking"
    }
}

// MARK: - States

private extension MyBookingsView {
    var loading: some View {
        ScrollView {
            VStack(spacing: Spacing.s3) {
                segmented
                // Design groups skeleton rows under shimmer overline bars.
                MyBookingsLoadingGroup(overlineWidth: 80)
                MyBookingsLoadingGroup(overlineWidth: 64)
            }
            .padding(Spacing.s4)
        }
        .accessibilityLabel("Loading your bookings")
    }

    /// No discovery destination exists in SchedulingRoute, so no CTA of its own (web parity); the hub has two.
    @ViewBuilder var emptyState: some View {
        if embedded {
            ScrollView {
                VStack(spacing: Spacing.s4) {
                    packagesRow
                    nothingBooked
                    ActivityHubStartButtons()
                }
                .padding(.vertical, Spacing.s4)
                // On a big screen all three are as wide as the buttons and stand in the middle of the page, off the
                // Duo's fold, as the words do elsewhere.
                .frame(maxWidth: 560)
                .fixedSize(horizontal: false, vertical: true)
                .centeredClearOfFold(minHeight: WideLayout.isBigScreen ? emptyPageHeight : 0)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { emptyPageHeight = $0 }
        } else {
            nothingBooked
        }
    }

    var nothingBooked: some View {
        EmptyState(
            icon: .calendar,
            headline: "You haven't booked anything yet",
            subcopy: "Bookings you make show up here — everything in one place."
        )
    }

    /// Sessions bought ahead and not used up (spec 2.4): how many are left, opening them.
    @ViewBuilder var packagesRow: some View {
        if let onOpenPackages, viewModel.sessionsLeft > 0 {
            SessionPackagesRow(left: viewModel.sessionsLeft, onOpen: onOpenPackages)
                .padding(.horizontal, viewModel.state == .empty ? Spacing.s4 : Spacing.s0)
        }
    }

    var segmentEmpty: some View {
        VStack(spacing: Spacing.s2) {
            Icon(.calendar, size: 26, color: Theme.Color.appTextMuted)
            Text(viewModel.segment == .upcoming ? "No upcoming bookings" : "No past bookings")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s10)
    }
}

#if DEBUG
#Preview("Loaded") {
    NavigationStack { MyBookingsView(viewModel: .previewLoaded()) }
}

#Preview("Empty") {
    NavigationStack { MyBookingsView(viewModel: .previewEmpty()) }
}
#endif
