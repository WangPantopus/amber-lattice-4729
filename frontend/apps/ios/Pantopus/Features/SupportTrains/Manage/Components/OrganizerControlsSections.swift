//
//  OrganizerControlsSections.swift
//  Pantopus
//
//  S1 — the Manage-train control stacks: dates, helper roster,
//  co-organizers, the open-slots nudge, the gift fund, and the lifecycle
//  rows. All stateless: the screen passes rows + closures so previews and
//  snapshots render without a view-model.
//

// swiftlint:disable file_length

import SwiftUI

// MARK: - Shared chrome

@MainActor
struct ManageSectionHeader: View {
    let title: String
    var actionTitle: String?
    var actionIdentifier: String?
    var onAction: (@MainActor () -> Void)?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Text(title.uppercased())
                .font(.system(size: 11, weight: .semibold))
                .tracking(0.66)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s2)
            if let actionTitle, let onAction {
                Button(action: onAction) {
                    Text(actionTitle)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .pointerHighlightsWords()
                        // Letters alone are low for a finger; nothing moves.
                        .hitArea(horizontal: WideLayout.isBigScreen ? 8 : 0, vertical: WideLayout.isBigScreen ? 14 : 0)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier(actionIdentifier ?? "manageTrainSectionAction")
            }
        }
    }
}

@MainActor
private struct OrganizerSectionCard<Content: View>: View {
    private let fillsRow: Bool
    private let content: Content

    /// - Parameter fillsRow: as tall as the card beside it, in `FittingColumns` with equal heights.
    init(fillsRow: Bool = false, @ViewBuilder content: () -> Content) {
        self.fillsRow = fillsRow
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            content
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, maxHeight: fillsRow ? .infinity : nil, alignment: .topLeading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }
}

@MainActor
struct ManagePillButton: View {
    let title: String
    var icon: PantopusIcon?
    var destructive = false
    var identifier: String
    var isDisabled = false
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                if let icon {
                    Icon(icon, size: 13, color: destructive ? Theme.Color.error : Theme.Color.appText)
                }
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
        }
        .buttonStyle(.plain)
        .disabled(isDisabled)
        .opacity(isDisabled ? 0.5 : 1)
        .accessibilityIdentifier(identifier)
    }
}

// MARK: - Dates

@MainActor
struct ManageDatesSection: View {
    let rows: [ManageSlotRow]
    /// Today where the train is, at this device's midnight.
    let today: Date
    let isBusy: Bool
    let onAdd: @MainActor () -> Void
    /// A day chosen on the calendar that has no date to change.
    let onAddOn: @MainActor (Date) -> Void
    let onEdit: @MainActor (ManageSlotRow) -> Void
    let onRemove: @MainActor (ManageSlotRow) -> Void
    /// A recipient_delegate sees the dates but can't change them (the server refuses that role).
    var readOnly = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ManageSectionHeader(
                title: "Dates (\(rows.count))",
                actionTitle: readOnly ? nil : "Add date",
                actionIdentifier: "manageTrainAddDateButton",
                onAction: readOnly ? nil : onAdd
            )
            if !readOnly {
                Text(showsCalendar ? Self.howWithCalendar : Self.how)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if showsCalendar {
                let first = TrainDay.day(ofLocal: today)
                OrganizerSectionCard {
                    ManageDatesCalendar(
                        days: ManageTrainDays(rows, from: first),
                        today: first,
                        readOnly: readOnly,
                        onAdd: onAddOn,
                        onEdit: onEdit
                    )
                    .disabled(isBusy)
                }
            }
            if rows.isEmpty {
                OrganizerSectionCard {
                    Text("No dates added yet")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            } else {
                // Two across where the column holds two on a big screen.
                FittingColumns(minimum: 280, spacing: Spacing.s2, equalHeights: true) {
                    ForEach(rows) { row in
                        OrganizerSectionCard(fillsRow: true) { date(row) }
                    }
                }
            }
        }
        .accessibilityIdentifier("manageTrainDatesSection")
    }

    /// On an iPad and the open Duo; not at the accessibility text sizes, where its numbers stay small.
    private var showsCalendar: Bool {
        WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize && !(readOnly && rows.isEmpty)
    }

    private static let how = """
    Add a new date, move an open one, or remove one you no \
    longer need. If someone already signed up, remove the \
    helper first.
    """
    private static let howWithCalendar = """
    Choose a day to add a date or change its open one. If someone \
    already signed up, remove the helper first.
    """

    @ViewBuilder
    private func date(_ row: ManageSlotRow) -> some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: 2) {
                Text(row.dateLabel)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(row.metaLabel)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: Spacing.s2)
            Text(row.badge)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        if readOnly {
            EmptyView()
        } else if row.isEditable {
            HStack(spacing: Spacing.s2) {
                ManagePillButton(
                    title: "Edit",
                    icon: .pencil,
                    identifier: "manageTrainEditDate-\(row.id)",
                    isDisabled: isBusy
                ) { onEdit(row) }
                ManagePillButton(
                    title: "Remove",
                    icon: .trash2,
                    destructive: true,
                    identifier: "manageTrainRemoveDate-\(row.id)",
                    isDisabled: isBusy
                ) { onRemove(row) }
                Spacer(minLength: Spacing.s0)
            }
        } else {
            Text("A helper already has this date. Remove their signup before changing it.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextMuted)
        }
    }
}

// MARK: - Helper roster

@MainActor
struct ManageHelpersSection: View {
    let rows: [ManageHelperRow]
    /// The reservations read failed: no count, and no "No signups yet".
    var failed = false
    let isBusy: Bool
    let onShareAddress: @MainActor (ManageHelperRow) -> Void
    let onConfirm: @MainActor (ManageHelperRow) -> Void
    let onRemove: @MainActor (ManageHelperRow) -> Void
    /// A recipient_delegate confirms deliveries but can't share the address or remove a signup.
    var readOnly = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ManageSectionHeader(title: failed ? "Helpers" : "Helpers (\(rows.count))")
            if rows.isEmpty {
                OrganizerSectionCard {
                    Text(failed ? "Couldn't load signups" : "No signups yet")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            } else {
                // Two across where the column holds two on a big screen.
                FittingColumns(minimum: 320, spacing: Spacing.s2, equalHeights: true) {
                    ForEach(rows) { row in
                        OrganizerSectionCard(fillsRow: true) {
                            HStack(alignment: .top, spacing: Spacing.s2) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(row.name)
                                        .font(.system(size: 14, weight: .semibold))
                                        .foregroundStyle(Theme.Color.appText)
                                    if !row.slotLabel.isEmpty {
                                        Text(row.slotLabel)
                                            .pantopusTextStyle(.caption)
                                            .foregroundStyle(Theme.Color.appTextSecondary)
                                    }
                                    if !row.contribution.isEmpty {
                                        Text(row.contribution)
                                            .pantopusTextStyle(.caption)
                                            .foregroundStyle(Theme.Color.appTextMuted)
                                    }
                                    if let note = row.note {
                                        Text("\u{201C}\(note)\u{201D}")
                                            .pantopusTextStyle(.caption)
                                            .foregroundStyle(Theme.Color.appTextSecondary)
                                            .fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                                Spacer(minLength: Spacing.s2)
                                Text(row.status.capitalized)
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                            }
                            HStack(spacing: Spacing.s2) {
                                if row.status != "canceled", !row.hasDeliveryAddress {
                                    Text("Delivery address unavailable")
                                        .font(.system(size: 11.5))
                                        .foregroundStyle(Theme.Color.appTextSecondary)
                                } else if row.canShareAddress, !readOnly {
                                    ManagePillButton(
                                        title: row.isGuest ? "Email address" : "Share address",
                                        icon: .mapPin,
                                        identifier: "manageTrainShareAddress-\(row.id)",
                                        isDisabled: isBusy
                                    ) { onShareAddress(row) }
                                } else if row.status != "canceled", !row.canShareAddress {
                                    Text(row.isGuest ? "Exact location sent" : "Exact location shared")
                                        .font(.system(size: 11.5))
                                        .foregroundStyle(Theme.Color.success)
                                }
                                if row.canConfirm {
                                    ManagePillButton(
                                        title: "Confirm delivery",
                                        icon: .checkCircle,
                                        identifier: "manageTrainConfirmDelivery-\(row.id)",
                                        isDisabled: isBusy
                                    ) { onConfirm(row) }
                                }
                                if row.canRemove, !readOnly {
                                    ManagePillButton(
                                        title: "Remove",
                                        icon: .userMinus,
                                        destructive: true,
                                        identifier: "manageTrainRemoveHelper-\(row.id)",
                                        isDisabled: isBusy
                                    ) { onRemove(row) }
                                }
                                Spacer(minLength: Spacing.s0)
                            }
                        }
                    }
                }
            }
        }
        .accessibilityIdentifier("manageTrainHelpersSection")
    }
}

// MARK: - Co-organizers

@MainActor
struct ManageOrganizersSection: View {
    let rows: [ManageOrganizerRow]
    /// Only the primary organizer may edit the roster
    /// (`backend/routes/supportTrains.js:1055`).
    let canEdit: Bool
    let isBusy: Bool
    /// Opens the people picker.
    let onAdd: @MainActor () -> Void
    let onRemove: @MainActor (ManageOrganizerRow) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ManageSectionHeader(title: "Co-organizers")
            ForEach(rows) { row in
                OrganizerSectionCard {
                    HStack(spacing: Spacing.s2) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(row.name)
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(Theme.Color.appText)
                            Text(row.role.replacingOccurrences(of: "_", with: " ").capitalized)
                                .pantopusTextStyle(.caption)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        Spacer(minLength: Spacing.s2)
                        if canEdit, !row.isPrimary {
                            ManagePillButton(
                                title: "Remove",
                                icon: .userMinus,
                                destructive: true,
                                identifier: "manageTrainRemoveOrganizer-\(row.id)",
                                isDisabled: isBusy
                            ) { onRemove(row) }
                        }
                    }
                }
            }
            if canEdit {
                OrganizerSectionCard {
                    Text("Pick someone you know on Pantopus.")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    ManagePillButton(
                        title: "Add co-organizer",
                        icon: .userPlus,
                        identifier: "manageTrainAddOrganizerButton",
                        isDisabled: isBusy
                    ) { onAdd() }
                }
            }
        }
        .accessibilityIdentifier("manageTrainOrganizersSection")
    }
}

// MARK: - Nudge

@MainActor
struct ManageNudgeSection: View {
    let openSlotCount: Int
    /// False while the train has no dates: none are open, but none are filled either.
    var hasDates = true
    let draft: String?
    /// Shown above the editor when the AI draft failed and it holds a simple reminder instead.
    var draftNote: String?
    let isBusy: Bool
    let onDraft: @MainActor () -> Void
    let onEditDraft: @MainActor (String) -> Void
    let onSend: @MainActor () -> Void
    let onDiscard: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ManageSectionHeader(title: "Remind helpers")
            if openSlotCount == 0 {
                OrganizerSectionCard {
                    Text(hasDates ? "All slots are filled!" : "No dates added yet")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            } else {
                OrganizerSectionCard {
                    Text("\(openSlotCount) open \(openSlotCount == 1 ? "date" : "dates"). Draft a reminder for the campaign chat.")
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    if let draft {
                        if let draftNote {
                            Text(draftNote)
                                .font(.system(size: 12.5))
                                .foregroundStyle(Theme.Color.error)
                                .fixedSize(horizontal: false, vertical: true)
                                .accessibilityIdentifier("manageTrainNudgeDraftNote")
                        }
                        TextEditor(text: Binding(get: { draft }, set: { onEditDraft($0) }))
                            .frame(minHeight: 90)
                            .padding(Spacing.s2)
                            .typesInFieldOnTap()
                            .background(Theme.Color.appSurfaceSunken)
                            .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                            .accessibilityIdentifier("manageTrainNudgeDraftField")
                        HStack(spacing: Spacing.s2) {
                            ManagePillButton(
                                title: "Send to chat",
                                icon: .send,
                                identifier: "manageTrainSendNudgeButton",
                                isDisabled: isBusy || draft.trimmingCharacters(
                                    in: .whitespacesAndNewlines
                                ).isEmpty
                            ) { onSend() }
                            ManagePillButton(
                                title: "Discard",
                                icon: .x,
                                identifier: "manageTrainDiscardNudgeButton",
                                isDisabled: isBusy
                            ) { onDiscard() }
                            Spacer(minLength: Spacing.s0)
                        }
                    } else {
                        ManagePillButton(
                            title: "Draft a reminder",
                            icon: .megaphone,
                            identifier: "manageTrainDraftNudgeButton",
                            isDisabled: isBusy
                        ) { onDraft() }
                    }
                }
            }
        }
        .accessibilityIdentifier("manageTrainNudgeSection")
    }
}

// MARK: - Gift fund

@MainActor
struct ManageFundSection: View {
    let fund: SupportTrainFundDTO?
    /// Enabling is primary + co-organizer; disabling is primary-only
    /// (`backend/routes/supportTrains.js:1696` / l.1759).
    let canDisable: Bool
    let isBusy: Bool
    @Binding var goalDollars: String
    let onEnable: @MainActor () -> Void
    let onDisable: @MainActor () -> Void

    private var isEnabled: Bool {
        fund?.enabled == true
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ManageSectionHeader(title: "Gift fund")
            OrganizerSectionCard {
                if isEnabled {
                    Text(totalLabel)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text("People can chip in from the train's page.")
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                } else {
                    Text("Let people chip in money as well as meals.")
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                HStack(spacing: Spacing.s2) {
                    TextField("Goal in dollars (optional)", text: $goalDollars)
                        .textFieldStyle(.plain)
                        .keyboardType(.numberPad)
                        .padding(Spacing.s2)
                        .typesInFieldOnTap()
                        .background(Theme.Color.appSurfaceSunken)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                        .accessibilityLabel("Gift fund goal in dollars, optional")
                        .accessibilityIdentifier("manageTrainFundGoalField")
                    ManagePillButton(
                        title: isEnabled ? "Update goal" : "Enable fund",
                        icon: .gift,
                        identifier: "manageTrainEnableFundButton",
                        isDisabled: isBusy
                    ) { onEnable() }
                }
                if isEnabled, canDisable {
                    ManagePillButton(
                        title: "Disable fund",
                        icon: .x,
                        destructive: true,
                        identifier: "manageTrainDisableFundButton",
                        isDisabled: isBusy
                    ) { onDisable() }
                }
            }
        }
        .accessibilityIdentifier("manageTrainFundSection")
    }

    private var totalLabel: String {
        let total = Double(fund?.totalAmount ?? 0) / 100
        guard let goal = fund?.goalAmount, goal > 0 else {
            return String(format: "$%.0f raised", total)
        }
        return String(format: "$%.0f of $%.0f goal", total, Double(goal) / 100)
    }
}

// MARK: - Lifecycle

@MainActor
struct ManageLifecycleSection: View {
    let status: String
    let viewerRole: SupportTrainViewerRole
    let isBusy: Bool
    let onPublish: @MainActor () -> Void
    let onPause: @MainActor () -> Void
    let onResume: @MainActor () -> Void
    let onUnpublish: @MainActor () -> Void
    let onArchive: @MainActor () -> Void
    let onDelete: @MainActor () -> Void

    private var isLive: Bool {
        status == "published" || status == "active"
    }

    private var isPrimary: Bool {
        viewerRole == .primaryOrganizer
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ManageSectionHeader(title: "Train status · \(status.capitalized)")
            OrganizerSectionCard {
                // Back to draft is reversible: organizers can publish the draft again.
                if status == "draft", viewerRole.isOrganizer {
                    ManagePillButton(
                        title: "Publish train",
                        icon: .eye,
                        identifier: "manageTrainPublishButton",
                        isDisabled: isBusy
                    ) { onPublish() }
                }
                if isLive {
                    ManagePillButton(
                        title: "Pause train",
                        icon: .pause,
                        identifier: "manageTrainPauseButton",
                        isDisabled: isBusy
                    ) { onPause() }
                }
                if status == "paused" {
                    ManagePillButton(
                        title: "Resume train",
                        icon: .play,
                        identifier: "manageTrainResumeButton",
                        isDisabled: isBusy
                    ) { onResume() }
                }
                if isLive, isPrimary {
                    ManagePillButton(
                        title: "Unpublish (back to draft)",
                        icon: .eyeOff,
                        destructive: true,
                        identifier: "manageTrainUnpublishButton",
                        isDisabled: isBusy
                    ) { onUnpublish() }
                }
                if status == "completed", isPrimary {
                    ManagePillButton(
                        title: "Archive train",
                        icon: .archive,
                        destructive: true,
                        identifier: "manageTrainArchiveButton",
                        isDisabled: isBusy
                    ) { onArchive() }
                }
                if isPrimary {
                    ManagePillButton(
                        title: "Delete train",
                        icon: .trash2,
                        destructive: true,
                        identifier: "manageTrainDeleteButton",
                        isDisabled: isBusy
                    ) { onDelete() }
                    Text(LaunchFeatures.giftFunds
                        ? "Permanent. Only possible while no helper has committed and no gift-fund money has come in."
                        : "Permanent. Only possible while no helper has committed.")
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
        }
        .accessibilityIdentifier("manageTrainLifecycleSection")
    }
}
