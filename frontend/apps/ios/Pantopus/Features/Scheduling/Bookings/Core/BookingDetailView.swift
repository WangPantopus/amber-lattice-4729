//
//  BookingDetailView.swift
//  Pantopus
//
//  E2 Booking Detail (Stream I8). A ContentDetail-style host screen: custom top
//  bar (back · status pill · overflow), a pillar-accented header, status banners
//  (cancelled refund line / no-show / completed), section cards (requester,
//  location, assigned member, intake answers, status timeline), and a
//  status-contextual sticky dock. Loading / error states wrapped in the offline
//  banner; E3/E4/E5 present locally.
//

import SwiftUI

struct BookingDetailView: View {
    @State var viewModel: BookingDetailViewModel
    @Environment(\.dismiss) private var dismiss
    /// Beside its list, where a row read since would show that this page is old.
    @Environment(\.isOpenedBesideList) private var isBesideList
    /// The inbox it is open beside, which goes on to the next request once this one is answered and left alone.
    @Environment(BookingsInboxViewModel.self) private var inbox: BookingsInboxViewModel?
    @Environment(\.mainButtonKind) private var mainButtonKind

    init(viewModel: BookingDetailViewModel) {
        _viewModel = State(wrappedValue: viewModel)
    }

    var body: some View {
        @Bindable var viewModel = viewModel
        return VStack(spacing: Spacing.s0) {
            topBar
            content
                .notBesideList()
        }
        // On the whole window, or the whole pane beside the list, loading too.
        .wideColumnsScreen()
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .task(id: viewModel.actorId) {
            if isBesideList { await viewModel.reread() } else { await viewModel.load() }
        }
        .onMoneyChanged { if isBesideList { await viewModel.reread() } }
        .refreshesBookingsOnClose()
        .tellsListBeside(booking: viewModel.detail)
        .onChange(of: viewModel.hasSomethingOpen) { _, isOpen in
            if isOpen { inbox?.openedIsUsed(viewModel.bookingId) }
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .sheet(item: $viewModel.activeSheet) { sheet in
            BookingActionSheetView(
                sheet: sheet,
                owner: viewModel.owner,
                eventName: viewModel.eventName,
                cancelText: viewModel.detail?.cancelText,
                knowsDetail: viewModel.detail != nil,
                quoteVisit: viewModel.detail?.quoteVisit,
                seats: viewModel.detail?.eventType?.seatCap,
                onCompleted: {
                    // Not one swiped down before it went through: they have gone on with this booking, so it stays.
                    if sheet.isAnswer, viewModel.activeSheet == sheet { inbox?.openedIsAnswered(viewModel.bookingId) }
                    await viewModel.handleSheetCompleted()
                },
                onSaid: { await viewModel.handleSheetSaid($0) },
                onSwitchToReschedule: viewModel.rescheduler
            )
            .notBesideList()
        }
        .navigationDestination(item: $viewModel.chat) { BookingChatScreen(chat: $0).readableColumn() }
        .alert("Mark as a no-show?", isPresented: $viewModel.asksNoShow) {
            Button("Mark no-show", role: .destructive) { Task { await viewModel.markNoShow() } }
            Button("Not now", role: .cancel) {}
        } message: {
            Text(viewModel.noShowQuestion)
        }
        .accessibilityIdentifier("scheduling.bookingDetail")
    }

    // MARK: - Top bar

    private var topBar: some View {
        HStack(spacing: Spacing.s2) {
            // Beside the list there is no way back to offer, and its empty place would push "2 of 4" in.
            if !isBesideList {
                Button { dismiss() } label: {
                    Icon(.chevronLeft, size: 21, color: Theme.Color.appText)
                        .frame(width: 34, height: 34)
                        .clickTakesAll()
                        .pointerHighlight(cornerRadius: Radii.md)
                        .hitAreaOnBigScreens(horizontal: 5, vertical: 5)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
            }
            if let inbox { BookingQueueSteps(inbox: inbox) }
            Spacer()
            if viewModel.booking != nil {
                SchedulingStatusPill(viewModel.status)
            }
            if !viewModel.overflowActions.isEmpty {
                Menu {
                    ForEach(viewModel.overflowActions) { action in
                        Button(role: action.isDestructive ? .destructive : nil) {
                            action.handler()
                        } label: {
                            Label { Text(action.title) } icon: { Icon(action.icon, size: 16) }
                        }
                    }
                } label: {
                    Icon(.moreVertical, size: 19, color: Theme.Color.appTextSecondary)
                        .frame(width: 34, height: 34)
                        .clickTakesAll()
                        .pointerHighlight(cornerRadius: Radii.md)
                        .menuRoom(horizontal: 5, vertical: 5)
                }
                .accessibilityLabel("More actions")
                .menuRoomBack(horizontal: 5, vertical: 5)
            }
        }
        .padding(.horizontal, Spacing.s2)
        .frame(height: 46)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
        // On an iPad the bar runs the window's width: Back in its top-left corner, the actions in its top-right.
        .topBarSpansWindow()
    }

    // MARK: - Content

    @ViewBuilder
    private var content: some View {
        switch viewModel.phase {
        case .loading:
            loadingView
        case let .error(message):
            errorView(message)
        case .ready:
            if let booking = viewModel.booking {
                loaded(booking)
            } else {
                errorView("Couldn't load this booking.")
            }
        }
    }

    private func loaded(_ booking: BookingDTO) -> some View {
        ZStack(alignment: .bottom) {
            ScrollView {
                // Where the screen holds two phone-wide columns: the booking, its status, money and who booked on
                // the left, where, who's assigned, their answers and the timeline on the right; elsewhere one column
                // in this order.
                WideColumns {
                    header(booking).schedulingSection(.leading, order: 0, spacing: Spacing.s3)
                    if let actionError = viewModel.actionError {
                        banner(actionError, tone: .error).schedulingSection(.leading, order: 1, spacing: Spacing.s3)
                    }
                    if let participant = viewModel.participant {
                        participantCard(participant, booking: booking).schedulingSection(.leading, order: 2, spacing: Spacing.s3)
                    } else {
                        Group { statusBanner(booking) }.schedulingSection(.leading, order: 2, spacing: Spacing.s3)
                        if let detail = viewModel.detail, detail.money != nil || detail.actions != nil {
                            BookingHostMoney(detail: detail, businessId: viewModel.businessId) {
                                await viewModel.refresh()
                            }
                            .schedulingSection(.leading, order: 3, spacing: Spacing.s3)
                        }
                        requesterCard(booking).schedulingSection(.leading, order: 4, spacing: Spacing.s3)
                        Group { locationCard }.schedulingSection(.trailing, order: 5, spacing: Spacing.s3)
                        Group { assignedMemberCard(booking) }.schedulingSection(.trailing, order: 6, spacing: Spacing.s3)
                        Group { reservedCard }.schedulingSection(.trailing, order: 7, spacing: Spacing.s3)
                        Group { intakeCard(booking) }.schedulingSection(.trailing, order: 8, spacing: Spacing.s3)
                        timelineCard.schedulingSection(.trailing, order: 9, spacing: Spacing.s3)
                    }
                }
                .wideColumnsMargins()
                .padding(.top, Spacing.s4)
                .padding(.bottom, viewModel.hasDock ? 110 : Spacing.s8)
            }
            // Its own task: a redraw cancels the pull's, and with it the read.
            .refreshable { await Task { await viewModel.refresh() }.value }
            .onScrollByHand { inbox?.openedIsUsed(viewModel.bookingId) }
            .task(id: booking.hostUserId) { await viewModel.readAssigned() }
            .task { await viewModel.readAccess() }
            if viewModel.hasDock || viewModel.hasConflict {
                VStack(spacing: Spacing.s0) {
                    if viewModel.hasConflict { conflictBanner }
                    if viewModel.hasDock { dockView }
                }
            }
        }
    }

    // MARK: - Conflict banner (design frame 6)

    private var conflictBanner: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.triangleAlert, size: 17, color: Theme.Color.warning)
            Text("This overlaps another booking")
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(Theme.Color.warning)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.warningBg)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.warningLight, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        // As wide as the buttons under it.
        .dockedAction(margin: Spacing.s4)
        .padding(.bottom, Spacing.s3)
        .accessibilityIdentifier("scheduling.bookingDetail.conflictBanner")
    }

    // MARK: - Header

    private func header(_ booking: BookingDTO) -> some View {
        let dimmed = viewModel.status == .cancelled || viewModel.status == .declined
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(viewModel.eventName ?? "Booking")
                .font(.system(size: 21, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(viewModel.headerTime)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Theme.Color.appTextSecondary)
            if viewModel.participant == nil { ownerPill(booking.ownerType) }
        }
        .opacity(dimmed ? 0.7 : 1)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func participantCard(_ participant: BookingParticipantDTO, booking: BookingDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(participant.role == "assigned_host" ? "You're the assigned host" : "You're an attendee")
                .font(.headline)
            Text("Only your participation details are shown.")
                .foregroundStyle(Theme.Color.appTextSecondary)
            if participant.isRequired != nil {
                let labels = ["going": "Going", "maybe": "Maybe", "declined": "Not going"]
                Text("Your response: \(labels[participant.rsvpStatus ?? ""] ?? "Not answered")")
                if booking.status == "pending" || booking.status == "confirmed" {
                    HStack(spacing: WideLayout.isBigScreen ? Spacing.s6 : Spacing.s3) {
                        ForEach(["going", "maybe", "declined"], id: \.self) { value in
                            Button {
                                Task { await viewModel.respond(value) }
                            } label: {
                                Text(labels[value] ?? value)
                                    .pointerHighlightsWords()
                                    .hitAreaOnBigScreens(horizontal: Spacing.s3, vertical: Spacing.s3)
                            }
                            .disabled(viewModel.savingRsvp)
                        }
                    }
                    .tint(viewModel.accent)
                }
                if viewModel.savingRsvp { Text("Saving your response…").foregroundStyle(Theme.Color.appTextSecondary) }
            }
        }
        .foregroundStyle(Theme.Color.appText)
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg))
    }

    // MARK: - Dock

    @ViewBuilder
    private var dockView: some View {
        switch viewModel.status {
        case .pending:
            // Design frame 2/6: Decline (ghost-danger, x) + Approve (primary, check).
            dockBar {
                if viewModel.may(\.decline) {
                    dockGhostDanger(title: "Decline", icon: .x) { viewModel.presentDecline() }
                }
                if viewModel.may(\.approve) {
                    dockPrimary(title: "Approve", icon: .check) { viewModel.presentReview() }
                }
            }
        case .confirmed, .active:
            // Design frame 1/8: Reschedule (ghost, calendar-clock) + Message
            // (primary, message-circle). The design makes Message the primary;
            // Cancel lives in the overflow menu, not the dock.
            dockBar {
                if viewModel.may(\.reschedule) {
                    dockGhost(title: "Reschedule", icon: .calendarClock) { viewModel.presentReschedule() }
                }
                if viewModel.canMessage {
                    dockPrimary(title: "Message", icon: .messageCircle) { openChat() }
                }
            }
        case .noShow:
            // Design frame 5: Message (ghost, message-circle), with Rebook at a business.
            dockBar {
                if viewModel.canMessage {
                    dockGhost(title: "Message", icon: .messageCircle) { openChat() }
                }
                if viewModel.canBookAgain {
                    dockPrimary(title: "Rebook", icon: .rotateCcw) { viewModel.bookAgain() }
                }
            }
        default:
            // The bar is there only with a button in it (`hasDock`).
            dockBar {
                dockPrimary(title: "Rebook", icon: .rotateCcw) { viewModel.bookAgain() }
            }
        }
    }

    func openChat() {
        Task { await viewModel.message() }
    }

    private func dockBar(@ViewBuilder _ content: () -> some View) -> some View {
        HStack(spacing: Spacing.s2) { content() }
            .dockedAction(margin: Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s5)
            .background(Theme.Color.appSurface)
            .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1).topBarSpansWindow() }
    }

    /// Neutral ghost button — design `BtnGhost` (no tone): `fg2` text + icon,
    /// `borderStrong` 1px outline, surface fill.
    private func dockGhost(title: String, icon: PantopusIcon, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                Icon(icon, size: 16, color: Theme.Color.appTextStrong)
                Text(title).font(.system(size: 14, weight: .bold))
            }
            .foregroundStyle(Theme.Color.appTextStrong)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .strokeBorder(Theme.Color.appBorderStrong, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
    }
}

extension BookingDetailView {
    private func ownerPill(_ ownerType: String?) -> some View {
        let accent = BookingsPillar.accent(forType: ownerType)
        return HStack(spacing: Spacing.s1) {
            Circle().fill(accent).frame(width: 7, height: 7)
            Text(BookingsPillar.label(forType: ownerType))
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(accent)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s1)
        .background(BookingsPillar.accentBg(forType: ownerType))
        .clipShape(Capsule())
    }

    /// Danger ghost button — design `BtnGhost tone="danger"`: error text + icon,
    /// `errorLight` outline.
    private func dockGhostDanger(title: String, icon: PantopusIcon, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                Icon(icon, size: 16, color: Theme.Color.error)
                Text(title).font(.system(size: 14, weight: .bold))
            }
            .foregroundStyle(Theme.Color.error)
            .frame(maxWidth: .infinity, minHeight: 46)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .strokeBorder(Theme.Color.errorLight, lineWidth: 1)
            )
            .clickTakesAll()
            .pointerHighlight(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
    }

    /// Filled primary button — design `BtnPrimary`: always the brand
    /// `PRIMARY` (`blue600`), never the owner accent. Beside the list on
    /// Business Mode's own tab it is violet, as the row's Approve next to it.
    private func dockPrimary(title: String, icon: PantopusIcon, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                Icon(icon, size: 16, color: Theme.Color.appTextInverse)
                Text(title).font(.system(size: 14, weight: .bold))
            }
            .foregroundStyle(Theme.Color.appTextInverse)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(mainButtonKind == .business ? Theme.Color.businessSolid : Theme.Color.primarySolid)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
    }

    private var loadingView: some View {
        ScrollView {
            // In the booking's two columns where they fit; elsewhere one column in this order.
            WideColumns {
                Shimmer(width: 200, height: 20).schedulingSection(.leading, order: 0)
                Shimmer(width: 150, height: 12).schedulingSection(.leading, order: 1, spacing: Spacing.s3)
                Shimmer(width: 90, height: 22, cornerRadius: Radii.pill).schedulingSection(.leading, order: 2, spacing: Spacing.s3)
                ForEach(0..<3, id: \.self) { index in
                    Shimmer(height: 72, cornerRadius: Radii.xl)
                        .schedulingSection(index < 2 ? .leading : .trailing, order: 3 + index, spacing: Spacing.s3)
                }
                SchedulingSplitOnly { Shimmer(height: 140, cornerRadius: Radii.xl).padding(.top, Spacing.s3) }
                    .schedulingSection(.trailing, order: 6, isFirst: true)
            }
            .wideColumnsMargins()
            .padding(.vertical, Spacing.s4)
        }
        .accessibilityLabel("Loading booking")
    }

    private func errorView(_ message: String) -> some View {
        EmptyState(
            icon: .cloudOff,
            headline: "Couldn't load this booking",
            subcopy: message,
            cta: .init(title: "Try again") { await viewModel.refresh() },
            tint: Theme.Color.errorBg,
            accent: Theme.Color.error
        )
    }
}

#if DEBUG
#Preview("Confirmed") {
    NavigationStack { BookingDetailView(viewModel: .preview(status: "confirmed")) }
}

#Preview("Pending · Business") {
    NavigationStack { BookingDetailView(viewModel: .preview(status: "pending", ownerType: "business")) }
}

#Preview("Cancelled") {
    NavigationStack { BookingDetailView(viewModel: .preview(status: "cancelled", paid: true)) }
}
#endif
