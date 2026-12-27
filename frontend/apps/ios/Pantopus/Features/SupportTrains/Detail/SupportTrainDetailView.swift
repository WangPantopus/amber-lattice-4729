//
//  SupportTrainDetailView.swift
//  Pantopus
//
//  A10.9 — Participant-facing Support Train detail screen. Distinct
//  from the organizer review queue (`ReviewSignupsView`). Composes
//  the bespoke recipient + type-dates cards, the shared `SlotCalendar`
//  primitive, two row stacks, and a sticky dock that flips between a
//  single `Sign up for a slot` CTA (populated) and a split
//  `Send a card` / `Join as backup` pair (fully covered).
//

// swiftlint:disable file_length type_body_length

import SwiftUI

@MainActor
public struct SupportTrainDetailView: View {
    @State private var viewModel: SupportTrainDetailViewModel
    private let onBack: @MainActor () -> Void
    private let onOpenManage: (@MainActor () -> Void)?
    private let onShare: (@MainActor () -> Void)?
    private let onSignUp: (@MainActor () -> Void)?
    private let onEditSlot: (@MainActor (SlotRowContent) -> Void)?
    /// Opens Edit signup for the helper's own signup, with the train's zone (B1).
    private let onEditSignup: (@MainActor (SupportTrainReservationDTO, String?) -> Void)?
    private let onSendCard: (@MainActor () -> Void)?
    private let onJoinAsBackup: (@MainActor () -> Void)?
    private let onMessageHost: (@MainActor (HostedByFooter) -> Void)?
    /// Opens the train's group chat (shown only to people in it).
    private let onOpenChat: (@MainActor (InboxConversationDestination) -> Void)?
    /// Opens a person's profile (the host's, from their photo).
    private let onOpenProfile: (@MainActor (String) -> Void)?
    private let isOrganizer: Bool

    public init(
        viewModel: SupportTrainDetailViewModel,
        isOrganizer: Bool = false,
        onBack: @escaping @MainActor () -> Void = {},
        onOpenManage: (@MainActor () -> Void)? = nil,
        onShare: (@MainActor () -> Void)? = nil,
        onSignUp: (@MainActor () -> Void)? = nil,
        onEditSlot: (@MainActor (SlotRowContent) -> Void)? = nil,
        onEditSignup: (@MainActor (SupportTrainReservationDTO, String?) -> Void)? = nil,
        onSendCard: (@MainActor () -> Void)? = nil,
        onJoinAsBackup: (@MainActor () -> Void)? = nil,
        onMessageHost: (@MainActor (HostedByFooter) -> Void)? = nil,
        onOpenChat: (@MainActor (InboxConversationDestination) -> Void)? = nil,
        onOpenProfile: (@MainActor (String) -> Void)? = nil
    ) {
        _viewModel = State(initialValue: viewModel)
        self.isOrganizer = isOrganizer
        self.onBack = onBack
        self.onOpenManage = onOpenManage
        self.onShare = onShare
        self.onSignUp = onSignUp
        self.onEditSlot = onEditSlot
        self.onEditSignup = onEditSignup
        self.onSendCard = onSendCard
        self.onJoinAsBackup = onJoinAsBackup
        self.onMessageHost = onMessageHost
        self.onOpenChat = onOpenChat
        self.onOpenProfile = onOpenProfile
    }

    /// Confirm target for "Leave this slot" — RN gates the cancel behind
    /// an alert naming the slot (`src/app/support-trains/[id].tsx:331`).
    @State private var pendingLeave: SlotRowContent?
    @State private var sendingInChat: ChatItemRef?
    @State private var isReporting = false
    /// Confirm target for "Mark delivered" on a slot whose day hasn't come yet.
    @State private var pendingEarlyDelivery: SlotRowContent?
    /// Sections whose "See all N" was tapped.
    @State private var expandedSections: Set<String> = []
    /// The screen's width, for a big screen's two panes (`twoPanes`).
    @State private var screenWidth: CGFloat = 0
    /// The open iPhone Duo's fold where it runs down the screen (held sideways): the two panes meet there.
    @State private var hinge: PlaceHinge?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.besideList) private var besideList

    /// An iPad window or the open iPhone Duo wide enough for two phone-wide columns (founder, 2026-11-23: "take
    /// advantage of the iPad screen"; 2026-12-20: the Duo too): the train itself (who it's for, the train, Good to
    /// know, the calendar) in a side pane with its Sign up, beside the updates and dates. Phones, the Duo closed or held
    /// upright, narrow iPad windows and the accessibility text sizes keep the one column.
    private var twoPanes: Bool {
        WideLayout.splits(width: screenWidth, dynamicTypeSize: dynamicTypeSize)
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            topBar
                .topBarSpansWindow()
            content
        }
        .background(Theme.Color.appBg)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { screenWidth = $0 }
        .readsPlaceHinge($hinge)
        // Where both panes fit (an iPad window, the open Duo held sideways) the screen takes the window's whole width.
        .readableColumnWidens(
            from: WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize ? WideLayout.minimumScreenWidth : .infinity
        )
        .accessibilityIdentifier("supportTrainDetail")
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .onDisappear { viewModel.suspend() }
        // Someone took or left a slot (`supporttrain:{id}`): the open train re-reads.
        .refreshesOnStoreChange(
            affects: { viewModel.isAffected(by: $0) },
            recheckOnAttach: true,
            onBackground: {
                viewModel.suspend()
                return true
            },
            perform: { await viewModel.refreshFromSignal() }
        )
        .onChange(of: listedFacts) { old, new in
            if old != nil, new != nil { besideList?.itemChanged() }
        }
        .overlay(alignment: .bottom) { toastOverlay }
        .refreshFailureToast($viewModel.refreshFailureMessage)
        .modifier(ReportsSupportTrain(trainId: viewModel.trainId, isPresented: $isReporting, toast: $viewModel.toast))
        .sheet(item: $viewModel.reserveSelection, onDismiss: { viewModel.dismissReserve() }, content: { selection in
            reserveSheet(selection)
        })
        .alert(
            "Leave this slot?",
            isPresented: Binding(
                get: { pendingLeave != nil },
                set: { if !$0 { pendingLeave = nil } }
            ),
            presenting: pendingLeave
        ) { row in
            Button("Keep signup", role: .cancel) { pendingLeave = nil }
            Button("Leave slot", role: .destructive) {
                let reservationId = row.reservationId
                pendingLeave = nil
                guard let reservationId else { return }
                Task { await viewModel.leaveSlot(reservationId: reservationId, reason: nil) }
            }
        } message: { row in
            Text("Leave \(row.title) on \(row.dayLabel) \(row.dateLabel)? This reopens the date for someone else.")
        }
        .alert(
            "Mark delivered early?",
            isPresented: Binding(
                get: { pendingEarlyDelivery != nil },
                set: { if !$0 { pendingEarlyDelivery = nil } }
            ),
            presenting: pendingEarlyDelivery
        ) { row in
            Button("Not yet", role: .cancel) { pendingEarlyDelivery = nil }
            Button("Mark delivered") {
                let reservationId = row.reservationId
                pendingEarlyDelivery = nil
                guard let reservationId else { return }
                Task { await viewModel.markDelivered(reservationId: reservationId) }
            }
        } message: { row in
            Text("This slot is for \(row.slotDayLabel ?? "a later day"). The organizer will be told it was delivered.")
        }
        .alert(
            viewModel.actionErrorTitle,
            isPresented: Binding(
                get: { viewModel.actionError != nil },
                set: { if !$0 { viewModel.acknowledgeActionError() } }
            )
        ) {
            Button("OK", role: .cancel) { viewModel.acknowledgeActionError() }
        } message: {
            Text(viewModel.actionError ?? "")
        }
    }

    /// What the trains list shows of this train: a change here (a date taken or left) reads the rows beside it again.
    /// Nil until the server answered: the kept copy that shows first names no role, so the answer isn't a change.
    private var listedFacts: [String]? {
        guard viewModel.recipientDetailsAvailable else { return nil }
        return viewModel.currentContent.map { content in
            ["\(content.typeDates.slotsFilled) of \(content.typeDates.slotsTotal)", content.viewerRole.rawValue]
        }
    }

    private func reserveSheet(_ selection: ReserveSheetSelection) -> some View {
        // Keep the same sheet alive even when access is refused. Removing it
        // would discard the helper's unsent fields and leave a blank modal.
        let content = viewModel.currentContent
        return ReserveSlotSheet(
            selection: selection,
            options: content?.reserveOptions ?? [],
            context: content?.reserveContext ?? ReserveSheetContext(
                enabledModes: [], restrictionChips: [], contactlessPreferred: false
            ),
            isSubmitting: viewModel.isSubmitting,
            recipientDetailsAvailable: viewModel.recipientDetailsAvailable,
            onRetryRecipientDetails: { Task { await viewModel.refresh() } },
            onSubmit: { slotId, body in
                await viewModel.reserve(slotId: slotId, body: body)
            },
            onClose: { viewModel.dismissReserve() }
        )
        // A card as wide as the calendar and the dates beside it, as tall as the step, in the middle of an iPad window; a
        // full sheet on a phone, as before.
        .presentationSizingPageFittedOnIPad([.large])
    }

    @ViewBuilder
    private var toastOverlay: some View {
        if let toast = viewModel.toast {
            Text(toast)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextInverse)
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s2)
                .background(Capsule().fill(Theme.Color.appText))
                // Dark under white words in dark mode too (appText is near white there).
                .environment(\.colorScheme, .light)
                .padding(.bottom, Spacing.s12)
                .task(id: toast) {
                    try? await Task.sleep(nanoseconds: 2_500_000_000)
                    viewModel.acknowledgeToast()
                }
                .transition(.opacity)
                // Half folded like a book, the Duo shows it on the page beside the fold.
                .besideFoldKeepingSize()
                .accessibilityIdentifier("supportTrainDetailToast")
        }
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            loadingShell
        case let .loaded(loaded):
            loadedBody(loaded)
        case let .error(message):
            errorShell(message)
        }
    }

    @ViewBuilder
    private func loadedBody(_ content: SupportTrainDetailContent) -> some View {
        if twoPanes {
            twoPaneBody(content)
        } else {
            VStack(spacing: Spacing.s0) {
                ScrollView(.vertical, showsIndicators: true) {
                    LazyVStack(alignment: .leading, spacing: Spacing.s0) {
                        bannerSection(content)
                        recipientSection(content)
                        trainSection(content)
                        helperDetailsSection(content)

                        if !content.updates.isEmpty {
                            updatesSection(content.updates)
                        }

                        calendarSection(content)

                        if content.viewerRole == .recipient {
                            recipientDeliveries
                        }

                        slotSections(content, columns: 1)
                        addressSection(content)
                        chatAndHostSection(content)

                        Spacer().frame(height: Spacing.s3)
                    }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.bottom, Spacing.s6)
                }
                .background(Theme.Color.appBg)
                .refreshable { await viewModel.refresh() }

                if content.typeDates.slotsTotal > 0, hasDock(content.dock) {
                    dock(content.dock)
                }
            }
        }
    }

    /// The two panes: the train itself in a side pane with its Sign up (or Manage) under it, so the main action stays
    /// in reach however far the dates scroll; the updates, dates, address and host beside it, in a comfortable width,
    /// the dates two across where the pane holds two rows. Each pane scrolls on its own. On the open Duo they meet at
    /// its fold.
    private func twoPaneBody(_ content: SupportTrainDetailContent) -> some View {
        let panes = DetailPanes(width: screenWidth, hinge: hinge)
        return HStack(alignment: .top, spacing: Spacing.s0) {
            VStack(spacing: Spacing.s0) {
                ScrollView(.vertical, showsIndicators: true) {
                    VStack(alignment: .leading, spacing: Spacing.s0) {
                        bannerSection(content)
                        recipientSection(content)
                        trainSection(content)
                        helperDetailsSection(content)
                        calendarSection(content)
                    }
                    .padding(.horizontal, Spacing.s5)
                    .padding(.bottom, Spacing.s6)
                }
                .refreshable { await viewModel.refresh() }

                if content.typeDates.slotsTotal > 0, hasDock(content.dock) {
                    dock(content.dock)
                }
            }
            .frame(width: panes.leading)

            foldGap(panes)
            Rectangle()
                .fill(Theme.Color.appBorderSubtle)
                .frame(width: 1)
                .accessibilityHidden(true)

            ScrollView(.vertical, showsIndicators: true) {
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    if !content.updates.isEmpty {
                        updatesSection(content.updates)
                    }

                    if content.viewerRole == .recipient {
                        recipientDeliveries
                    }

                    slotSections(content, columns: panes.slotColumns)
                    addressSection(content)
                    chatAndHostSection(content)

                    Spacer().frame(height: Spacing.s3)
                }
                .frame(maxWidth: DetailPanes.trailingContentWidth)
                .padding(.horizontal, panes.trailingMargin)
                .padding(.bottom, Spacing.s6)
                .frame(maxWidth: .infinity)
            }
            .refreshable { await viewModel.refresh() }
        }
        .background(Theme.Color.appBg)
    }

    /// Over the Duo's fold: the updates and dates start past it.
    @ViewBuilder
    private func foldGap(_ panes: DetailPanes) -> some View {
        if panes.foldGap > 0 {
            Color.clear.frame(width: panes.foldGap)
        }
    }

    // MARK: - Sections (one column, or a big screen's two panes)

    @ViewBuilder
    private func bannerSection(_ content: SupportTrainDetailContent) -> some View {
        if let banner = content.celebrationBanner {
            CelebrationBanner(content: banner)
                .padding(.top, Spacing.s3)
                .padding(.bottom, Spacing.s1)
        }
    }

    @ViewBuilder
    private func recipientSection(_ content: SupportTrainDetailContent) -> some View {
        overline("For")
        // The last details stay on screen while they are checked again (B5); only the exact
        // address and instructions wait for the fresh read.
        RecipientCard(content: content.recipient)
        if !viewModel.recipientDetailsAvailable {
            HStack(spacing: Spacing.s2) {
                Text("Checking for the latest details…")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Spacer(minLength: Spacing.s2)
                Button { Task { await viewModel.refresh() } } label: {
                    Text("Refresh").pointerHighlight(outset: Spacing.s2).mailTapReach(horizontal: Spacing.s2, vertical: 14)
                }
                .font(.system(size: 12.5, weight: .semibold))
                .accessibilityIdentifier("supportTrainRetryDetails")
            }
            .padding(.top, Spacing.s2)
        }
    }

    @ViewBuilder
    private func trainSection(_ content: SupportTrainDetailContent) -> some View {
        overline("The train")
        TypeDatesCard(content: content.typeDates)
    }

    @ViewBuilder
    private func helperDetailsSection(_ content: SupportTrainDetailContent) -> some View {
        if !content.helperDetails.isEmpty {
            overline("Good to know")
            helperDetailsCard(content.helperDetails)
        }
    }

    @ViewBuilder
    private func calendarSection(_ content: SupportTrainDetailContent) -> some View {
        overline("Slot calendar")
        calendarCard(days: content.calendarDays)
    }

    /// The row stacks; `columns` 2 lays each section's rows two across (the iPad's wide pane).
    private func slotSections(_ content: SupportTrainDetailContent, columns: Int) -> some View {
        ForEach(content.sections) { section in
            let expanded = expandedSections.contains(section.id)
            overline(
                section.overline,
                action: section.actionLabel.map { expanded ? "Show fewer" : $0 }
            ) { toggleSection(section.id) }
            slotRows(expanded ? section.rows + section.moreRows : section.rows, content: content, columns: columns)
        }
    }

    @ViewBuilder
    private func slotRows(_ rows: [SlotRowContent], content: SupportTrainDetailContent, columns: Int) -> some View {
        if columns > 1 {
            LazyVGrid(
                columns: Array(
                    repeating: GridItem(.flexible(), spacing: Spacing.s3, alignment: .top),
                    count: columns
                ),
                alignment: .leading,
                spacing: Spacing.s2
            ) {
                ForEach(rows) { row in
                    slotRowStack(row, content: content)
                }
            }
        } else {
            VStack(spacing: Spacing.s2) {
                ForEach(rows) { row in
                    slotRowStack(row, content: content)
                }
            }
        }
    }

    private func slotRowStack(_ row: SlotRowContent, content: SupportTrainDetailContent) -> some View {
        VStack(spacing: Spacing.s2) {
            SlotRow(
                content: row,
                onSignUp: signUpAction(for: row),
                onEdit: editAction(for: row),
                showsSignUp: content.viewerRole != .recipient
            )
            commitmentActions(for: row, content: content)
        }
    }

    @ViewBuilder
    private func addressSection(_ content: SupportTrainDetailContent) -> some View {
        if let address = content.exactAddress {
            overline("Delivery address")
            exactAddressCard(address, instructions: content.deliveryInstructions)
        } else if content.viewerRole != .viewer, content.viewerRole != .recipient {
            // Organizers and helpers coordinate delivery; recipients don't head out.
            overline("Delivery address")
            Text(content.viewerRole.isOrganizer
                ? "No delivery address is available for this train. Coordinate delivery details with your helpers."
                : "Delivery details aren't available yet. Contact the organizer before heading out.")
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityIdentifier("supportTrainAddressUnavailable")
        }
    }

    @ViewBuilder
    private func chatAndHostSection(_ content: SupportTrainDetailContent) -> some View {
        if let openChat = openChatAction(content) {
            GroupChatRow(onOpen: openChat)
                .padding(.top, Spacing.s3)
        }

        HostedByRow(content: content.hostedBy, onMessageHost: messageHostAction(content), onOpenProfile: hostProfile(content))
            .padding(.top, Spacing.s3)
    }

    /// Organizers see Manage; the flag also comes from the loaded train, so a
    /// host that can't know the viewer's role still shows it.
    private var viewerIsOrganizer: Bool {
        if isOrganizer { return true }
        if case let .loaded(content) = viewModel.state { return content.viewerRole.isOrganizer }
        return false
    }

    /// The host's profile, from their photo, when the train names its organizer's account.
    private func hostProfile(_ content: SupportTrainDetailContent) -> (@MainActor () -> Void)? {
        guard let onOpenProfile, let userId = content.hostedBy.organizerUserId else { return nil }
        return { onOpenProfile(userId) }
    }

    /// "Message the host": only for non-organizers, and only when the train
    /// names its organizer's account.
    private func messageHostAction(_ content: SupportTrainDetailContent) -> (@MainActor () -> Void)? {
        guard !content.viewerRole.isOrganizer, let onMessageHost,
              content.hostedBy.organizerUserId != nil else { return nil }
        return { onMessageHost(content.hostedBy) }
    }

    /// The train's group chat: for the people in it (the train names its room
    /// only to them), opened under the train's title.
    private func openChatAction(_ content: SupportTrainDetailContent) -> (@MainActor () -> Void)? {
        guard let onOpenChat, let roomId = content.chatRoomId, !roomId.isEmpty else { return nil }
        let title = content.typeDates.title
        return {
            onOpenChat(InboxConversationDestination(
                mode: .room(id: roomId),
                displayName: title,
                initials: Self.initials(from: title),
                identityKind: nil,
                verified: false
            ))
        }
    }

    /// The person's letters, also in "Meals for Ana Vale", as the app names a train.
    private static func initials(from name: String) -> String {
        let words = SupportTrainDetailViewModel.personNamed(in: name).split(separator: " ").prefix(2)
        let letters = words.compactMap { $0.first.map(String.init) }
        let joined = letters.joined().uppercased()
        return joined.isEmpty ? "?" : joined
    }

    /// A fully covered train has no dock unless the host wires Send a card
    /// or Join as backup (neither has a backend route yet).
    private func hasDock(_ dock: SupportTrainDock) -> Bool {
        switch dock {
        case .signUp, .closed: true
        case .sendCardAndBackup: onSendCard != nil || onJoinAsBackup != nil
        case .manage: onOpenManage != nil
        case .noDock: false
        }
    }

    private func signUpAction(for row: SlotRowContent) -> (@MainActor () -> Void)? {
        guard row.state == .open, !signupsClosed, viewModel.recipientDetailsAvailable else { return nil }
        return {
            viewModel.startReserve(slotId: row.slotId)
            onSignUp?()
        }
    }

    /// Helper-side actions under the viewer's own commitment rows —
    /// `POST …/deliver` and `POST …/cancel` with `helper_reason`
    /// (RN `handleLeaveSlot`, `src/app/support-trains/[id].tsx:322`).
    /// Organizers get `POST …/confirm` on their delivered row; recipients use the delivery-review section.
    @ViewBuilder
    private func commitmentActions(
        for row: SlotRowContent,
        content: SupportTrainDetailContent
    ) -> some View {
        if row.mine, let reservationId = row.reservationId {
            HStack(spacing: Spacing.s2) {
                if row.canMarkDelivered {
                    rowActionButton(
                        title: "Mark delivered",
                        icon: .check,
                        identifier: "supportTrainMarkDeliveredButton"
                    ) {
                        if row.isBeforeSlotDay {
                            pendingEarlyDelivery = row
                        } else {
                            Task { await viewModel.markDelivered(reservationId: reservationId) }
                        }
                    }
                }
                if row.reservationStatus == "delivered", content.viewerRole.isOrganizer {
                    rowActionButton(
                        title: "Confirm delivery",
                        icon: .checkCircle,
                        identifier: "supportTrainConfirmDeliveryButton"
                    ) {
                        Task { await viewModel.confirmDelivery(reservationId: reservationId) }
                    }
                }
                if row.canLeaveSlot {
                    rowActionButton(
                        title: "Leave slot",
                        icon: .x,
                        identifier: "supportTrainLeaveSlotButton",
                        destructive: true
                    ) {
                        pendingLeave = row
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
            .padding(.bottom, Spacing.s1)
        }
    }

    @ViewBuilder
    private var recipientDeliveries: some View {
        overline("Deliveries to confirm")
        if let error = viewModel.deliveryLoadError {
            Text(error)
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appTextSecondary)
            rowActionButton(title: "Try again", icon: .refreshCw, identifier: "supportTrainDeliveriesRetry") {
                Task { await viewModel.refresh() }
            }
        } else if let rows = viewModel.deliveryRows {
            if rows.isEmpty {
                Text("No deliveries awaiting your confirmation.")
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            ForEach(rows) { row in
                SlotRow(content: row)
                rowActionButton(
                    title: "Confirm delivery",
                    icon: .checkCircle,
                    identifier: "supportTrainRecipientConfirm-\(row.id)"
                ) {
                    Task { await viewModel.confirmDelivery(reservationId: row.id) }
                }
            }
        } else {
            Text("Loading deliveries…")
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private func rowActionButton(
        title: String,
        icon: PantopusIcon,
        identifier: String,
        destructive: Bool = false,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                Icon(icon, size: 13, color: destructive ? Theme.Color.error : Theme.Color.appText)
                Text(title)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(destructive ? Theme.Color.error : Theme.Color.appText)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(height: 34)
            .background(destructive ? Theme.Color.errorBg : Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(destructive ? Theme.Color.errorLight : Theme.Color.appBorder, lineWidth: 1)
            )
            .pointerLift(cornerRadius: Radii.md)
            .mailTapReach(vertical: 5)
        }
        .buttonStyle(.plain)
        .disabled(viewModel.isSubmitting)
        .accessibilityIdentifier(identifier)
    }

    /// The organizers' updates, newest first. The latest shows; "See all N" lists the rest here.
    /// A helper opening the train from an update notification finds it near the top.
    @ViewBuilder
    private func updatesSection(_ updates: [TrainUpdateCard]) -> some View {
        let expanded = expandedSections.contains("updates")
        overline(
            "Updates",
            action: updates.count > 1 ? (expanded ? "Show fewer" : "See all \(updates.count)") : nil
        ) { toggleSection("updates") }
        VStack(spacing: Spacing.s2) {
            ForEach(expanded ? updates : Array(updates.prefix(1))) { update in
                updateCard(update)
            }
        }
    }

    private func updateCard(_ update: TrainUpdateCard) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Text(update.author)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                if let time = update.timeLabel {
                    Text(time)
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
            Text(update.body)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("supportTrainUpdateCard")
    }

    /// The exact address only ever renders from the server payload — it
    /// is re-fetched (and re-gated) on every load, never cached locally.
    private func exactAddressCard(_ address: String, instructions: String?) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                Icon(.mapPin, size: 15, color: Theme.Color.primaryInk)
                Text(address)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }
            if let instructions, !instructions.isEmpty {
                Text(instructions)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            // Directions and a copy, so a helper doesn't retype the address (B16).
            HStack(spacing: Spacing.s2) {
                rowActionButton(title: "Directions", icon: .navigation, identifier: "supportTrainAddressDirections") {
                    // URLComponents encodes "&" and "#" inside the value (.urlQueryAllowed left them in); "+" is
                    // encoded by hand, or Maps reads it as a space.
                    var components = URLComponents(string: "https://maps.apple.com/")
                    components?.queryItems = [URLQueryItem(name: "daddr", value: address)]
                    let encoded = components?.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
                    components?.percentEncodedQuery = encoded
                    if let url = components?.url { UIApplication.shared.open(url) }
                }
                rowActionButton(title: "Copy", icon: .copy, identifier: "supportTrainAddressCopy") {
                    UIPasteboard.general.string = address
                    viewModel.toast = "Address copied"
                }
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityIdentifier("supportTrainExactAddressCard")
    }

    private func helperDetailsCard(_ lines: [SupportTrainDetailContent.HelperDetailLine]) -> some View {
        HelperDetailsCard(lines: lines)
    }

    private func editAction(for row: SlotRowContent) -> (@MainActor () -> Void)? {
        guard row.mine else { return nil }
        if let onEditSignup, let reservation = viewModel.editableReservation(id: row.reservationId) {
            let zone = viewModel.trainTimeZoneId
            return { onEditSignup(reservation, zone) }
        }
        guard let onEditSlot else { return nil }
        return { onEditSlot(row) }
    }

    private func toggleSection(_ id: String) {
        if expandedSections.contains(id) {
            expandedSections.remove(id)
        } else {
            expandedSections.insert(id)
        }
    }

    private func overline(_ label: String, action: String? = nil, onAction: @escaping () -> Void = {}) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label)
                .font(.system(size: 10.5, weight: .bold))
                .textCase(.uppercase)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s2)
            if let action {
                // "See all N" lists the rest of the section here; "Show fewer" folds it back.
                Button(action: onAction) {
                    Text(action)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .pointerHighlight(outset: Spacing.s2)
                        // Tap area 44 pt tall without moving the header row: pad the hit shape out, take the padding back.
                        .padding(.horizontal, 8)
                        .padding(.vertical, 15)
                        .contentShape(Rectangle())
                        .padding(.horizontal, -8)
                        .padding(.vertical, -15)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(action) \(label)")
                .accessibilityIdentifier("supportTrainSeeAll-\(label)")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, Spacing.s4)
        .padding(.bottom, Spacing.s2)
    }

    private func calendarCard(days: [SlotCalendarDay]) -> some View {
        VStack {
            SlotCalendar(days: days) { _ in
                if !signupsClosed { viewModel.startReserve() }
            }
            .disabled(!viewModel.recipientDetailsAvailable)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .center)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .pantopusShadow(.sm)
    }

    private func dock(_ dock: SupportTrainDock) -> some View {
        VStack(spacing: Spacing.s0) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            Group {
                switch dock {
                case let .signUp(label):
                    PrimarySignUpCTA(
                        label: viewModel.recipientDetailsAvailable ? label : "Refresh to sign up",
                        isEnabled: viewModel.recipientDetailsAvailable
                    ) {
                        viewModel.startReserve()
                        onSignUp?()
                    }
                case .sendCardAndBackup:
                    SplitCoveredDock(onSendCard: onSendCard, onJoinAsBackup: onJoinAsBackup)
                case let .closed(reason):
                    PrimarySignUpCTA(label: reason, isEnabled: false) {}
                case .manage:
                    PrimarySignUpCTA(label: "Manage train", isEnabled: true) { onOpenManage?() }
                        .accessibilityIdentifier("supportTrainDetailManageCTA")
                case .noDock:
                    EmptyView()
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
        }
        .background(Theme.Color.appBg)
    }

    @ViewBuilder
    private var loadingShell: some View {
        if twoPanes {
            twoPaneLoadingShell
        } else {
            oneColumnLoadingShell
        }
    }

    /// The loading shapes in the two panes, where the loaded train will be.
    private var twoPaneLoadingShell: some View {
        let panes = DetailPanes(width: screenWidth, hinge: hinge)
        return HStack(alignment: .top, spacing: Spacing.s0) {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Shimmer(height: 100, cornerRadius: Radii.lg).padding(.top, Spacing.s3)
                Shimmer(height: 130, cornerRadius: Radii.lg)
                Shimmer(height: 240, cornerRadius: Radii.lg)
                Spacer(minLength: Spacing.s0)
            }
            .padding(.horizontal, Spacing.s5)
            .frame(width: panes.leading)
            foldGap(panes)
            Rectangle()
                .fill(Theme.Color.appBorderSubtle)
                .frame(width: 1)
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Shimmer(height: 64, cornerRadius: Radii.lg).padding(.top, Spacing.s3)
                Shimmer(height: 64, cornerRadius: Radii.lg)
                Shimmer(height: 64, cornerRadius: Radii.lg)
                Spacer(minLength: Spacing.s0)
            }
            .frame(maxWidth: DetailPanes.trailingContentWidth)
            .padding(.horizontal, panes.trailingMargin)
            .frame(maxWidth: .infinity)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("supportTrainDetailLoading")
    }

    private var oneColumnLoadingShell: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Shimmer(height: 100, cornerRadius: Radii.lg).padding(.top, Spacing.s3)
                Shimmer(height: 130, cornerRadius: Radii.lg)
                Shimmer(height: 240, cornerRadius: Radii.lg)
                Shimmer(height: 64, cornerRadius: Radii.lg)
                Shimmer(height: 64, cornerRadius: Radii.lg)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s8)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("supportTrainDetailLoading")
    }

    private func errorShell(_ message: String) -> some View {
        EmptyState(
            icon: .alertCircle,
            headline: "Couldn't load support train",
            subcopy: message,
            cta: EmptyState.CTA(title: "Try again") { await viewModel.refresh() }
        )
        .accessibilityIdentifier("supportTrainDetailError")
    }

    private var signupsClosed: Bool {
        guard case let .loaded(content) = viewModel.state, case .closed = content.dock else { return false }
        return true
    }

    private var manageAction: (@MainActor () -> Void)? {
        guard viewerIsOrganizer, let onOpenManage else { return nil }
        return onOpenManage
    }

    /// Somebody else's train, once it is read.
    private var reportAction: (@MainActor () -> Void)? {
        guard case .loaded = viewModel.state, !viewerIsOrganizer else { return nil }
        return { isReporting = true }
    }

    private var loadedMessageHostAction: (@MainActor () -> Void)? {
        guard case let .loaded(content) = viewModel.state else { return nil }
        return messageHostAction(content)
    }

    private func moreMenu(
        manage: (@MainActor () -> Void)?,
        messageHost: (@MainActor () -> Void)?,
        report: (@MainActor () -> Void)?
    ) -> some View {
        Menu {
            if let manage {
                Button(action: manage) {
                    Label("Manage signups", systemImage: "list.bullet.rectangle")
                }
            }
            if let messageHost {
                Button(action: messageHost) {
                    Label("Message the host", systemImage: "message")
                }
            }
            if let report {
                Button(action: report) {
                    Label("Report", systemImage: "flag")
                }
                .accessibilityIdentifier("supportTrainDetail.report")
            }
        } label: {
            Icon(.moreHorizontal, size: 22, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .accessibilityLabel("More options")
        .accessibilityIdentifier("supportTrainDetailMoreButton")
    }

    // MARK: - Top bar

    private var topBar: some View {
        HStack(spacing: Spacing.s2) {
            Button(action: onBack) {
                Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("supportTrainDetailBackButton")
            .backHiddenBesideList()

            Spacer(minLength: Spacing.s0)

            Text("Support train")
                .pantopusTextStyle(.small)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)

            Spacer(minLength: Spacing.s0)

            if let onShare {
                Menu {
                    SendInChatRow(ref: ChatItemRef(kind: "support_train", id: viewModel.trainId), sending: $sendingInChat)
                    Button("Share link", systemImage: "square.and.arrow.up", action: onShare)
                } label: {
                    Icon(.share, size: 20, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .sendsInChat($sendingInChat)
                .accessibilityLabel("Share train")
                .accessibilityIdentifier("supportTrainDetailShareButton")
            }
            // Only live actions: the menu hides when it would be empty.
            if manageAction != nil || loadedMessageHostAction != nil || reportAction != nil {
                moreMenu(manage: manageAction, messageHost: loadedMessageHostAction, report: reportAction)
            }
        }
        .padding(.horizontal, Spacing.s2)
        .frame(height: 48)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
    }
}

// MARK: - Panes

/// The widths of the detail's two panes in an iPad window and on the open iPhone Duo (`SupportTrainDetailView.twoPanes`).
private struct DetailPanes {
    /// The updates and dates keep a comfortable width in a big window, centered in their pane: on the 13-inch iPad
    /// held sideways they fill it.
    static let trailingContentWidth: CGFloat = 880
    /// The side pane: about a third of the window, from a phone's width (it holds the 7-day calendar) to 440. On the
    /// Duo it ends at the fold.
    private static let leadingRange: ClosedRange<CGFloat> = 360...440
    /// The narrowest pane that holds the dates two across, each about a phone row's width.
    private static let twoRowsWidth: CGFloat = 680

    let leading: CGFloat
    /// Over the Duo's fold, between the panes; 0 elsewhere.
    let foldGap: CGFloat
    let trailingMargin: CGFloat
    /// Dates per line in the wide pane.
    let slotColumns: Int

    @MainActor init(width: CGFloat, hinge: PlaceHinge?) {
        foldGap = ListBesideDetailWidth.foldGap(in: width, hinge: hinge)
        // Past the fold the pane is a narrow phone's width: a phone's margins, not a window's. A little narrower than a
        // window's too where the two only just fit (a mini upright).
        trailingMargin = foldGap > 0 ? Spacing.s4 : WideLayout.margin(in: width) + Spacing.s1
        let third = min(max((width * 0.36).rounded(.down), Self.leadingRange.lowerBound), Self.leadingRange.upperBound)
        leading = foldGap > 0 ? ListBesideDetailWidth.list(in: width, hinge: hinge) : third
        let trailing = min(Self.trailingContentWidth, width - leading - foldGap - 1 - 2 * trailingMargin)
        slotColumns = trailing >= Self.twoRowsWidth ? 2 : 1
    }
}

// MARK: - Banner

@MainActor
private struct CelebrationBanner: View {
    let content: SupportTrainDetailContent.CelebrationBanner

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            ZStack {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(Theme.Color.successSolid)
                Icon(.partyPopper, size: 18, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
            }
            .frame(width: 36, height: 36)
            .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 2) {
                Text(content.title)
                    .font(.system(size: 13.5, weight: .bold))
                    .foregroundStyle(Theme.Color.success)
                Text(content.body)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.success)
                    .opacity(0.9)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.successBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.successLight, lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(content.title). \(content.body)")
        .accessibilityIdentifier("supportTrainCelebrationBanner")
    }
}

// MARK: - Hosted by

@MainActor
private struct HostedByRow: View {
    let content: HostedByFooter
    let onMessageHost: (@MainActor () -> Void)?
    /// The host's photo opens their profile.
    var onOpenProfile: (@MainActor () -> Void)?

    var body: some View {
        // Only the host's contact line is tappable, and only when it can open a chat.
        // Otherwise it's plain text, not a disabled button, so it keeps full contrast.
        if let onMessageHost {
            Button(action: onMessageHost) { row.pointerCardHover(cornerRadius: Radii.md) }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityLabel(accessibilityText)
                .accessibilityActions { profileAction }
                .accessibilityIdentifier("supportTrainHostedBy")
        } else {
            row
                .accessibilityElement(children: .combine)
                .accessibilityLabel(accessibilityText)
                .accessibilityActions { profileAction }
                .accessibilityIdentifier("supportTrainHostedBy")
        }
    }

    @ViewBuilder private var profileAction: some View {
        if let onOpenProfile {
            Button("Open \(content.organizerDisplayName)'s profile", action: onOpenProfile)
        }
    }

    private var accessibilityText: String {
        "Hosted by \(content.organizerDisplayName)\(content.neighborHint.map { ", \($0)" } ?? "")"
    }

    private var row: some View {
        HStack(spacing: Spacing.s2) {
            if let onOpenProfile {
                Button(action: onOpenProfile) {
                    hostPhoto.pointerLift(cornerRadius: Radii.pill).hitArea(horizontal: 6, vertical: 10)
                }
                .buttonStyle(.plain)
                .accessibilityHidden(true)
                .accessibilityIdentifier("supportTrainHostPhoto")
            } else {
                hostPhoto
            }

            HStack(spacing: Spacing.s1) {
                Text("Hosted by ")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(content.organizerDisplayName)
                    .pantopusTextStyle(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appTextStrong)
                if let hint = content.neighborHint {
                    Text("· \(hint)")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            if onMessageHost != nil {
                Icon(.messageSquare, size: 14, color: Theme.Color.appTextMuted)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorderSubtle, lineWidth: 1)
        )
    }

    private var hostPhoto: some View {
        ZStack {
            Circle()
                .fill(
                    LinearGradient(
                        colors: [Theme.Color.errorLight, Theme.Color.error],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
            Text(content.organizerInitials)
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(Theme.Color.appTextInverse)
        }
        .frame(width: 24, height: 24)
        .accessibilityHidden(true)
    }
}

// MARK: - Group chat

/// Opens the train's chat with its organizers and helpers; styled as the
/// "Hosted by" row below it.
@MainActor
private struct GroupChatRow: View {
    let onOpen: @MainActor () -> Void

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: Spacing.s2) {
                ZStack {
                    Circle().fill(Theme.Color.primarySolid)
                    Icon(.users, size: 12, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
                }
                .frame(width: 24, height: 24)
                .accessibilityHidden(true)

                HStack(spacing: Spacing.s1) {
                    Text("Group chat")
                        .pantopusTextStyle(.caption)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appTextStrong)
                    Text("· Everyone on the train")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                Icon(.messageSquare, size: 14, color: Theme.Color.appTextMuted)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorderSubtle, lineWidth: 1)
            )
            .pointerCardHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Group chat, everyone on the train")
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("supportTrainGroupChat")
    }
}

// MARK: - Dock CTAs

@MainActor
private struct PrimarySignUpCTA: View {
    let label: String
    var isEnabled = true
    let onTap: @MainActor () -> Void

    var body: some View {
        let button = Button(action: onTap) {
            HStack(spacing: Spacing.s2) {
                Icon(.calendar, size: 17, color: isEnabled ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
                Text(label)
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(isEnabled ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 50)
            .background(isEnabled ? Theme.Color.primarySolid : Theme.Color.appBorderStrong)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pantopusShadow(isEnabled ? .primary : .sm)
            .pointerLift()
        }
        Group {
            if isEnabled {
                button.buttonStyle(.plain)
            } else {
                // Full strength keeps the reason readable (a dimmed plain button was about 2:1).
                button.buttonStyle(UndimmedButtonStyle()).disabled(true)
            }
        }
        .accessibilityLabel(label)
        .accessibilityIdentifier("supportTrainSignUpCTA")
    }
}

@MainActor
private struct SplitCoveredDock: View {
    let onSendCard: (@MainActor () -> Void)?
    let onJoinAsBackup: (@MainActor () -> Void)?

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Button(
                action: { onSendCard?() },
                label: {
                    HStack(spacing: Spacing.s1) {
                        Icon(.mail, size: 14, color: Theme.Color.appText)
                        Text("Send a card")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 46)
                    .background(Theme.Color.appSurface)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .pointerLift(cornerRadius: Radii.md)
                }
            )
            .buttonStyle(.plain)
            .accessibilityLabel("Send a card")
            .accessibilityIdentifier("supportTrainSendCardCTA")

            Button(
                action: { onJoinAsBackup?() },
                label: {
                    HStack(spacing: Spacing.s1) {
                        Icon(.userPlus, size: 14, color: Theme.Color.appTextInverse)
                        Text("Join as backup")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(Theme.Color.appTextInverse)
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 46)
                    .background(Theme.Color.primarySolid)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .pantopusShadow(.primary)
                    .pointerLift(cornerRadius: Radii.md)
                }
            )
            .buttonStyle(.plain)
            .accessibilityLabel("Join as backup")
            .accessibilityIdentifier("supportTrainJoinBackupCTA")
        }
    }
}

// MARK: - Previews

#Preview("Populated") {
    SupportTrainDetailView(
        viewModel: SupportTrainDetailViewModel(content: SupportTrainDetailSampleData.populated)
    )
}

#Preview("Fully covered") {
    SupportTrainDetailView(
        viewModel: SupportTrainDetailViewModel(content: SupportTrainDetailSampleData.fullyCovered)
    )
}

#Preview("Loading") {
    SupportTrainDetailView(
        viewModel: SupportTrainDetailViewModel(seedState: .loading)
    )
}

#Preview("Error") {
    SupportTrainDetailView(
        viewModel: SupportTrainDetailViewModel(seedState: .error(message: "Network unavailable."))
    )
}
