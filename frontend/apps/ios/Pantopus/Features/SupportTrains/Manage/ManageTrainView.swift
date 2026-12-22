//
//  ManageTrainView.swift
//  Pantopus
//
//  A13.13 — Manage train. Organizer-only surface for an active support
//  train, reached from the A10.9 detail dock overflow (organizer-only
//  affordance) and from the `pantopus://support-trains/:id/manage`
//  deep link. The chrome is a 52pt top bar (back chevron + centered
//  title, no right-action) over a scroll body with five mid-sections:
//
//    1. `TrainContextStrip` — warm-amber identity strip.
//    2. `StatCellRow` — 4-cell at-a-glance card.
//    3. `SlotPreview` — 21-dot mini fill strip + legend.
//    4. `SendUpdateForm` — message textarea + audience chips + push toggle.
//    5. `OrganizeSection` + `WindDownSection` — control-row stacks.
//
//  A sticky `Send update` primary CTA pins the bottom inset; tapping
//  the destructive `Close train` row presents the `CloseTrainSheet`
//  bottom sheet over a dimmed body.
//

// swiftlint:disable file_length type_body_length

import SwiftUI

/// The fields outside the Send an update form that take the keyboard.
private enum ManageCardField: Hashable {
    case reminder, fundGoal
}

@MainActor
public struct ManageTrainView: View {
    @State private var viewModel: ManageTrainViewModel
    private let onClose: @MainActor () -> Void
    /// Runs after a successful delete instead of `onClose`, so a host can
    /// leave the deleted train's own screens too.
    private let onDeleted: (@MainActor () -> Void)?
    /// Runs when the viewer isn't one of the train's organizers (a link to
    /// Manage they no longer have, say), so a host can show the train's own
    /// page instead, as the web does. Nil runs `onClose`.
    private let onNotOrganizer: (@MainActor () -> Void)?
    /// Organize rows. A nil handler hides its row: there is no analytics
    /// backend or native date editor yet, so hosts leave those nil.
    private let onOpenAnalytics: (@MainActor (String) -> Void)?
    private let onEditDates: (@MainActor (String) -> Void)?
    private let onInviteHelpers: (@MainActor (String) -> Void)?

    public init(
        viewModel: ManageTrainViewModel,
        onClose: @escaping @MainActor () -> Void,
        onDeleted: (@MainActor () -> Void)? = nil,
        onNotOrganizer: (@MainActor () -> Void)? = nil,
        onOpenAnalytics: (@MainActor (String) -> Void)? = nil,
        onEditDates: (@MainActor (String) -> Void)? = nil,
        onInviteHelpers: (@MainActor (String) -> Void)? = nil
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onClose = onClose
        self.onDeleted = onDeleted
        self.onNotOrganizer = onNotOrganizer
        self.onOpenAnalytics = onOpenAnalytics
        self.onEditDates = onEditDates
        self.onInviteHelpers = onInviteHelpers
    }

    /// Gift-fund goal input, in whole dollars (the API takes cents).
    @State private var fundGoalDollars: String = ""
    /// The people picker (the chat New message picker) that adds a co-organizer.
    @State private var showOrganizerPicker = false
    /// Invite someone by account (A2), and set where help goes (A1).
    @State private var showInvitePicker = false
    @State private var showAddressSheet = false
    /// "People near you" lists the train for people within about 25 miles, so it is asked first.
    @State private var confirmNearby = false
    /// "Invite to Pantopus" in the picker shares the train once the picker closes.
    @State private var shareAfterPicker = false
    /// Set while a card's own field (the reminder, the gift-fund goal) has the keyboard.
    @FocusState private var focusedCardField: ManageCardField?
    /// The reminder card's frame on screen as of its latest height change: its editor grows
    /// a line at a time while the organizer types.
    @State private var nudgeSectionFrame: CGRect = .zero
    /// The screen's width, for a big screen's two columns (`sendsInline`, the close card).
    @State private var screenWidth: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// The sections are in two columns on a big screen (`WideColumns`): Send update then sits under its message,
    /// in the left column, rather than in a bar across the whole window.
    private var sendsInline: Bool {
        WideLayout.splits(width: screenWidth, dynamicTypeSize: dynamicTypeSize)
    }

    /// Close support train opens as a card in the middle of a big screen rather than a sheet across its bottom.
    private var closesInCard: Bool {
        WideLayout.isBigScreen && screenWidth >= Self.closeCardWindow
    }

    /// The narrowest window that shows Close as a card (the open Duo upright is 669 pt); narrower windows keep the phone's bottom sheet.
    private static let closeCardWindow: CGFloat = 600
    /// The close card's width.
    private static let closeCardWidth: CGFloat = 540

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            topBar
                .topBarSpansWindow()
            content
        }
        .background(Theme.Color.appBg)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { screenWidth = $0 }
        // On a window that holds two columns the screen takes its whole width.
        .wideColumnsScreen()
        .onDisappear { viewModel.suspend() }
        .refreshesOnStoreChange(
            affects: { $0.names(topic: ScreenTopic.supportTrain(viewModel.supportTrainId)) },
            recheckOnAttach: true,
            onBackground: {
                viewModel.suspend()
                return true
            },
            perform: { await viewModel.load() }
        )
        .overlay(alignment: .bottom) { closeSheetOverlay }
        .overlay(alignment: .bottom) { toastOverlay }
        .accessibilityIdentifier("manageTrain")
        .sheet(item: $viewModel.slotEditor) { editor in
            SlotEditorSheet(
                editor: editor,
                dates: viewModel.slotRows,
                today: viewModel.trainToday,
                isSubmitting: viewModel.isSubmitting,
                onSave: { edited in Task { await viewModel.saveSlot(edited) } },
                onCancel: { viewModel.dismissSlotEditor() }
            )
            // A card as wide as the calendar and the form beside it in the middle of an iPad window; a full sheet on a
            // phone, as before.
            .presentationSizingPageFittedOnIPad([.large])
            .interactiveDismissDisabled(viewModel.isSubmitting)
            .alert("Something went wrong", isPresented: Binding(
                get: { viewModel.actionError != nil },
                set: { if !$0 { viewModel.acknowledgeActionError() } }
            )) {
                Button("OK", role: .cancel) { viewModel.acknowledgeActionError() }
            } message: {
                Text(viewModel.actionError ?? "")
            }
        }
        .alert(
            viewModel.pendingConfirm?.title ?? "",
            isPresented: Binding(
                get: { viewModel.pendingConfirm != nil },
                set: { if !$0 { viewModel.dismissConfirm() } }
            ),
            presenting: viewModel.pendingConfirm
        ) { confirm in
            Button("Cancel", role: .cancel) { viewModel.dismissConfirm() }
            Button(confirm.confirmLabel, role: .destructive) {
                // Capture the kind — SwiftUI clears `pendingConfirm`
                // through the binding before the Task gets to run.
                let kind = confirm.kind
                Task { await viewModel.perform(kind) }
            }
        } message: { confirm in
            Text(confirm.message)
        }
        .alert("List this Train for people near you?", isPresented: $confirmNearby) {
            Button("Cancel", role: .cancel) {}
            Button("List it") { Task { await viewModel.updateSharingMode("private_link") } }
        } message: {
            Text("People within about 25 miles can find it and sign up.")
        }
        .alert(
            "Something went wrong",
            isPresented: Binding(
                get: { viewModel.actionError != nil && viewModel.slotEditor == nil },
                set: { if !$0 { viewModel.acknowledgeActionError() } }
            )
        ) {
            Button("OK", role: .cancel) { viewModel.acknowledgeActionError() }
        } message: {
            Text(viewModel.actionError ?? "")
        }
        .onChange(of: viewModel.didDeleteTrain) { _, deleted in
            if deleted { (onDeleted ?? onClose)() }
        }
    }

    private var organizerPicker: some View {
        NewMessageView(
            viewModel: NewMessageViewModel(
                onSelect: { destination in
                    showOrganizerPicker = false
                    Task { await viewModel.addOrganizer(userId: destination.userId) }
                },
                onCancel: { showOrganizerPicker = false },
                onInvite: {
                    shareAfterPicker = onInviteHelpers != nil
                    showOrganizerPicker = false
                }
            ),
            title: "Add co-organizer",
            emptyHeadline: "Find a co-organizer",
            emptyBody: "Search by name, or invite someone who isn't on Pantopus yet."
        )
    }

    /// Invite someone you know by account: only connections are listed (the server refuses anyone else).
    private var invitePicker: some View {
        NewMessageView(
            viewModel: NewMessageViewModel(
                connectionsOnly: true,
                onSelect: { destination in
                    showInvitePicker = false
                    Task { await viewModel.inviteHelper(userId: destination.userId) }
                },
                onCancel: { showInvitePicker = false },
                onInvite: {
                    showInvitePicker = false
                    onInviteHelpers?(viewModel.supportTrainId)
                }
            ),
            title: "Invite someone",
            emptyHeadline: "Invite people you know",
            emptyBody: "Search your connections by name, or share the link with anyone else."
        )
    }

    // MARK: - Top bar

    private var topBar: some View {
        HStack(spacing: Spacing.s0) {
            Button(action: onClose) {
                Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("manageTrainBackButton")

            Spacer(minLength: Spacing.s0)

            Text("Manage train")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)

            Spacer(minLength: Spacing.s0)

            // Reserve 44pt so the centered title stays optically centered
            // against the leading chevron.
            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, Spacing.s1)
        .frame(height: 52)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
    }

    // MARK: - Content states

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            loadingBody
        case let .loaded(content) where viewModel.accessChecked && !content.viewerRole.isOrganizer:
            // Only organizers manage a train, and the server refuses everyone
            // else, so hand off rather than show controls that can only fail.
            loadingBody
                .task { (onNotOrganizer ?? onClose)() }
        case let .loaded(content):
            loadedBody(content)
        case let .error(message):
            errorBody(message: message)
        }
    }

    private var loadingBody: some View {
        ScrollView {
            if WideLayout.mayBeBigScreen {
                // The loading shapes where the sections will be: two columns on a wide window.
                WideColumns {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        Shimmer(height: 60, cornerRadius: Radii.lg)
                        Shimmer(height: 84, cornerRadius: Radii.lg)
                        Shimmer(height: 96, cornerRadius: Radii.lg)
                    }
                    .placeColumn(.leading, order: 0)
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        Shimmer(height: 140, cornerRadius: Radii.lg)
                        Shimmer(height: 180, cornerRadius: Radii.lg)
                    }
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                }
                .wideColumnsMargins(Spacing.s4)
                .padding(.vertical, Spacing.s4)
            } else {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    Shimmer(height: 60, cornerRadius: Radii.lg)
                    Shimmer(height: 84, cornerRadius: Radii.lg)
                    Shimmer(height: 96, cornerRadius: Radii.lg)
                    Shimmer(height: 140, cornerRadius: Radii.lg)
                    Shimmer(height: 180, cornerRadius: Radii.lg)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s4)
            }
        }
        .accessibilityIdentifier("manageTrainLoading")
    }

    private func errorBody(message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Spacer()
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text("Couldn't load train")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s5)
            Button { Task { await viewModel.refresh() } } label: {
                Text("Try again")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, Spacing.s5)
                    .frame(height: 44)
                    .background(Theme.Color.primarySolid)
                    .clipShape(Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("manageTrainRetry")
            Spacer()
        }
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("manageTrainError")
    }

    private func loadedBody(_ content: ManageTrainContent) -> some View {
        ScrollView {
            // Picked by device, which a fold doesn't change, so opening the Duo keeps what is typed and scrolled to.
            if WideLayout.mayBeBigScreen {
                twoColumnSections(content)
            } else {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    contextSection(content)
                    statsSection(content)
                    slotFillSection(content)
                    sendUpdateSection(content)
                    organizeSection(content)
                    setupSection(content)
                    organizerControls(content)
                    windDownSection(content)
                    lifecycleSection(content)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s4)
                .padding(.bottom, Spacing.s4)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        // Weakly: the keyboard's AutoFill can keep a field below, and this action with it, after the screen closes.
        .refreshable { [weak viewModel] in await viewModel?.refresh() }
        .safeAreaInset(edge: .bottom, spacing: Spacing.s0) {
            // The bar sends the update message. It steps aside while a card's own field has the
            // keyboard: riding the keyboard, it covered that card's buttons. In two columns Send
            // update is under the message instead.
            if focusedCardField == nil, !sendsInline {
                stickyCTA(content: content)
            }
        }
        .accessibilityIdentifier("manageTrainScroll")
        // The close card is drawn over the page rather than in a sheet, and the reminder and the fund have boxes of their own.
        .sendsOnCommandReturn(
            "Send Update",
            enabled: viewModel.canSendUpdate && viewModel.sheetMode == .hidden && focusedCardField == nil,
            isSending: viewModel.isSubmitting
        ) {
            Task { await viewModel.sendUpdate() }
        }
        .modifier(ManageReminderKeyboardReveal(isEditing: focusedCardField == .reminder, sectionFrame: nudgeSectionFrame))
    }

    /// The sections on an iPad and the iPhone Duo (founder, 2026-11-23: "take advantage of the iPad screen"): where the
    /// window holds two phone-wide columns, the train at a glance, what goes out to helpers and its people on the left
    /// (status, counts, slot fill, Send an update, Organize, helpers, co-organizers, reminders), and its setup, dates
    /// and wind-down on the right. A narrow window, the closed Duo or an accessibility text size keeps the one column,
    /// in the phone's order.
    private func twoColumnSections(_ content: ManageTrainContent) -> some View {
        WideColumns {
            wideSection { contextSection(content) }
                .placeColumn(.leading, order: 0)
            wideSection { statsSection(content) }
                .placeColumn(.leading, order: 1)
            wideSection { slotFillSection(content) }
                .placeColumn(.leading, order: 2)
            wideSection { sendUpdateSection(content, sendsInline: sendsInline) }
                .placeColumn(.leading, order: 3)
            wideSection { organizeSection(content) }
                .placeColumn(.leading, order: 4)
            wideSection { setupSection(content) }
                .placeColumn(.trailing, order: 5)
            wideSection { datesSection(content) }
                .placeColumn(.trailing, order: 6)
            // The people on the train under Organize: who signed up (its signups review) and who helps run it, so the
            // columns come out about even beside the dates.
            wideSection { helpersSection(content) }
                .placeColumn(.leading, order: 7)
            wideSection { organizersSection(content) }
                .placeColumn(.leading, order: 8)
            if !viewModel.isRecipientDelegate {
                wideSection { nudgeSection(content) }
                    .placeColumn(.leading, order: 9)
            }
            if LaunchFeatures.giftFunds, !viewModel.isRecipientDelegate {
                wideSection { fundSection(content) }
                    .placeColumn(.trailing, order: 10)
            }
            if viewModel.canCloseTrain {
                wideSection { windDownSection(content) }
                    .placeColumn(.trailing, order: 11)
            }
            if !viewModel.isRecipientDelegate {
                wideSection { lifecycleSection(content) }
                    .placeColumn(.trailing, order: 12)
            }
        }
        .wideColumnsMargins(Spacing.s4)
        .padding(.bottom, Spacing.s4)
    }

    /// One section of the columns: its parts `Spacing.s4` apart and `Spacing.s4` below what is above it (the top bar,
    /// or the section above), as in the phone's stack.
    private func wideSection(@ViewBuilder _ parts: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            parts()
        }
        .padding(.top, Spacing.s4)
    }

    // MARK: - Sections

    @ViewBuilder
    private func contextSection(_ content: ManageTrainContent) -> some View {
        TrainContextStrip(
            title: content.title,
            dateRangeLabel: content.dateRangeLabel,
            isActive: content.isActive,
            statusLabel: content.status.isEmpty ? "Unavailable" : content.status.capitalized
        )

        if viewModel.helpersFailed {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Organizer details need to be checked again.")
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Button { Task { await viewModel.refresh() } } label: {
                    Text("Retry organizer details").pointerHighlight(outset: Spacing.s2)
                }
                .accessibilityIdentifier("manageTrainRetryDetails")
            }
        }
    }

    private func statsSection(_ content: ManageTrainContent) -> some View {
        StatCellRow(cells: [
            StatCellContent(id: "slots", value: content.slotFillValue, label: "Slots", tone: .success),
            StatCellContent(id: "helpers", value: content.helpersValue, label: "Helpers", tone: .neutral),
            StatCellContent(id: "left", value: content.daysLeftValue, label: "Left", tone: .neutral),
            StatCellContent(id: "drop", value: content.dropoutValue, label: "Dropout", tone: .warn)
        ])
    }

    private func slotFillSection(_ content: ManageTrainContent) -> some View {
        SlotPreview(
            filled: content.slotsFilled,
            dropout: content.slotsDropout,
            open: content.slotsOpen,
            total: content.slotsTotal,
            caption: content.slotFillCaption
        )
    }

    /// `sendsInline`: Send update under the message (two columns) instead of the bar along the bottom.
    @ViewBuilder
    private func sendUpdateSection(_ content: ManageTrainContent, sendsInline: Bool = false) -> some View {
        sectionOverline("Send an update")
        SendUpdateForm(
            chips: content.audienceChips,
            message: $viewModel.draftMessage,
            selectedAudienceId: $viewModel.selectedAudienceId,
            pushToPhones: $viewModel.pushToPhones,
            counterLabel: viewModel.characterCounterLabel,
            isOverLimit: false
        )
        if sendsInline {
            sendUpdateButton
        }
    }

    @ViewBuilder
    private func organizeSection(_ content: ManageTrainContent) -> some View {
        sectionOverline("Organize")
        OrganizeSection(rows: content.organizeRows.filter { handler(forOrganizeRow: $0.id) != nil }) { row in
            handler(forOrganizeRow: row.id)?(content.trainId)
        }
    }

    @ViewBuilder
    private func setupSection(_ content: ManageTrainContent) -> some View {
        sectionOverline("The train")
        ManageTrainSetupSection(
            addressLabel: viewModel.deliveryAddressLabel,
            sharingMode: viewModel.sharingMode,
            invites: viewModel.inviteRows,
            // Only the primary and co-organizers may change these; a recipient_delegate is refused (403).
            canEdit: content.viewerRole.isOrganizer && !viewModel.isRecipientDelegate
                && !["completed", "archived"].contains(content.status),
            isBusy: viewModel.isSubmitting,
            onEditAddress: { showAddressSheet = true },
            onChooseAudience: { mode in
                if mode == "private_link", viewModel.sharingMode != mode {
                    confirmNearby = true
                } else {
                    Task { await viewModel.updateSharingMode(mode) }
                }
            },
            onInvite: { showInvitePicker = true }
        )
        .sheet(isPresented: $showAddressSheet) {
            ManageTrainAddressSheet(
                isBusy: viewModel.isSubmitting,
                onSave: { await viewModel.updateDeliveryLocation($0) },
                onClose: { showAddressSheet = false }
            )
            // A card sized for this short form in the middle of an iPad window (the height is set: a Form or stack
            // doesn't pass its content's height to the card); the full sheet on phones, as before.
            .cardIdealHeight(520)
            .presentationDetentsFittingContentOnIPad([.large])
        }
        .sheet(isPresented: $showInvitePicker) { invitePicker }
    }

    @ViewBuilder
    private func windDownSection(_ content: ManageTrainContent) -> some View {
        // Only the primary organizer closes a live train (A11).
        if viewModel.canCloseTrain {
            sectionOverline("Wind down")
            WindDownSection(row: content.closeRow) {
                viewModel.showCloseSheet()
            }
        }
    }

    @ViewBuilder
    private func lifecycleSection(_ content: ManageTrainContent) -> some View {
        // A recipient_delegate can't publish, pause, resume or end the train (the server refuses them).
        if !viewModel.isRecipientDelegate {
            ManageLifecycleSection(
                status: content.status,
                viewerRole: content.viewerRole,
                isBusy: viewModel.isSubmitting,
                onPublish: { Task { await viewModel.publishTrain() } },
                onPause: { Task { await viewModel.pauseTrain() } },
                onResume: { Task { await viewModel.resumeTrain() } },
                onUnpublish: {
                    viewModel.requestConfirm(
                        ManageDestructiveConfirm(
                            kind: .unpublishTrain,
                            title: "Unpublish this train?",
                            message: "\(content.title) goes back to a draft, and the link stops working until you publish again.",
                            confirmLabel: "Unpublish"
                        )
                    )
                },
                onArchive: {
                    viewModel.requestConfirm(
                        ManageDestructiveConfirm(
                            kind: .archiveTrain,
                            title: "Archive this train?",
                            message: "\(content.title) moves out of your active list.",
                            confirmLabel: "Archive"
                        )
                    )
                },
                onDelete: {
                    viewModel.requestConfirm(
                        ManageDestructiveConfirm(
                            kind: .deleteTrain,
                            title: "Delete \(content.title)?",
                            message: "This permanently deletes the train, its dates, updates and invites.",
                            confirmLabel: "Delete"
                        )
                    )
                }
            )
        }
    }

    /// S1 — dates / helpers / co-organizers / nudge / gift fund. Every
    /// block is gated on the viewer's organizer tier so no one sees a
    /// control the backend would 403.
    @ViewBuilder
    private func organizerControls(_ content: ManageTrainContent) -> some View {
        datesSection(content)
        helpersSection(content)
        organizersSection(content)

        // Reminders and the fund are the primary and co-organizers' (the server refuses a recipient_delegate).
        if !viewModel.isRecipientDelegate {
            nudgeSection(content)
        }

        // Launch cut #9: no app takes a contribution yet.
        if LaunchFeatures.giftFunds, !viewModel.isRecipientDelegate {
            fundSection(content)
        }
    }

    private func datesSection(_: ManageTrainContent) -> some View {
        ManageDatesSection(
            rows: viewModel.slotRows,
            today: viewModel.trainToday,
            isBusy: viewModel.isSubmitting,
            onAdd: { viewModel.startAddSlot() },
            onAddOn: { viewModel.startAddSlot(on: $0) },
            onEdit: { viewModel.startEditSlot($0) },
            onRemove: { row in
                viewModel.requestConfirm(
                    ManageDestructiveConfirm(
                        kind: .cancelSlot(slotId: row.id),
                        title: "Remove date",
                        message: "Remove \(row.dateLabel) from this Support Train?",
                        confirmLabel: "Remove"
                    )
                )
            },
            readOnly: viewModel.isRecipientDelegate
        )
    }

    private func helpersSection(_: ManageTrainContent) -> some View {
        ManageHelpersSection(
            rows: viewModel.helperRows,
            failed: viewModel.helpersFailed,
            isBusy: viewModel.isSubmitting,
            onShareAddress: { row in
                Task { await viewModel.shareExactAddress(reservationId: row.id) }
            },
            onConfirm: { row in
                Task { await viewModel.confirmDelivery(reservationId: row.id) }
            },
            onRemove: { row in
                viewModel.requestConfirm(
                    ManageDestructiveConfirm(
                        kind: .removeHelper(reservationId: row.id),
                        title: "Remove helper from slot?",
                        message: "Reopen \(row.slotLabel.isEmpty ? "this date" : row.slotLabel) for someone else?",
                        confirmLabel: "Remove"
                    )
                )
            },
            readOnly: viewModel.isRecipientDelegate
        )
    }

    private func organizersSection(_ content: ManageTrainContent) -> some View {
        ManageOrganizersSection(
            rows: viewModel.organizerRows,
            canEdit: content.viewerRole == .primaryOrganizer,
            isBusy: viewModel.isSubmitting,
            onAdd: { showOrganizerPicker = true },
            onRemove: { row in
                guard let userId = row.userId else { return }
                viewModel.requestConfirm(
                    ManageDestructiveConfirm(
                        kind: .removeOrganizer(userId: userId),
                        title: "Remove organizer",
                        message: "Remove \(row.name) as a co-organizer?",
                        confirmLabel: "Remove"
                    )
                )
            }
        )
        .sheet(
            isPresented: $showOrganizerPicker,
            onDismiss: {
                guard shareAfterPicker else { return }
                shareAfterPicker = false
                onInviteHelpers?(viewModel.supportTrainId)
            },
            content: { organizerPicker }
        )
    }

    private var hasReminder: Bool {
        viewModel.nudgeDraft?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
    }

    private func nudgeSection(_ content: ManageTrainContent) -> some View {
        ManageNudgeSection(
            openSlotCount: content.slotsOpen,
            hasDates: !viewModel.slotRows.isEmpty,
            draft: viewModel.nudgeDraft,
            draftNote: viewModel.nudgeDraftNote,
            isBusy: viewModel.isSubmitting,
            onDraft: { Task { await viewModel.draftNudge() } },
            onEditDraft: { viewModel.nudgeDraft = $0 },
            onSend: { Task { await viewModel.sendNudge() } },
            onDiscard: { viewModel.discardNudge() }
        )
        .id(ManageReminderKeyboardReveal.nudgeSectionID)
        .focused($focusedCardField, equals: .reminder)
        .sendsOnCommandReturn(
            "Send to Chat",
            enabled: focusedCardField == .reminder && hasReminder && viewModel.sheetMode == .hidden,
            isSending: viewModel.isSubmitting
        ) {
            Task { await viewModel.sendNudge() }
        }
        // Kept only when the height changes: scrolling moves the frame on every frame.
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame in
            if frame.height != nudgeSectionFrame.height { nudgeSectionFrame = frame }
        }
    }

    private func fundSection(_ content: ManageTrainContent) -> some View {
        ManageFundSection(
            fund: viewModel.fund,
            canDisable: content.viewerRole == .primaryOrganizer,
            isBusy: viewModel.isSubmitting,
            goalDollars: $fundGoalDollars,
            onEnable: {
                Task { await viewModel.enableFund(goalDollars: Int(fundGoalDollars)) }
            },
            onDisable: {
                viewModel.requestConfirm(
                    ManageDestructiveConfirm(
                        kind: .disableFund,
                        title: "Disable the gift fund?",
                        message: "People won't be able to chip in money any more.",
                        confirmLabel: "Disable"
                    )
                )
            }
        )
        .focused($focusedCardField, equals: .fundGoal)
    }

    /// The host's handler for an Organize row, or nil when it isn't wired.
    private func handler(forOrganizeRow id: String) -> (@MainActor (String) -> Void)? {
        switch id {
        case "edit-dates": onEditDates
        case "invite": onInviteHelpers
        case "analytics": onOpenAnalytics
        default: nil
        }
    }

    private func sectionOverline(_ text: String) -> some View {
        Text(text.uppercased())
            .font(.system(size: 11, weight: .semibold))
            .tracking(0.66)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
            .padding(.top, Spacing.s1)
    }

    // MARK: - Sticky CTA

    private func stickyCTA(content _: ManageTrainContent) -> some View {
        sendUpdateButtonBody
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .background(
                Theme.Color.appSurface
                    .opacity(0.96)
                    .overlay(alignment: .top) {
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                    }
            )
            .accessibilityIdentifier("manageTrainSendUpdateCTA")
    }

    /// Send update under its message, in the left of two columns (`sendsInline`); the bar along the bottom is hidden
    /// then, so the identifier is still one button's.
    private var sendUpdateButton: some View {
        sendUpdateButtonBody
            .accessibilityIdentifier("manageTrainSendUpdateCTA")
    }

    private var sendUpdateButtonBody: some View {
        Button {
            Task { await viewModel.sendUpdate() }
        } label: {
            HStack(spacing: Spacing.s2) {
                Icon(.send, size: 16, color: Theme.Color.appTextInverse)
                Text("Send update")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .fill(viewModel.canSendUpdate ? Theme.Color.primarySolid : Theme.Color.appBorderStrong)
            )
            .pointerLift()
        }
        .buttonStyle(.plain)
        .disabled(!viewModel.canSendUpdate)
    }

    // MARK: - Overlays

    @ViewBuilder
    private var closeSheetOverlay: some View {
        switch viewModel.sheetMode {
        case .hidden, .closed:
            EmptyView()
        case .closing:
            if case let .loaded(content) = viewModel.state, closesInCard {
                // A card in the middle of the screen (off the half-folded Duo's crease), as the app's other sheets
                // are on a big screen.
                ZStack {
                    Color.black.opacity(0.45)
                        .ignoresSafeArea()
                        .onTapGesture { viewModel.hideCloseSheet() }
                        .accessibilityIdentifier("manageTrainCloseSheetScrim")
                    CloseCardRoom {
                        closeTrainSheet(content)
                            .frame(maxWidth: Self.closeCardWidth)
                            .clipShape(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous))
                            .shadow(color: .black.opacity(0.18), radius: 24, y: 8)
                            .padding(Spacing.s6)
                    }
                    .centeredClearOfFold()
                    // Half folded like a book it stays on its side of the crease with the keyboard up too.
                    .besideFold()
                    .transition(.scale(scale: 0.96).combined(with: .opacity))
                }
                .transition(.opacity)
                .accessibilityIdentifier("manageTrainCloseSheetContainer")
            } else if case let .loaded(content) = viewModel.state {
                ZStack(alignment: .bottom) {
                    Color.black.opacity(0.45)
                        .ignoresSafeArea()
                        .onTapGesture { viewModel.hideCloseSheet() }
                        .accessibilityIdentifier("manageTrainCloseSheetScrim")
                    closeTrainSheet(content)
                        .clipShape(
                            UnevenRoundedRectangle(
                                topLeadingRadius: Radii.xl2,
                                bottomLeadingRadius: 0,
                                bottomTrailingRadius: 0,
                                topTrailingRadius: Radii.xl2
                            )
                        )
                        .shadow(color: .black.opacity(0.18), radius: 16, y: -12)
                        .transition(.move(edge: .bottom))
                }
                .transition(.opacity)
                .accessibilityIdentifier("manageTrainCloseSheetContainer")
            }
        }
    }

    private func closeTrainSheet(_ content: ManageTrainContent) -> some View {
        CloseTrainSheet(
            content: CloseTrainSheetContent(
                daysEarlyLabel: content.close.daysEarlyLabel,
                mealsDelivered: viewModel.deliveredMeals.map(String.init) ?? "—",
                neighborsHelped: content.close.neighborsHelped,
                coverageDays: content.close.coverageDays,
                recipientQuote: content.close.recipientQuote
            ),
            thankYouNote: $viewModel.thankYouNote,
            thankYouSent: viewModel.thankYouSent,
            onCancel: { viewModel.hideCloseSheet() },
            onConfirm: { Task { await viewModel.confirmClose() } }
        )
        .disabled(viewModel.isSubmitting)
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
                // Half folded like a book, the Duo shows it beside the fold rather than across it.
                .besideFoldKeepingSize()
                .task(id: toast) {
                    try? await Task.sleep(nanoseconds: 2_500_000_000)
                    viewModel.acknowledgeToast()
                }
                .transition(.opacity.combined(with: .move(edge: .bottom)))
                .accessibilityIdentifier("manageTrainToast")
        }
    }
}

/// Keeps the reminder's Send to chat and Discard in view above the keyboard while its text is
/// being edited, as `LoginKeyboardReveal` does for Log in. The editor grows as the organizer
/// types, so a new line that pushes the buttons under the keyboard brings them back up.
private struct ManageReminderKeyboardReveal: ViewModifier {
    static let nudgeSectionID = "manageTrainNudgeSection"
    let isEditing: Bool
    /// The reminder card's frame on screen as of its latest height change.
    let sectionFrame: CGRect
    /// The keyboard's top edge on screen.
    @State private var keyboardTop: CGFloat?

    func body(content: Content) -> some View {
        ScrollViewReader { proxy in
            content
                .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                    guard isEditing else { return }
                    withAnimation(.easeOut(duration: 0.2)) {
                        proxy.scrollTo(Self.nudgeSectionID, anchor: .bottom)
                    }
                }
                .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidChangeFrameNotification)) { note in
                    keyboardTop = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect)?.minY
                }
                .onChange(of: sectionFrame) { old, new in
                    // Only when the card grew past the keyboard from above it (to within rounding): an
                    // organizer who scrolled up to edit an earlier line keeps their place and their caret.
                    guard isEditing, let keyboardTop, new.height > old.height else { return }
                    guard new.minY + old.height <= keyboardTop + 2, new.maxY > keyboardTop else { return }
                    // Not animated: the buttons hold still while the text above them moves up a line.
                    proxy.scrollTo(Self.nudgeSectionID, anchor: .bottom)
                }
        }
    }
}

#Preview("Active") {
    NavigationStack {
        ManageTrainView(
            viewModel: ManageTrainViewModel(
                trainId: ManageTrainSampleData.trainId,
                content: ManageTrainSampleData.active
            )
        ) {}
    }
}

#Preview("Closing sheet") {
    NavigationStack {
        ClosingPreview()
    }
}

@MainActor
private struct ClosingPreview: View {
    @State private var viewModel = ManageTrainViewModel(
        trainId: ManageTrainSampleData.trainId,
        content: ManageTrainSampleData.active
    )

    var body: some View {
        ManageTrainView(viewModel: viewModel) {}
            .task {
                await viewModel.load()
                viewModel.showCloseSheet()
            }
    }
}
