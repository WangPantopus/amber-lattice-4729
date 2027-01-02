//
//  RescheduleReassignSheet.swift
//  Pantopus
//
//  E4 Reschedule / Reassign Sheet (Stream I8), for the host: current time → new time, the tz-aware days and times, and,
//  for a home or a business, who takes it. Moving a booking moves it at once and tells the guest. A 409 `SLOT_CONFLICT`
//  recovers through the Foundation `SlotTakenSheet`. The view-model lives in `RescheduleReassignViewModel.swift`.
//

import SwiftUI

// swiftlint:disable:next type_body_length
struct RescheduleReassignSheet: View {
    @State private var viewModel: RescheduleReassignViewModel
    @State private var showTimezone = false
    private let seats: Int?
    let onCompleted: () async -> Void
    let onSaid: (String) async -> Void

    init(
        viewModel: RescheduleReassignViewModel,
        seats: Int? = nil,
        onCompleted: @escaping () async -> Void,
        onSaid: @escaping (String) async -> Void
    ) {
        _viewModel = State(wrappedValue: viewModel)
        self.seats = seats
        self.onCompleted = onCompleted
        self.onSaid = onSaid
    }

    var body: some View {
        @Bindable var viewModel = viewModel
        return pickerView
            .presentationDetents([.large])
            // Page-sized on an iPad: the calendar and times need the room.
            .presentationSizingPageOnIPad()
            .presentationDragIndicator(.visible)
            .background(Theme.Color.appSurface)
            .task { await viewModel.load() }
            .task { await viewModel.readTeam() }
            .task { await viewModel.readClass(seats: seats) }
            .sheet(isPresented: $showTimezone) {
                TimezoneSelectorSheet(
                    selectedIdentifier: viewModel.timezoneId,
                    accent: viewModel.accent,
                    onSelect: { id in Task { await viewModel.changeTimezone(id) } },
                    onDone: { showTimezone = false }
                )
                // A steady card on iPad: the search's results would otherwise grow and shrink it.
                .frame(idealHeight: 560)
                .presentationDetentsFittingContentOnIPad([.large])
            }
            .sheet(isPresented: $viewModel.showSlotTaken) {
                SlotTakenSheet(
                    alternatives: viewModel.conflictAlternatives,
                    takenTimeLabel: viewModel.newTimeLabel,
                    timeZoneIdentifier: viewModel.timezoneId,
                    accent: viewModel.accent,
                    onSelect: { alt in Task { await close(viewModel.chooseAlternative(alt)) } },
                    onPickAnotherTime: { viewModel.dismissSlotTaken() }
                )
                .dismissesOnEscape()
                .presentationDetentsFittingContentOnIPad([.medium, .large])
            }
            .dismissesOnEscape(enabled: !viewModel.submitting)
            // While it is being sent it stays, on a phone too: only it says when that failed.
            .keepsTypedWords(false, isBusy: viewModel.submitting)
            .accessibilityIdentifier("scheduling.rescheduleSheet")
    }

    // MARK: - Picker

    private var pickerView: some View {
        VStack(spacing: Spacing.s0) {
            ScrollView {
                // Where the sheet holds two phone-wide columns (page-sized on an iPad): the booking, its new time
                // and who takes it on the left, the day picker and times on the right; elsewhere one column in this
                // order.
                WideColumns {
                    // JSX SectionTitle: 16.5pt/700 (not the shared 17pt SheetTitle).
                    Text(viewModel.canReassign && viewModel.eligibleHostCount > 0 ? "Reschedule & reassign" : "Pick a new time")
                        .font(.system(size: 16.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .schedulingSection(.leading, order: 0)
                    currentToNew.schedulingSection(.leading, order: 1)
                    // JSX FrameMemberPicker: the "Assign to" avatar rail sits
                    // between the current→new header and the tz/day/slot picker.
                    if viewModel.canReassign {
                        Group { assignToSection }.schedulingSection(.leading, order: 2)
                    }
                    Group { slotSection }.schedulingSection(.trailing, order: 3)
                    // FrameMemberPicker shows the reassign explainer when a
                    // teammate is targeted.
                    if viewModel.canReassign, viewModel.selectedReassignHostId != nil {
                        reassignExplainer.schedulingSection(.leading, order: 4)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s4)
                .padding(.bottom, Spacing.s4)
                // In the sheet's corner, in one column (after the title) and in two (after the time zone).
                .overlay(alignment: .topTrailing) {
                    if WideLayout.isBigScreen { BookingSheetCloseButton().disabled(viewModel.submitting).padding(Spacing.s4) }
                }
            }
            footer
        }
    }

    /// JSX Frames 1/2/3: tz chip → 5-day weekday strip → flat slot list, with a
    /// loading shimmer and a no-availability empty card. Mirrors the design (and
    /// Android) rather than reusing the month-calendar SlotPicker.
    @ViewBuilder
    private var slotSection: some View {
        if let stays = viewModel.classStays { ClassStaysNote(text: stays) }
        tzChip.padding(.trailing, WideLayout.isBigScreen ? BookingSheetCloseButton.side + Spacing.s2 : 0)
        monthHeader
        if case let .error(message) = viewModel.phase {
            loadError(message)
        } else {
            days
        }
    }

    private func loadError(_ message: String) -> some View {
        VStack(spacing: Spacing.s2) {
            inlineError(message)
            Button { Task { await viewModel.refresh() } } label: {
                Text("Try again")
                    .pointerHighlightsWords()
                    .hitAreaOnBigScreens(horizontal: Spacing.s2, vertical: 13)
            }
            .scaledFont(15, weight: .semibold)
            .foregroundStyle(viewModel.accent)
            .frame(minHeight: 44)
        }
    }

    @ViewBuilder
    private var days: some View {
        switch viewModel.slotPickerState {
        // Reschedule is single-owner, so the team-compose states (.composing /
        // .composedEmpty) and the .noAvailabilityAnywhere terminal don't arise;
        // map them onto the nearest single-owner rendering defensively.
        case .loading, .composing:
            slotLoadingSkeleton
        case .noAvailability, .noAvailabilityAnywhere, .composedEmpty:
            dayStrip
            noAvailabilityCard
        case .dayFull, .loaded:
            dayStrip
            if viewModel.daySlots.isEmpty {
                noAvailabilityCard
            } else {
                slotList
            }
        }
    }

    /// JSX TzChip: globe + "Times in <zone> · tap to change", no trailing chevron.
    private var tzChip: some View {
        Button { showTimezone = true } label: {
            HStack(spacing: Spacing.s2) {
                Icon(.globe, size: 13, color: Theme.Color.appTextSecondary)
                Text("Times in \(viewModel.timezoneLabel) · tap to change")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    // A long zone's name keeps to one line beside the ✕.
                    .lineLimit(WideLayout.isBigScreen ? 1 : nil)
                    .minimumScaleFactor(WideLayout.isBigScreen ? 0.8 : 1)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(height: 28)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                    .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
            .pointerLift(cornerRadius: Radii.pill)
            .hitAreaOnBigScreens(vertical: Spacing.s2)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("scheduling.reschedule.timezone")
    }

    /// The month the days are in, and the way to the next.
    private var monthHeader: some View {
        HStack(spacing: Spacing.s1) {
            Text(viewModel.monthLabel)
                .scaledFont(15, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
            Spacer(minLength: Spacing.s2)
            monthButton(icon: .chevronLeft, label: "Previous month", isEnabled: viewModel.canGoBackAMonth) {
                await viewModel.changeMonth(-1)
            }
            monthButton(icon: .chevronRight, label: "Next month", isEnabled: true) { await viewModel.changeMonth(1) }
        }
    }

    private func monthButton(
        icon: PantopusIcon,
        label: String,
        isEnabled: Bool,
        action: @escaping @MainActor () async -> Void
    ) -> some View {
        Button { Task { await action() } } label: {
            Icon(icon, size: 18, color: isEnabled ? Theme.Color.appText : Theme.Color.appTextMuted)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .disabled(!isEnabled)
        .accessibilityLabel(label)
    }

    /// JSX DayStrip: a horizontal 48×58 weekday-chip strip (radius 13), accent
    /// fill on the selected day.
    private var dayStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(viewModel.dayStripEntries) { entry in
                    let isOn = entry.isSelected
                    Button { viewModel.selectDate(entry.date) } label: {
                        VStack(spacing: 3) {
                            Text(entry.weekday)
                                .font(.system(size: 10.5, weight: .semibold))
                                .foregroundStyle(isOn ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
                            Text(entry.dayNumber)
                                .font(.system(size: 16, weight: .bold))
                                .foregroundStyle(isOn ? Theme.Color.appTextInverse : Theme.Color.appText)
                        }
                        .frame(width: 48, height: 58)
                        .background {
                            RoundedRectangle(cornerRadius: 13, style: .continuous)
                                .fill(isOn ? viewModel.accent : Theme.Color.appSurface)
                        }
                        .overlay {
                            if !isOn {
                                RoundedRectangle(cornerRadius: 13, style: .continuous)
                                    .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                            }
                        }
                        .pointerCardHover(cornerRadius: 13)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .accessibilityIdentifier("scheduling.reschedule.dayStrip")
    }

    /// JSX SlotList: a flat stack of full-label slot rows ("Tue Oct 21 ·
    /// 2:00–2:30 PM · PT"), selected row tinted + check-circle.
    private var slotList: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(viewModel.daySlots, id: \.self) { slot in
                let isOn = slot.start == viewModel.selectedSlot?.start
                Button { viewModel.selectSlot(slot) } label: {
                    HStack(spacing: Spacing.s2) {
                        Text(viewModel.slotRowLabel(slot))
                            .font(.system(size: 12.5, weight: isOn ? .bold : .semibold))
                            .foregroundStyle(Theme.Color.appText)
                        Spacer(minLength: Spacing.s0)
                        if isOn {
                            Icon(.checkCircle, size: 18, color: viewModel.accent)
                        }
                    }
                    .padding(.horizontal, Spacing.s4)
                    .frame(minHeight: 46)
                    .frame(maxWidth: .infinity)
                    .background(isOn ? viewModel.owner.theme.accentBg : Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .strokeBorder(isOn ? viewModel.accent : Theme.Color.appBorder, lineWidth: 1.5)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .pointerCardHover(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
            }
        }
        .accessibilityIdentifier("scheduling.reschedule.slotList")
    }

    /// JSX Frame 1 shimmer: a 5-chip day-strip row over four flat slot rows.
    private var slotLoadingSkeleton: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(spacing: Spacing.s2) {
                ForEach(0..<5, id: \.self) { _ in
                    Shimmer(width: 48, height: 58, cornerRadius: 13)
                }
            }
            VStack(spacing: Spacing.s2) {
                ForEach(0..<4, id: \.self) { _ in
                    Shimmer(height: 46, cornerRadius: Radii.md)
                }
            }
        }
        .accessibilityLabel("Loading times")
    }

    /// JSX FrameNoAvail: a 64pt sunken disc + headline + body.
    private var noAvailabilityCard: some View {
        VStack(spacing: Spacing.s4) {
            ZStack {
                Circle()
                    .fill(Theme.Color.appSurfaceSunken)
                    .frame(width: 64, height: 64)
                Icon(.calendarX, size: 28, color: Theme.Color.appTextSecondary)
            }
            VStack(spacing: Spacing.s1) {
                Text("No open times this month")
                    .font(.system(size: 14.5, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text("Look at the next month, or message them.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s6)
    }

    private var currentToNew: some View {
        VStack(spacing: Spacing.s1) {
            HStack(spacing: Spacing.s2) {
                Icon(.calendar, size: 16, color: Theme.Color.appTextMuted)
                Text(viewModel.currentTimeLabel)
                    .font(.system(size: 12.5))
                    .strikethrough()
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Spacer(minLength: Spacing.s0)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 40)
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))

            Icon(.arrowDown, size: 16, color: Theme.Color.appTextMuted)

            HStack(spacing: Spacing.s2) {
                Icon(.calendarClock, size: 16, color: viewModel.newTimeLabel == nil ? Theme.Color.appTextMuted : viewModel.accent)
                Text(viewModel.newTimeLabel ?? "New time")
                    .font(.system(size: 12.5, weight: viewModel.newTimeLabel == nil ? .medium : .bold))
                    .foregroundStyle(viewModel.newTimeLabel == nil ? Theme.Color.appTextMuted : Theme.Color.appText)
                Spacer(minLength: Spacing.s0)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 40)
            .background(viewModel.newTimeLabel == nil ? Theme.Color.appSurface : viewModel.owner.theme.accentBg)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .strokeBorder(
                        viewModel.newTimeLabel == nil ? Theme.Color.appBorderStrong : viewModel.accent,
                        style: StrokeStyle(lineWidth: 1.5, dash: viewModel.newTimeLabel == nil ? [4, 4] : [])
                    )
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
    }

    /// JSX FrameMemberPicker "Assign to" block: an uppercase overline above a
    /// horizontal avatar rail. Ids only (no roster names yet, same data-gap as
    /// Android's MemberOption) — the rail shows id-initials with a leading
    /// "keep current host" affordance (the design's `+`/`All` avatar).
    @ViewBuilder
    private var assignToSection: some View {
        if viewModel.eligibleHostCount > 0 {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Assign to", style: .overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                memberRail
            }
            .accessibilityIdentifier("scheduling.reschedule.reassign")
        }
    }

    private var memberRail: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                ForEach(viewModel.reassignCandidates) { candidate in
                    let isOn = viewModel.selectedReassignHostId == candidate.id
                    avatarChip(
                        initials: candidate.initials,
                        label: candidate.label,
                        isOn: isOn,
                        isKeep: false
                    ) { viewModel.selectReassignHost(candidate.id) }
                }
                // JSX trailing `+`/`All` avatar — keep the original host.
                avatarChip(
                    initials: "+",
                    label: viewModel.keepsHost ? "Keep" : "Anyone",
                    isOn: viewModel.selectedReassignHostId == nil,
                    isKeep: true
                ) { viewModel.selectReassignHost(nil) }
            }
            .padding(.vertical, Spacing.s1)
        }
    }

    private func avatarChip(
        initials: String,
        label: String,
        isOn: Bool,
        isKeep: Bool,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            VStack(spacing: Spacing.s1) {
                Text(initials)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(isKeep ? Theme.Color.appTextSecondary : Theme.Color.appTextInverse)
                    .frame(width: 46, height: 46)
                    .background {
                        // JSX AV.business is a purple gradient w/ white initials;
                        // a solid pillar accent is the token-only native form
                        // (Android accepts the same flat fill).
                        Circle().fill(isKeep ? Theme.Color.appSurfaceSunken : viewModel.accent)
                    }
                    .overlay {
                        Circle().strokeBorder(isOn ? viewModel.accent : .clear, lineWidth: 2.5)
                    }
                Text(label)
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(isOn ? viewModel.accent : Theme.Color.appTextSecondary)
            }
            .clickTakesAll()
            .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
    }

    /// JSX `Explainer` (reschedule-frames FrameMemberPicker): reassign times are
    /// each member's own availability.
    private var reassignExplainer: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.info, size: 12, color: Theme.Color.appTextSecondary)
            Text("Times come from each member's personal availability.")
                .font(.system(size: 10.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
            Spacer(minLength: Spacing.s0)
        }
    }

    private var footer: some View {
        VStack(spacing: Spacing.s2) {
            // By the button, so it shows wherever the times are scrolled to.
            if let error = viewModel.error { inlineError(error) }
            SheetCTAButton(
                title: viewModel.ctaTitle,
                icon: viewModel.ctaIcon,
                tone: .accent(viewModel.accent),
                isLoading: viewModel.submitting,
                isEnabled: viewModel.canSubmit
            ) {
                await close(viewModel.submit())
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
        .padding(.bottom, Spacing.s5)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }

    private func close(_ moved: Bool) async {
        if let said = viewModel.said { await onSaid(said) } else if moved { await onCompleted() }
    }

    private func inlineError(_ message: String) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(.alertCircle, size: 16, color: Theme.Color.error)
            Text(message)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(Theme.Color.error)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.errorBg)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.errorLight, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }
}

#if DEBUG
#Preview {
    Color.clear.sheet(isPresented: .constant(true)) {
        RescheduleReassignSheet(
            viewModel: RescheduleReassignViewModel(
                owner: .business(id: "b"),
                booking: .preview(status: "confirmed", ownerType: "business"),
                actions: BookingActions(owner: .business(id: "b")),
                tz: "America/Los_Angeles"
            ),
            onCompleted: {},
            onSaid: { _ in }
        )
    }
}
#endif
