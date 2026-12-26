//
//  StartSupportTrainWizardView.swift
//  Pantopus
//
//  P2.6 — Organizer compose flow for a new Support Train. Composes
//  `WizardShell` with three step bodies (Who & why · What & when ·
//  Review & launch) plus a terminal success step that hands the new
//  train's id back to the host stack via `onOpenTrain`.
//

// swiftlint:disable file_length

import SwiftUI

public struct StartSupportTrainWizardView: View {
    @State private var viewModel: StartSupportTrainWizardViewModel
    private let onDismiss: @MainActor () -> Void
    private let onOpenTrain: @MainActor (String) -> Void

    init(
        viewModel: StartSupportTrainWizardViewModel = StartSupportTrainWizardViewModel(),
        onDismiss: @escaping @MainActor () -> Void = {},
        onOpenTrain: @escaping @MainActor (String) -> Void = { _ in }
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onDismiss = onDismiss
        self.onOpenTrain = onOpenTrain
    }

    public var body: some View {
        ScrollViewReader { proxy in
            WizardShell(model: viewModel, identity: .warm) {
                stepBody
                launchErrorBanner
            }
            // On a big screen wide enough, the train's page as helpers will see it, filled in live beside the step; and
            // beside "Train launched", the page that opened.
            .livePreview { StartTrainPreviewPanel(viewModel: viewModel) }
            // The error sits under the review's last section. Bring it into view and read it
            // out, so a failed launch doesn't look like nothing happened.
            .onChange(of: viewModel.launchError) { _, error in
                guard let error else { return }
                Task { @MainActor in
                    withAnimation { proxy.scrollTo(launchErrorID, anchor: .bottom) }
                    AccessibilityNotification.Announcement(error).post()
                }
            }
            .onChange(of: viewModel.pendingEvent) { _, event in
                handle(event)
            }
            .accessibilityIdentifier("startSupportTrainWizard")
        }
    }

    private let launchErrorID = "startSupportTrainLaunchError"

    @ViewBuilder
    private var launchErrorBanner: some View {
        if let error = viewModel.launchError {
            StartSupportTrainErrorBanner(message: error)
                .id(launchErrorID)
        }
    }

    @ViewBuilder
    private var stepBody: some View {
        switch viewModel.step {
        case .whoAndWhy: StartSupportTrainWhoAndWhyStep(viewModel: viewModel)
        case .whatAndWhen: StartSupportTrainWhatAndWhenStep(viewModel: viewModel)
        case .reviewAndLaunch: StartSupportTrainReviewStep(viewModel: viewModel)
        case .success: StartSupportTrainSuccessStep(viewModel: viewModel)
        }
    }

    private func handle(_ event: StartSupportTrainEvent?) {
        guard let event else { return }
        switch event {
        case .dismiss: onDismiss()
        case let .openTrain(trainId): onOpenTrain(trainId)
        }
        viewModel.acknowledgePendingEvent()
    }
}

// MARK: - Shared building blocks

private struct StartSupportTrainErrorBanner: View {
    let message: String

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.alertCircle, size: 14, color: Theme.Color.error)
            Text(message)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.Color.error)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Theme.Color.errorBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityIdentifier("startSupportTrainLaunchError")
    }
}

private struct OverlineLabel: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 10, weight: .bold))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .kerning(0.6)
    }
}

private struct LabeledField<Body: View>: View {
    let label: String
    let content: () -> Body

    init(_ label: String, @ViewBuilder content: @escaping () -> Body) {
        self.label = label
        self.content = content
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            OverlineLabel(text: label)
            content()
        }
    }
}

// MARK: - Step 1 · Who & why

private struct StartSupportTrainWhoAndWhyStep: View {
    let viewModel: StartSupportTrainWizardViewModel
    @FocusState private var isQueryFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            TrainChip()
            HeadlineBlock("Who is this for, and why?")
            SubcopyBlock(
                "A support train coordinates meals around someone going through something. Pick the person and say what's happening."
            )
            beneficiarySection
            // The occasion picker is gone: nothing sent it (C3).
            if viewModel.isInviteRecipientBranch {
                invitePrivacyHint
            } else {
                contextNoteSection
                privacySection
                if !viewModel.inviteOnly, !viewModel.blockVisible {
                    // The default (A2): who can open a train with both switches off.
                    Text("Both off: anyone with the link. It isn't listed anywhere; share the link with the people you choose.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("startSupportTrainLinkAudienceNote")
                }
            }
            StepRail(current: 1)
        }
    }

    private var beneficiarySection: some View {
        LabeledField("RECIPIENT") {
            VStack(alignment: .leading, spacing: 6) {
                if viewModel.isInviteRecipientBranch, let candidate = viewModel.inviteCandidate {
                    InviteRecipientCard(
                        candidate: candidate,
                        selectedMethod: viewModel.inviteMethod,
                        onClear: { viewModel.searchAgain() },
                        onSelectMethod: { viewModel.selectInviteMethod($0) }
                    )
                } else if let selected = viewModel.selectedBeneficiary {
                    StartTrainRecipientCard(
                        recipient: selected,
                        mutuals: viewModel.recipientMutuals
                    ) {
                        viewModel.clearBeneficiary()
                    }
                } else {
                    searchField
                    if !viewModel.beneficiaryResults.isEmpty {
                        resultList
                    }
                    if viewModel.beneficiarySearchFailed {
                        searchFailedRow
                    } else {
                        Text("Search people on Pantopus, or type a name.")
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.Color.appTextMuted)
                    }
                }
            }
        }
        // The no-match card waits until the name is typed (see
        // `isEditingBeneficiaryQuery`).
        .onChange(of: isQueryFocused) { _, focused in
            viewModel.setEditingBeneficiaryQuery(focused)
        }
    }

    /// A failed search found nobody, so it says so instead of "no one by
    /// that name", and offers the search again.
    private var searchFailedRow: some View {
        HStack(spacing: Spacing.s1) {
            Text("Couldn't search right now.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.Color.appTextMuted)
            Button { viewModel.retryBeneficiarySearch() } label: {
                Text("Try again").pointerHighlight(outset: Spacing.s2).mailTapReach(horizontal: Spacing.s2, vertical: Spacing.s3)
            }
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(Theme.Color.primaryInk)
            .accessibilityIdentifier("startSupportTrainRecipientSearchRetry")
        }
    }

    private var searchField: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.search, size: 14, color: Theme.Color.appTextSecondary)
                .allowsHitTesting(false)
            TextField("Search by name or username", text: Binding(
                get: { viewModel.beneficiaryQuery },
                set: { viewModel.updateBeneficiaryQuery($0) }
            ))
            .autocorrectionDisabled()
            .font(Theme.Font.small)
            .focused($isQueryFocused)
            .accessibilityLabel("Recipient")
            .accessibilityIdentifier("startSupportTrainBeneficiaryField")
            if viewModel.isSearchingBeneficiary {
                ProgressView().scaleEffect(0.7).allowsHitTesting(false)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .frame(height: 44)
        .typesInFieldOnTap($isQueryFocused)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }

    private var resultList: some View {
        VStack(spacing: Spacing.s0) {
            ForEach(Array(viewModel.beneficiaryResults.enumerated()), id: \.element.id) { index, recipient in
                Button {
                    viewModel.selectBeneficiary(recipient)
                } label: {
                    HStack(spacing: 10) {
                        Icon(.user, size: 16, color: Theme.Color.primaryInk)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(recipient.name ?? MadeUpUsername.chosen(recipient.username) ?? "Recipient")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(Theme.Color.appText)
                            if let address = recipient.homeAddress {
                                Text(address)
                                    .font(.system(size: 11))
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                                    .lineLimit(1)
                            }
                        }
                        Spacer()
                        Icon(.chevronRight, size: 14, color: Theme.Color.appTextSecondary)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .padding(.vertical, 10)
                    .contentShape(Rectangle())
                    .pointerRowHover()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("startSupportTrainResult_\(recipient.userId)")
                if index < viewModel.beneficiaryResults.count - 1 {
                    Rectangle()
                        .fill(Theme.Color.appBorder)
                        .frame(height: 1)
                        .padding(.leading, Spacing.s3)
                }
            }
        }
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }

    private var contextNoteSection: some View {
        LabeledField("SHORT NOTE") {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ZStack(alignment: .topLeading) {
                    if viewModel.reason.isEmpty {
                        Text("Add a few details so helpers know what kind of help fits.")
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.Color.appTextMuted)
                            .padding(.top, Spacing.s2)
                            .padding(.leading, Spacing.s1)
                    }
                    TextEditor(text: Binding(
                        get: { viewModel.reason },
                        set: { viewModel.updateReason($0) }
                    ))
                    .frame(minHeight: 96)
                    .scrollContentBackground(.hidden)
                    .accessibilityLabel("Short note")
                    .accessibilityIdentifier("startSupportTrainReasonField")
                }
                HStack(spacing: Spacing.s1) {
                    Icon(.lock, size: 10, color: Theme.Color.appTextMuted)
                    Text("Visible to the audience you choose for this train")
                        .font(.system(size: 10))
                        .foregroundStyle(Theme.Color.appTextMuted)
                    Spacer()
                    Text("\(viewModel.reasonRemainingChars) left")
                        .font(.system(size: 10))
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .accessibilityIdentifier("startSupportTrainReasonRemaining")
                }
                .allowsHitTesting(false)
            }
            .padding(Spacing.s2)
            .typesInFieldOnTap()
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
    }

    private var privacySection: some View {
        VStack(spacing: Spacing.s0) {
            privacyToggleRow(
                icon: .usersRound,
                title: "My connections only",
                subtitle: "Only your connections and people you invite can open it",
                isOn: Binding(
                    get: { viewModel.inviteOnly },
                    set: { viewModel.toggleInviteOnly($0) }
                ),
                identifier: "startSupportTrainInviteOnly"
            )
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            privacyToggleRow(
                icon: .home,
                title: "List it for people near you",
                // The Tasks list shows block-visible trains to people nearby
                // (about 25 mi); it doesn't check verification or a block.
                subtitle: "People nearby on Pantopus can see and offer",
                isOn: Binding(
                    get: { viewModel.blockVisible },
                    set: { viewModel.toggleBlockVisible($0) }
                ),
                identifier: "startSupportTrainBlockVisible"
            )
        }
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private func privacyToggleRow(
        icon: PantopusIcon,
        title: String,
        subtitle: String,
        isOn: Binding<Bool>,
        identifier: String
    ) -> some View {
        HStack(spacing: 10) {
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .fill(isOn.wrappedValue ? Theme.Color.warmAmberBg : Theme.Color.appSurfaceSunken)
                .frame(width: 30, height: 30)
                .overlay(
                    Icon(
                        icon,
                        size: 14,
                        color: isOn.wrappedValue ? Theme.Color.warmAmber : Theme.Color.appTextSecondary
                    )
                )
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(subtitle)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer()
            Toggle("", isOn: isOn)
                .labelsHidden()
                .tint(Theme.Color.warmAmber)
                .accessibilityLabel(title)
                .accessibilityIdentifier(identifier)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 10)
    }

    private var invitePrivacyHint: some View {
        HStack(alignment: .top, spacing: 10) {
            Icon(.shield, size: 14, color: Theme.Color.appTextSecondary)
                .padding(.top, 1)
            // No invite goes to the recipient, so nothing is waiting on them to accept.
            Text("Only people you share the link with can open it.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityIdentifier("startSupportTrainInvitePrivacyHint")
    }
}

// MARK: - Step 2 · What & when

private struct StartSupportTrainWhatAndWhenStep: View {
    let viewModel: StartSupportTrainWizardViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            HeadlineBlock("What's the rotation?")
            SubcopyBlock(
                "Pick the dates the train runs, the days and time meals arrive, and where they go. We'll generate the calendar next."
            )
            // Only meal trains are built; Rides, Childcare, Errands and Dog walks stay hidden (C3).
            dateRangeSection
            weekdaySection
            startTimeSection
            slotDurationSection
            LabeledField("WHERE HELP GOES") {
                SupportTrainWhereSection(model: viewModel.whereModel, identifier: "startSupportTrainWhere")
            }
            if let problem = viewModel.scheduleProblem {
                Text(problem)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.warmAmber)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("startSupportTrainScheduleProblem")
            }
        }
    }

    private static let weekdayLetters = ["S", "M", "T", "W", "T", "F", "S"]
    private static let weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

    private var weekdaySection: some View {
        LabeledField("DAYS") {
            HStack(spacing: Spacing.s2) {
                ForEach(0..<7, id: \.self) { day in
                    let isOn = viewModel.weekdays.contains(day)
                    Button { viewModel.toggleWeekday(day) } label: {
                        Text(Self.weekdayLetters[day])
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(isOn ? Theme.Color.appTextInverse : Theme.Color.appTextStrong)
                            .frame(minWidth: 36, minHeight: 36)
                            .background(isOn ? Theme.Color.primarySolid : Theme.Color.appSurface)
                            .overlay(Circle().stroke(isOn ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: 1))
                            .clipShape(Circle())
                            .pointerLift(cornerRadius: Radii.pill)
                            .mailTapReach(horizontal: Spacing.s1, vertical: Spacing.s1)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Self.weekdayNames[day])
                    .accessibilityAddTraits(isOn ? .isSelected : [])
                    .accessibilityIdentifier("startSupportTrainWeekday_\(day)")
                }
            }
        }
    }

    private var startTimeSection: some View {
        LabeledField("ARRIVES FROM") {
            HStack {
                Text("Start time")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Spacer()
                DatePicker(
                    "",
                    selection: Binding(get: { viewModel.startTime }, set: { viewModel.startTime = $0 }),
                    displayedComponents: .hourAndMinute
                )
                .labelsHidden()
                .accessibilityLabel("Start time")
                .accessibilityIdentifier("startSupportTrainStartTime")
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        }
    }

    private var dateRangeSection: some View {
        LabeledField("DATES") {
            VStack(spacing: Spacing.s2) {
                dateRow(
                    label: "Starts",
                    date: Binding(
                        get: { viewModel.startDate },
                        set: { viewModel.setStartDate($0) }
                    ),
                    range: Calendar.current.startOfDay(for: Date())...,
                    identifier: "startSupportTrainStartDate"
                )
                dateRow(
                    label: "Ends",
                    date: Binding(
                        get: { viewModel.endDate },
                        set: { viewModel.setEndDate($0) }
                    ),
                    range: viewModel.startDate...,
                    identifier: "startSupportTrainEndDate"
                )
            }
        }
    }

    private func dateRow(
        label: String,
        date: Binding<Date>,
        range: PartialRangeFrom<Date>? = nil,
        identifier: String
    ) -> some View {
        HStack {
            Text(label)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Spacer()
            Group {
                if let range {
                    DatePicker(
                        "",
                        selection: date,
                        in: range,
                        displayedComponents: .date
                    )
                } else {
                    DatePicker(
                        "",
                        selection: date,
                        displayedComponents: .date
                    )
                }
            }
            .labelsHidden()
            .accessibilityIdentifier(identifier)
        }
        .padding(.horizontal, Spacing.s3)
        .frame(height: 48)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }

    private var slotDurationSection: some View {
        LabeledField("SLOT LENGTH") {
            // All in sight on a big screen, on more lines where they need them; a phone's row scrolls sideways.
            BizChipRow(spacing: WideLayout.isBigScreen ? Spacing.s3 : Spacing.s2) {
                ForEach(StartSupportTrainSlotDuration.allCases) { option in
                    let isActive = viewModel.slotDuration == option
                    Button {
                        viewModel.selectSlotDuration(option)
                    } label: {
                        Text(option.title)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(
                                isActive ? Theme.Color.appTextInverse : Theme.Color.appTextStrong
                            )
                            .padding(.horizontal, Spacing.s3)
                            .frame(height: 32)
                            .background(isActive ? Theme.Color.primarySolid : Theme.Color.appSurface)
                            .overlay(
                                Capsule().stroke(
                                    isActive ? Theme.Color.primary600 : Theme.Color.appBorder,
                                    lineWidth: 1
                                )
                            )
                            .clipShape(Capsule())
                            .pointerLift(cornerRadius: Radii.pill)
                            .mailTapReach(vertical: 6)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("startSupportTrainSlotDuration_\(option.rawValue)")
                }
            }
        }
    }
}

// MARK: - Step 3 · Review & launch

private struct StartSupportTrainReviewStep: View {
    let viewModel: StartSupportTrainWizardViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            HeadlineBlock("Look it over")
            SubcopyBlock(
                "Here's the calendar: \(Self.dates(viewModel.generatedSlots.count)). " +
                    "Decide who can see this, then launch."
            )
            summaryCard
            slotGridSection
            optionsSection
        }
    }

    static func dates(_ count: Int) -> String {
        "\(count) \(count == 1 ? "date" : "dates")"
    }

    private var summaryCard: some View {
        VStack(alignment: .leading, spacing: 6) {
            reviewLine(
                "Recipient",
                value: viewModel.selectedBeneficiary?.name
                    ?? MadeUpUsername.chosen(viewModel.selectedBeneficiary?.username)
                    ?? viewModel.beneficiaryQuery
            )
            reviewLine("Kind", value: viewModel.kind.title)
            reviewLine("Where", value: viewModel.whereModel.summary ?? "")
            reviewLine("Each lasts", value: viewModel.slotDuration.title)
            reviewLine("Dates to fill", value: "\(viewModel.generatedSlots.count)")
            if !viewModel.reason.isEmpty {
                reviewLine("Story", value: viewModel.reason)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityIdentifier("startSupportTrainReviewSummary")
    }

    private func reviewLine(_ label: String, value: String) -> some View {
        HStack(alignment: .top) {
            Text(label)
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(width: 110, alignment: .leading)
            Text(value.isEmpty ? "—" : value)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appText)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var slotGridSection: some View {
        LabeledField("DATES TO FILL") {
            VStack(spacing: Spacing.s0) {
                if viewModel.generatedSlots.isEmpty {
                    Text("Pick a date range to generate slots.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                } else {
                    ForEach(Array(viewModel.generatedSlots.enumerated()), id: \.element.id) { index, slot in
                        slotRow(slot)
                        if index < viewModel.generatedSlots.count - 1 {
                            Rectangle()
                                .fill(Theme.Color.appBorderSubtle)
                                .frame(height: 1)
                                .padding(.leading, 14)
                        }
                    }
                }
            }
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .accessibilityIdentifier("startSupportTrainSlotGrid")
        }
    }

    private func slotRow(_ slot: StartSupportTrainSlot) -> some View {
        HStack(spacing: Spacing.s3) {
            ZStack {
                RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                    .fill(Theme.Color.primary50)
                    .frame(width: 36, height: 36)
                Icon(.calendar, size: 16, color: Theme.Color.primaryInk)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(slot.dayLabel)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(slot.timeLabel)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer()
            Text("Open")
                .font(.system(size: 10, weight: .bold))
                .kerning(0.4)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.horizontal, Spacing.s2)
                .padding(.vertical, 3)
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(Capsule())
        }
        .padding(14)
        .accessibilityIdentifier("startSupportTrainSlotRow_\(slot.dateKey)")
    }

    private var optionsSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            helperDetailsSection
            visibilitySection
        }
    }

    /// What helpers should know, as the web asks it (A1).
    private var helperDetailsSection: some View {
        LabeledField("FOR HELPERS") {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Stepper(
                    value: Binding(get: { viewModel.householdSize }, set: { viewModel.householdSize = $0 }),
                    in: 0...50
                ) {
                    Text(viewModel.householdSize == 0 ? "Household size: not set" : "Household of \(viewModel.householdSize)")
                        .font(.system(size: 13.5))
                        .foregroundStyle(Theme.Color.appText)
                }
                .accessibilityIdentifier("startSupportTrainHousehold")
                detailField(
                    "Allergies (peanuts, shellfish…)",
                    text: Binding(get: { viewModel.allergies }, set: { viewModel.allergies = $0 }),
                    id: "Allergies"
                )
                detailField("Diet (vegetarian…)", text: Binding(get: { viewModel.diet }, set: { viewModel.diet = $0 }), id: "Diet")
                if let problem = viewModel.detailsProblem {
                    Text(problem)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("startSupportTrainDetailsProblem")
                }
                detailField(
                    "Instructions (gate code, doorbell…)",
                    text: Binding(get: { viewModel.instructions }, set: { viewModel.updateInstructions($0) }),
                    id: "Instructions"
                )
                Toggle(isOn: Binding(get: { viewModel.contactless }, set: { viewModel.contactless = $0 })) {
                    Text("Contactless drop-off")
                        .font(.system(size: 13.5))
                        .foregroundStyle(Theme.Color.appText)
                }
                .tint(Theme.Color.primary600)
                .accessibilityIdentifier("startSupportTrainContactless")
                Text(
                    "Allergies and household show to anyone who can open the train; " +
                        "instructions only to helpers you share the address with."
                )
                .font(.system(size: 11))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            }
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        }
    }

    private func detailField(_ placeholder: String, text: Binding<String>, id: String) -> some View {
        TextField(placeholder, text: text, axis: .vertical)
            .font(.system(size: 13.5))
            .padding(Spacing.s2)
            .typesInFieldOnTap()
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
            .accessibilityLabel(id)
            .accessibilityIdentifier("startSupportTrain\(id)Field")
    }

    private var visibilitySection: some View {
        VStack(alignment: .leading, spacing: 6) {
            OverlineLabel(text: "VISIBILITY")
            VStack(spacing: Spacing.s2) {
                ForEach(StartSupportTrainVisibility.allCases) { option in
                    visibilityRow(option)
                }
            }
        }
    }

    private func visibilityRow(_ option: StartSupportTrainVisibility) -> some View {
        let isSelected = viewModel.visibility == option
        return Button {
            viewModel.selectVisibility(option)
        } label: {
            HStack(spacing: Spacing.s3) {
                ZStack {
                    Circle()
                        .stroke(
                            isSelected ? Theme.Color.primary600 : Theme.Color.appBorderStrong,
                            lineWidth: 2
                        )
                        .frame(width: 20, height: 20)
                    if isSelected {
                        Circle().fill(Theme.Color.primary600).frame(width: 10, height: 10)
                    }
                }
                Icon(
                    option.icon,
                    size: 16,
                    color: isSelected ? Theme.Color.primaryInk : Theme.Color.appTextSecondary
                )
                VStack(alignment: .leading, spacing: 2) {
                    Text(option.title)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(option.subtitle)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer()
            }
            .padding(Spacing.s3)
            .background(isSelected ? Theme.Color.primary50 : Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(
                        isSelected ? Theme.Color.primary600 : Theme.Color.appBorder,
                        lineWidth: 1
                    )
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerCardHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("startSupportTrainVisibility_\(option.rawValue)")
    }
}

// MARK: - Step 4 · Success

private struct StartSupportTrainSuccessStep: View {
    let viewModel: StartSupportTrainWizardViewModel

    /// The dates the server saved, not the ones the phone made (a passed one is skipped).
    private var savedDates: Int {
        viewModel.savedDateCount ?? viewModel.generatedSlots.count
    }

    var body: some View {
        VStack(spacing: Spacing.s4) {
            ZStack {
                Circle().fill(Theme.Color.successBg).frame(width: 96, height: 96)
                Icon(.checkCircle, size: 56, color: Theme.Color.success)
            }
            .padding(.top, Spacing.s5)
            Text("Train launched")
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Text(
                "\(StartSupportTrainReviewStep.dates(savedDates)) \(savedDates == 1 ? "is" : "are") open to " +
                    "\(viewModel.visibility.audience). Share the link, and manage the train from its page."
            )
            .font(.system(size: 13))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .padding(.horizontal, Spacing.s3)
            if let name = viewModel.recipientNotLinkedName {
                // The account picked isn't linked to the train (A13): say so, and what that means.
                Text(
                    "\(name) isn't one of your connections, so the train isn't linked to their account. " +
                        "Share the link with them, or connect first and add them later."
                )
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.warmAmber)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s3)
                .accessibilityIdentifier("startSupportTrainRecipientNotLinked")
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("startSupportTrainSuccess")
    }
}

#Preview {
    StartSupportTrainWizardView()
}
