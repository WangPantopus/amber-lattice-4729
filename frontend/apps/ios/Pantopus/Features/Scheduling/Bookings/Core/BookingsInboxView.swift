//
//  BookingsInboxView.swift
//  Pantopus
//
//  E1 Bookings Inbox (Stream I8). A tabbed list-of-rows: custom top bar
//  (back · "Bookings" · search · filter), the
//  Upcoming/Pending/Past/Cancelled segmented control (Pending badge), and
//  day-sectioned booking rows with a "Share booking link" FAB. Pending rows
//  approve inline or open the decline sheet. Loading / empty / error states are
//  wrapped in the offline banner.
//

import SwiftUI

struct BookingsInboxView: View {
    @State var viewModel: BookingsInboxViewModel
    @Environment(\.dismiss) private var dismiss
    /// The search box has the keyboard: a tap on the bookings only closes it
    /// (founder request 2026-10-29).
    @FocusState private var searchFocused: Bool
    /// Command-F opened the search box, which then takes the keyboard.
    @State private var typesInSearch = false
    /// The booking the arrow keys are on.
    @State private var keyedId: String?
    /// The page's width and the Duo's fold in it, for `listColumn`.
    @State var pageWidth: CGFloat = 0
    @State var hinge: PlaceHinge?
    @Environment(\.dynamicTypeSize) var dynamicTypeSize
    /// Business Mode's Orders · Bookings (2026-12-20): the tab's header replaces Back and the title; Search and
    /// Filter stay.
    private let embedded: Bool
    /// What Business Mode last asked its Orders tab for: "1 booking request" opens on the requests.
    private let asked: BusinessTabRequest?
    @Environment(\.mainButtonKind) private var mainButtonKind

    init(viewModel: BookingsInboxViewModel, embedded: Bool = false, asked: BusinessTabRequest? = nil) {
        _viewModel = State(wrappedValue: viewModel)
        self.embedded = embedded
        self.asked = asked
    }

    var body: some View {
        @Bindable var viewModel = viewModel
        // On a big screen the list keeps a column and the booking opens beside it, as Messages does; elsewhere the
        // list alone, and a tap pushes the booking as before.
        return ListBesideDetail(
            opened: $viewModel.opened,
            hasRows: viewModel.hasBesideNote,
            isNew: viewModel.isNew,
            onItemChanged: { Task { await viewModel.reread() } },
            list: { beside in
                inbox
                    .onChange(of: beside, initial: true) { _, isBeside in viewModel.showsBeside(isBeside) }
                    // Not while a booking covers the list (its window was made narrow): the box would open unseen.
                    .offersKeys(search: beside || viewModel.opened == nil ? searchKey : nil)
            },
            detail: { booking in
                SchedulingRouter.destination(
                    for: .bookingDetail(owner: viewModel.owner, bookingId: booking.id),
                    owner: viewModel.owner
                ) { viewModel.open($0) }
                    .readableColumn()
                    // Its page says what is opened from it, and what is answered in it; a tap anywhere in it counts too.
                    .environment(viewModel)
                    .simultaneousGesture(TapGesture().onEnded { viewModel.openedIsUsed(booking.id) })
            },
            placeholder: {
                if let facts = viewModel.factsShown { besideNote(facts) }
            }
        )
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { pageWidth = $0 }
        .readsPlaceHinge($hinge)
        .accessibilityIdentifier("scheduling.bookingsInbox")
    }

    /// Command-F: the search box, with the keyboard in it.
    private var searchKey: AppCommandAction {
        AppCommandAction(title: "Search Bookings") {
            if viewModel.searchVisible {
                searchFocused = true
            } else {
                typesInSearch = true
                viewModel.toggleSearch()
            }
        }
    }

    private var inbox: some View {
        @Bindable var viewModel = viewModel
        return VStack(spacing: Spacing.s0) {
            topBar
            if viewModel.searchVisible {
                searchField($viewModel.searchText)
                    .inListColumn(listColumn)
            }
            segmentedTabs
                .inListColumn(listColumn)
            if let actionError = viewModel.actionError {
                actionBanner(actionError)
                    .inListColumn(listColumn)
            }
            content
        }
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .task { await viewModel.load() }
        .task { await viewModel.readAccess() }
        .onChange(of: asked, initial: true) { _, asked in
            guard asked?.waiting == true, asked?.subTab == .bookings else { return }
            Task { await viewModel.selectTab(.pending) }
        }
        .onBookingsChanged { await viewModel.reread() }
        // Business Mode's "Bookings 1" is this list's own number, also right after an answer on it.
        .onChange(of: viewModel.pendingCount) { _, count in
            guard embedded, case let .business(id) = viewModel.owner else { return }
            ActiveNowStore.shared.keep(bookingRequests: count, businessId: id)
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .sheet(item: $viewModel.activeSheet) { sheet in
            BookingActionSheetView(
                sheet: sheet,
                owner: viewModel.owner,
                eventName: viewModel.eventName(for: sheet.booking),
                onCompleted: {
                    viewModel.rowIsDone(sheet)
                    await viewModel.handleSheetCompleted(sheet)
                },
                onSwitchToReschedule: { booking in viewModel.activeSheet = .reschedule(booking) }
            )
        }
    }

    // MARK: - Top bar

    private var topBar: some View {
        @Bindable var viewModel = viewModel
        return HStack(spacing: Spacing.s1) {
            if embedded {
                Spacer(minLength: 0)
            } else {
                iconButton(.chevronLeft, label: "Back", strong: true) { dismiss() }
                Text("Bookings")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .frame(maxWidth: .infinity)
            }
            iconButton(.search, label: "Search bookings") { viewModel.toggleSearch() }
            iconButton(.slidersHorizontal, label: "Filter bookings") { viewModel.presentFilterSheet() }
        }
        .padding(.horizontal, Spacing.s2)
        .frame(height: 46)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
        // On an iPad the bar runs the window's width: Back in its top-left corner, Search and Filter in its top-right.
        .topBarSpansWindow()
        .sheet(isPresented: $viewModel.filterSheetVisible) {
            BookingFilterSheet(
                viewModel: viewModel.makeFilterViewModel(),
                onApply: { filters in Task { await viewModel.applyFilters(filters) } },
                onClose: { viewModel.filterSheetVisible = false }
            )
        }
    }

    private func iconButton(_ icon: PantopusIcon, label: String, strong: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: strong ? 21 : 18, color: strong ? Theme.Color.appText : Theme.Color.appTextSecondary)
                .frame(width: 34, height: 34)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    // MARK: - Segmented tabs

    private var segmentedTabs: some View {
        HStack(spacing: 2) {
            ForEach(BookingStatusFilter.allCases, id: \.self) { tab in
                segmentButton(tab)
            }
        }
        .padding(3)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
    }

    private func segmentButton(_ tab: BookingStatusFilter) -> some View {
        let isOn = viewModel.selectedTab == tab
        return Button {
            Task { await viewModel.selectTab(tab) }
        } label: {
            HStack(spacing: Spacing.s1) {
                Text(tab.title)
                    .font(.system(size: 12.5, weight: isOn ? .bold : .semibold))
                    .foregroundStyle(isOn ? viewModel.accent : Theme.Color.appTextMuted)
                if tab == .pending, viewModel.pendingCount > 0 {
                    Text("\(viewModel.pendingCount)")
                        .font(.system(size: 9, weight: .heavy))
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .padding(.horizontal, 4)
                        .frame(minWidth: 15, minHeight: 15)
                        .background(Theme.Color.warningSolid)
                        .clipShape(Capsule())
                }
            }
            .frame(maxWidth: .infinity, minHeight: 32)
            .background {
                if isOn {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(Theme.Color.appSurface)
                        .pantopusShadow(.sm)
                }
            }
            .clickTakesAll()
            .pointerCardHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tab == .pending ? "Pending approval, \(viewModel.pendingCount)" : tab.title)
        .accessibilityAddTraits(viewModel.selectedTab == tab ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("scheduling.bookingsInbox.tab.\(tab.rawValue)")
    }

    // MARK: - Search

    private func searchField(_ text: Binding<String>) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(.search, size: 15, color: Theme.Color.appTextMuted)
                .allowsHitTesting(false)
            TextField("Search by name", text: text)
                .font(Theme.Font.small)
                .focused($searchFocused)
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
                .onSubmit { Task { await viewModel.submitSearch() } }
                .accessibilityIdentifier("scheduling.bookingsInbox.search")
            if !text.wrappedValue.isEmpty {
                Button {
                    text.wrappedValue = ""
                    Task { await viewModel.submitSearch() }
                } label: {
                    Icon(.x, size: 14, color: Theme.Color.appTextMuted)
                        .hitArea(horizontal: 8, vertical: 8)
                        .iconPointer()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, Spacing.s3)
        .frame(height: 38)
        .typesInFieldOnTap($searchFocused)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
        .onAppear {
            if typesInSearch { searchFocused = true }
            typesInSearch = false
        }
    }

    private func actionBanner(_ message: String) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(.alertCircle, size: 15, color: Theme.Color.error)
            Text(message)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.error)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button { viewModel.actionError = nil } label: {
                Icon(.x, size: 13, color: Theme.Color.error)
                    .iconPointer()
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.errorBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
    }

    // MARK: - Content

    @ViewBuilder
    private var content: some View {
        switch viewModel.phase {
        case .loading:
            loadingList
                .inListColumn(listColumn)
        case let .error(message):
            errorView(message)
        case .ready:
            if viewModel.isEmpty {
                emptyView
            } else {
                loadedList
            }
        }
    }
}

// MARK: - Content & states

extension BookingsInboxView {
    private var loadedList: some View {
        let sections = viewModel.sections
        let bookings = sections.flatMap(\.bookings)
        let ids = bookings.map(\.id)
        return ScrollViewReader { proxy in
            rows(sections).arrowKeysMove(selection: keyedPlace(in: ids), through: ids, scrollingWith: proxy) { id in
                if id == viewModel.opened?.id { keyedId = nil }
                if let booking = bookings.first(where: { $0.id == id }) { viewModel.openDetail(booking) }
            }
            // The first request opens by itself as the rows arrive, and may stand below what the column shows.
            .onAppear { if let id = viewModel.opened?.id { proxy.scrollTo(id) } }
            .onChange(of: viewModel.opened?.id) { _, id in
                guard let id else { return }
                // The opened row has its own tint.
                keyedId = nil
                // The queue, or the steps on the request, may open one further down: its row comes into view.
                withAnimation(.easeOut(duration: 0.15)) { proxy.scrollTo(id) }
            }
        }
    }

    /// Where the arrow keys are: the row they went to, else the one open beside the list.
    private func keyedPlace(in ids: [String]) -> Binding<String?> {
        Binding(get: { [keyedId, viewModel.opened?.id].compactMap { $0 }.first(where: ids.contains) }, set: { keyedId = $0 })
    }

    private func rows(_ sections: [BookingSection]) -> some View {
        ScrollView {
            // Headers and rows straight in the lazy stack: in a stack of their own per section, the arrow keys couldn't
            // scroll to a row of a section not drawn yet.
            LazyVStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(sections) { section in
                    sectionHeader(section)
                        .padding(.top, section.id == sections.first?.id ? Spacing.s0 : Spacing.s4 - Spacing.s2)
                    ForEach(section.bookings, id: \.id) { booking in
                        row(booking).id(booking.id)
                    }
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, 96)
            .closesKeyboardFirst(searchFocused)
        }
        .scrollDismissesKeyboard(.immediately)
        // Its own task: a redraw cancels the pull's, and with it the read.
        .refreshable { await Task { await viewModel.refresh() }.value }
        .overlay(alignment: .bottomTrailing) {
            // Never over Approve, and only for whoever may change the page it opens.
            if viewModel.canManage, viewModel.selectedTab != .pending { fab }
        }
    }

    private func sectionHeader(_ section: BookingSection) -> some View {
        HStack(spacing: Spacing.s2) {
            Text(section.title, style: .overline)
                .foregroundStyle(Theme.Color.appTextMuted)
            if section.showsApprovalDot {
                Circle().fill(viewModel.accent).frame(width: 6, height: 6)
            }
        }
        .padding(.top, Spacing.s2)
    }

    private func row(_ booking: BookingDTO) -> some View {
        let isPending = SchedulingPillStatus(backend: booking.status) == .pending
        return BookingRowView(
            booking: booking,
            eventName: viewModel.eventName(for: booking),
            showQuickActions: isPending && viewModel.canManage,
            isOpened: viewModel.opened?.id == booking.id,
            isKeyed: keyedId == booking.id,
            onTap: { viewModel.openDetail(booking) },
            onApprove: { Task { await viewModel.approve(booking) } },
            onDecline: { viewModel.presentDecline(booking) },
            actions: viewModel.menuActions(for: booking)
        )
    }

    private var fab: some View {
        Button { viewModel.shareBookingLink() } label: {
            HStack(spacing: Spacing.s2) {
                Icon(.link, size: 17, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                Text("Share booking link")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .padding(.horizontal, Spacing.s4)
            .frame(height: 46)
            // Design (bookings-inbox-frames.jsx:222): the FAB is PRIMARY
            // (0284c7) for every owner, also a Home's or a business's. Only
            // on Business Mode's own tabs it is violet, as their other main
            // buttons (2026-12-21).
            .background(mainButtonKind == .business ? Theme.Color.businessSolid : SchedulingIdentityTheme.operationalPrimary)
            .clipShape(Capsule())
            .pantopusShadow(mainButtonKind == .business ? .sm : .primary)
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .padding(.trailing, Spacing.s4)
        .padding(.bottom, Spacing.s5)
        .accessibilityIdentifier("scheduling.bookingsInbox.share")
    }

    // MARK: - States

    private var loadingList: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Shimmer(width: 72, height: 11).padding(.top, Spacing.s3)
                ForEach(0..<2, id: \.self) { _ in BookingRowSkeleton() }
                Shimmer(width: 90, height: 11)
                ForEach(0..<2, id: \.self) { _ in BookingRowSkeleton() }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, 96)
        }
        .accessibilityLabel("Loading bookings")
    }

    private var emptyView: some View {
        EmptyState(
            icon: emptyIcon,
            headline: emptyHeadline,
            subcopy: emptySubcopy,
            cta: emptyCTA,
            tint: viewModel.owner.theme.accentBg,
            accent: viewModel.accent
        )
    }

    private func errorView(_ message: String) -> some View {
        EmptyState(
            icon: .cloudOff,
            headline: "Couldn't load bookings",
            subcopy: message,
            cta: .init(title: "Try again") { await viewModel.refresh() },
            tint: Theme.Color.errorBg,
            accent: Theme.Color.error
        )
    }

    private var emptyIcon: PantopusIcon {
        switch viewModel.selectedTab {
        case .upcoming: .calendarClock
        case .pending: .checkCircle
        case .past: .history
        case .cancelled: .circleSlash
        }
    }

    private var emptyHeadline: String {
        switch viewModel.selectedTab {
        case .upcoming: "No bookings yet"
        case .pending: "You're all caught up"
        case .past: "Nothing in your history yet"
        case .cancelled: "No cancellations"
        }
    }

    private var emptySubcopy: String {
        switch viewModel.selectedTab {
        case .upcoming: "When people book time with you, they show up here."
        case .pending: "No requests are waiting on your approval."
        case .past: "Completed and past bookings will collect here once you've met with someone."
        case .cancelled: "Cancelled and declined bookings show up here."
        }
    }

    private var emptyCTA: EmptyState.CTA? {
        guard viewModel.canManage, viewModel.selectedTab == .upcoming else { return nil }
        return .init(title: "Share your booking link") {
            await MainActor.run { viewModel.shareBookingLink() }
        }
    }
}

#if DEBUG
#Preview("Upcoming") {
    NavigationStack { BookingsInboxView(viewModel: .previewLoaded()) }
}

#Preview("Pending") {
    NavigationStack { BookingsInboxView(viewModel: .previewLoaded(tab: .pending)) }
}

#Preview("Empty") {
    NavigationStack { BookingsInboxView(viewModel: .previewEmpty()) }
}
#endif
