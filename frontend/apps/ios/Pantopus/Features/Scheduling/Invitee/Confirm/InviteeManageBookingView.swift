//
//  InviteeManageBookingView.swift
//  Pantopus
//
//  D4 Manage your booking (Stream I6). Token-authed management built to the
//  Calendarly design: a status badge, the summary card (dimmed/struck for past/
//  cancelled), a Manage action region (Reschedule + soft-destructive Cancel,
//  disabled when the window is closed), the add-to-calendar cluster, and a policy
//  card. Renders loading (skeleton) / loaded / cancelled / past / window-closed /
//  token-expired / error, wrapped in the offline banner.
//

import SwiftUI

// swiftlint:disable:next type_body_length
struct InviteeManageBookingView: View {
    @State private var viewModel: InviteeManageBookingViewModel
    @State private var showAddToCalendar = false
    /// The bill being paid.
    @State private var bill: InvoiceSheetItem?
    @Environment(\.openURL) private var openURL

    init(viewModel: InviteeManageBookingViewModel) {
        _viewModel = State(wrappedValue: viewModel)
    }

    var body: some View {
        @Bindable var viewModel = viewModel
        return content
            .background(Theme.Color.appBg)
            .navigationBarTitleDisplayMode(.inline)
            .bookingPaymentScreen(viewModel.paymentScreen)
            .task { await viewModel.load() }
            .onMoneyChanged { await viewModel.load() }
            .refreshesBookingsOnClose()
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .accessibilityIdentifier("scheduling.inviteeManageBooking")
            .sheet(isPresented: $viewModel.showReschedule) {
                InviteeRescheduleView(
                    viewModel: viewModel.makeRescheduleViewModel(),
                    onClose: { viewModel.showReschedule = false },
                    onRescheduled: { viewModel.didReschedule() }
                )
                // Page-sized on an iPad, so the month and the times sit side by side.
                .presentationSizingPageOnIPad()
            }
            .sheet(isPresented: $viewModel.showCancelSheet) { cancelSheet }
            .invoiceSheet($bill)
            .bookingCalendar(isPresented: $showAddToCalendar, event: viewModel.calendarEvent)
            .navigationDestination(item: $viewModel.chat) { BookingChatScreen(chat: $0).readableColumn() }
            .notBesideList()
            .navigationTitleUnlessBesideList("Your booking")
            .tellsListBeside(booking: viewModel.response)
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            loadingSkeleton
        case .loaded:
            loadedScroll
        case .expired:
            expiredHalo
        case let .error(message):
            errorState(message)
        }
    }

    private var loadedScroll: some View {
        ScrollView {
            // Where the screen holds two phone-wide columns: the booking and its money on the left, what they can do
            // on the right; elsewhere one column in this order.
            WideColumns {
                if viewModel.showsNewTime {
                    LinkNewTimeSection(viewModel: viewModel)
                        .schedulingSection(.leading, order: -1, spacing: Spacing.s3, isFirst: true)
                }
                if let banner = viewModel.inlineBanner {
                    ConfirmBanner(tone: .error, icon: .alertTriangle, title: "Couldn't cancel", message: banner)
                        .schedulingSection(.leading, order: 0, spacing: Spacing.s3, isFirst: !viewModel.showsNewTime)
                }
                SchedulingStatusPill(status: viewModel.pillStatus)
                    .schedulingSection(
                        .leading,
                        order: 1,
                        spacing: Spacing.s3,
                        isFirst: viewModel.inlineBanner == nil && !viewModel.showsNewTime
                    )
                BookingSummaryCard(
                    summary: viewModel.summary,
                    dimmed: viewModel.lifecycle == .cancelled || viewModel.lifecycle == .past,
                    struck: viewModel.lifecycle == .cancelled,
                    hostPrefix: false,
                    showPillar: true
                )
                .schedulingSection(.leading, order: 2, spacing: Spacing.s3)
                if let money = viewModel.response?.money {
                    BookingMoneyCard(money: money, payNow: viewModel.payNow) { bill = InvoiceSheetItem(id: $0) }
                        .schedulingSection(.leading, order: 3, spacing: Spacing.s3)
                }
                // Its link's 90 days are up: the customer who booked it still reads it here (booking links, decision 6).
                if viewModel.response?.readOnly == true {
                    note("This booking is closed.", icon: .lock)
                        .accessibilityIdentifier("scheduling.inviteeManageBooking.readOnly")
                        .schedulingSection(.leading, order: 4, spacing: Spacing.s3)
                }
                if let error = viewModel.payError {
                    Text(error)
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("scheduling.inviteeManageBooking.payError")
                        .schedulingSection(.leading, order: 5, spacing: Spacing.s3)
                }
                if let label = viewModel.messageLabel {
                    // A Group, so each of its rows is a card of its own.
                    Group { messageRow(label) }.schedulingSection(.trailing, order: 6, spacing: Spacing.s3)
                }
                Group { lifecycleSections }.schedulingSection(.trailing, order: 7, spacing: Spacing.s3)
            }
            .wideColumnsMargins(14)
            .padding(.vertical, Spacing.s3)
        }
        .wideColumnsScreen()
    }

    /// What they can do with the booking at this stage (each its own card in `WideColumns`).
    @ViewBuilder
    private var lifecycleSections: some View {
        switch viewModel.lifecycle {
        case .confirmed:
            actionRegion
            policyCard(viewModel.windowClosed ? viewModel.windowClosedPolicySentence : viewModel.policySentence)
        case .pending:
            if let line = viewModel.pendingLine { note(line, icon: .hourglass) }
            if viewModel.offersReschedule || viewModel.offersCancel { actionRegion }
            policyCard(viewModel.policySentence)
        case .past:
            note("This has already happened.", icon: .check)
            if viewModel.canBookAgain {
                actionButton(icon: .rotateCcw, label: "Book again", identifier: "bookAgain") { viewModel.bookAgain() }
            }
            policyCard(nil)
        case .cancelled:
            cancelledBanner
            QuoteJobCard(viewModel: viewModel)
        }
    }

    // MARK: - Action region

    /// "Message Marlow & Co.": a business is written to in its chat, never through its booking page.
    @ViewBuilder
    private func messageRow(_ label: String) -> some View {
        actionButton(icon: .messageCircle, label: label, identifier: "message") {
            Task { await viewModel.messageBusiness() }
        }
        if let error = viewModel.chatError {
            Text(error)
                .scaledFont(12, weight: .semibold)
                .foregroundStyle(Theme.Color.error)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var actionRegion: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ConfirmOverline("Manage")
            if viewModel.offersReschedule {
                actionButton(
                    icon: .calendarClock,
                    label: "Reschedule",
                    sub: "Pick a new time that works for you.",
                    disabled: viewModel.windowClosed,
                    identifier: "reschedule"
                ) { viewModel.tapReschedule() }
            }
            if viewModel.lifecycle == .confirmed {
                actionButton(icon: .calendarPlus, label: "Add to calendar", identifier: "calendar") { showAddToCalendar = true }
            }
            if viewModel.offersCancel {
                actionButton(
                    icon: .xCircle,
                    label: viewModel.isRequest ? "Cancel request" : "Cancel booking",
                    tone: .destructive,
                    disabled: viewModel.windowClosed,
                    identifier: "cancel"
                ) { Task { await viewModel.tapCancel() } }
            }
            if viewModel.windowClosed {
                HStack(alignment: .top, spacing: Spacing.s2) {
                    Icon(.lock, size: 13, color: Theme.Color.warning)
                    Text(viewModel.windowClosedNote)
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.warning)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: Spacing.s0)
                }
                .padding(.horizontal, 2)
            }
        }
    }

    private enum ActionTone { case neutral, destructive }

    private func actionButton(
        icon: PantopusIcon,
        label: String,
        sub: String? = nil,
        tone: ActionTone = .neutral,
        disabled: Bool = false,
        identifier: String,
        action: @escaping () -> Void
    ) -> some View {
        let isErr = tone == .destructive
        let tileBg = disabled ? Theme.Color.appSurfaceSunken
            : (isErr ? Theme.Color.errorBg : viewModel.accentBg)
        let tileFg = disabled ? Theme.Color.appTextMuted : (isErr ? Theme.Color.error : viewModel.accent)
        let labelColor = disabled ? Theme.Color.appTextMuted : (isErr ? Theme.Color.error : Theme.Color.appText)
        let border = disabled ? Theme.Color.appBorder : (isErr ? Theme.Color.errorLight : Theme.Color.appBorderStrong)
        return Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Icon(icon, size: 16, strokeWidth: 2.1, color: tileFg)
                    .frame(width: 32, height: 32)
                    .background(tileBg)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: 1) {
                    Text(label)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(labelColor)
                    if let sub {
                        Text(sub)
                            .font(.system(size: 10.5))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: Spacing.s0)
                if !disabled { Icon(.chevronRight, size: 15, color: Theme.Color.appTextMuted) }
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .strokeBorder(border, lineWidth: 1.5)
            )
            .opacity(disabled ? 0.75 : 1)
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .disabled(false) // keep tappable when window-closed → routes to policy-blocked
        .accessibilityIdentifier("scheduling.inviteeManageBooking.\(identifier)")
    }

    // MARK: - Notes / banners

    private func note(_ text: String, icon: PantopusIcon) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(icon, size: 14, color: Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            Text(text)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s1)
    }

    private var cancelledBanner: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .top, spacing: Spacing.s2) {
                Icon(.xCircle, size: 15, strokeWidth: 2.2, color: Theme.Color.error)
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(viewModel.cancelledOnLabel ?? "This booking was cancelled")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                    if let refund = viewModel.declinedRefund {
                        Text(refund)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if viewModel.canRetryRefund {
                        Button { Task { await viewModel.retryRefund() } } label: {
                            Text(viewModel.actionInFlight ? "Trying again…" : "Try again")
                                .scaledFont(13, weight: .bold)
                                .foregroundStyle(viewModel.accent)
                                .frame(minHeight: 32)
                                .hitArea(vertical: 6)
                                .pointerHighlightsWords()
                        }
                        .buttonStyle(.plain)
                        .disabled(viewModel.actionInFlight)
                        .accessibilityIdentifier("scheduling.inviteeManageBooking.retryRefund")
                    }
                    if let reason = viewModel.cancelReason {
                        Text(reason)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("scheduling.inviteeManageBooking.cancelReason")
                    }
                    if viewModel.canBookAgain {
                        Button { viewModel.bookAgain() } label: {
                            HStack(spacing: Spacing.s1) {
                                Icon(.rotateCcw, size: 13, strokeWidth: 2.3, color: viewModel.accent)
                                Text("Book again")
                                    .font(.system(size: 12, weight: .bold))
                                    .foregroundStyle(viewModel.accent)
                            }
                            .pointerHighlightsWords()
                            .hitAreaOnBigScreens(horizontal: Spacing.s2, vertical: 15)
                        }
                        .buttonStyle(.plain)
                        .padding(.top, Spacing.s1)
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .fill(Theme.Color.errorBg)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .strokeBorder(Theme.Color.errorLight, lineWidth: 1)
                )
        )
    }

    /// What the change rules are, where there are any, and the host to write to: a business has its own Message row.
    @ViewBuilder
    private func policyCard(_ text: String?) -> some View {
        if text != nil || !viewModel.isBusiness { policyBox(text) }
    }

    private func policyBox(_ text: String?) -> some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.info, size: 14, color: Theme.Color.appTextSecondary)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if let text {
                    Text(text)
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextStrong)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if !viewModel.isBusiness {
                    Button { viewModel.contactHost(openURL) } label: {
                        HStack(spacing: Spacing.s1) {
                            Icon(.mail, size: 12, strokeWidth: 2.2, color: viewModel.accent)
                            Text("Contact \(viewModel.hostContactName)")
                                .font(.system(size: 11.5, weight: .bold))
                                .foregroundStyle(viewModel.accent)
                        }
                        .pointerHighlightsWords()
                        .hitAreaOnBigScreens(horizontal: Spacing.s2, vertical: 15)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("scheduling.inviteeManageBooking.contactHost")
                }
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .fill(Theme.Color.appSurfaceSunken)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                )
        )
    }

    // MARK: - Token expired

    private var expiredHalo: some View {
        VStack(spacing: Spacing.s4) {
            Spacer(minLength: Spacing.s0)
            ZStack {
                Circle().fill(Theme.Color.warningBg).frame(width: 96, height: 96).opacity(0.6)
                Circle()
                    .fill(Theme.Color.warningBg)
                    .frame(width: 74, height: 74)
                    .overlay(Circle().strokeBorder(Theme.Color.warningLight, lineWidth: 2))
                    .overlay(Icon(.link, size: 32, strokeWidth: 1.9, color: Theme.Color.warning))
            }
            VStack(spacing: Spacing.s2) {
                Text("This link has expired")
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text("For your security, manage links expire after a while. Request a fresh one and we'll email it to you.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 240)
            }
            Spacer(minLength: Spacing.s0)
            VStack(spacing: Spacing.s2) {
                ConfirmPrimaryButton(label: "Request a new link", icon: .mail, accent: Theme.Color.primary600) {
                    viewModel.contactHost(openURL)
                }
                Button { viewModel.contactHost(openURL) } label: {
                    Text("Contact host")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextStrong)
                        .frame(maxWidth: .infinity)
                        .frame(height: 38)
                        .clickTakesAll()
                        .pointerHighlight()
                        .hitAreaOnBigScreens(vertical: 3)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("scheduling.inviteeManageBooking.expiredContactHost")
            }
            .centeredNoteWidth()
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s4)
        }
        .centeredClearOfFold()
        .padding(.horizontal, Spacing.s5)
    }

    // MARK: - Cancel

    private var cancelSheet: some View {
        CancelBookingSheet(
            eventRecap: viewModel.eventRecap,
            refund: viewModel.cancelText,
            policySentence: viewModel.isBusiness ? nil : viewModel.policySentence,
            isCancelling: viewModel.actionInFlight,
            onConfirm: { reason in Task { await viewModel.cancel(reason: reason) } },
            onKeep: { viewModel.showCancelSheet = false }
        )
        .presentationDetentsFittingContentOnIPad([.fraction(0.65), .large], dragIndicator: .visible)
    }

    // MARK: - Loading / error

    private var loadingSkeleton: some View {
        ScrollView {
            WideColumns {
                Shimmer(width: 96, height: 24, cornerRadius: Radii.pill)
                    .schedulingSection(.leading, order: 0, spacing: Spacing.s3)
                Shimmer(height: 150, cornerRadius: Radii.xl).schedulingSection(.leading, order: 1, spacing: Spacing.s3)
                Shimmer(width: 70, height: 12).schedulingSection(.trailing, order: 2, spacing: Spacing.s3)
                Shimmer(height: 56, cornerRadius: Radii.lg).schedulingSection(.trailing, order: 3, spacing: Spacing.s3)
                Shimmer(height: 56, cornerRadius: Radii.lg).schedulingSection(.trailing, order: 4, spacing: Spacing.s3)
            }
            .wideColumnsMargins(14)
            .padding(.vertical, Spacing.s3)
        }
        .wideColumnsScreen()
        .accessibilityLabel("Loading your booking")
    }

    private func errorState(_ message: String) -> some View {
        VStack {
            Spacer(minLength: Spacing.s0)
            EmptyState(
                icon: .alertTriangle,
                headline: message,
                subcopy: "Check your connection and try again.",
                cta: .init(title: "Try again") { await viewModel.refresh() }
            )
            Spacer(minLength: Spacing.s0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

#if DEBUG
#Preview("Confirmed") {
    NavigationStack { InviteeManageBookingView(viewModel: .previewConfirmed()) }
}

#Preview("Window closed") {
    NavigationStack { InviteeManageBookingView(viewModel: .previewWindowClosed()) }
}

#Preview("Cancelled") {
    NavigationStack { InviteeManageBookingView(viewModel: .previewCancelled()) }
}

#Preview("Expired") {
    NavigationStack { InviteeManageBookingView(viewModel: .previewExpired()) }
}
#endif
