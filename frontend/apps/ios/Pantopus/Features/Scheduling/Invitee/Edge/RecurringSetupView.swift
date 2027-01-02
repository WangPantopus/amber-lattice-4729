//
//  RecurringSetupView.swift
//  Pantopus
//
//  D12 Recurring / Multi-Session Setup (Stream I7). The owner lays out a weekly
//  series — weekday, time, and how many sessions — sees a live preview of the
//  occurrences, and books them in one go. A 409 surfaces the nearest open times
//  via the Foundation SlotTakenSheet. Loading / configuring / confirming / booked
//  / error states. Tokens only.
//

import SwiftUI

// swiftlint:disable file_length

// swiftlint:disable:next type_body_length
struct RecurringSetupView: View {
    @State private var viewModel: RecurringSetupViewModel
    @State private var choosingTime = false
    @State private var proposedTime = TimeOfDay(hour: 0, minute: 0)
    @Environment(\.dismiss) private var dismiss

    init(viewModel: RecurringSetupViewModel) {
        _viewModel = State(wrappedValue: viewModel)
    }

    private let weekdayLabels = ["S", "M", "T", "W", "T", "F", "S"]

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.Color.appBg)
            .navigationTitle("Set up your series")
            .navigationBarTitleDisplayMode(.inline)
            .task { await viewModel.load() }
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .slotTakenSheet(
                item: Binding(get: { viewModel.slotConflict }, set: { viewModel.slotConflict = $0 }),
                tz: viewModel.timeZone.identifier,
                onSelect: { _ in viewModel.dismissConflict() },
                onPickAnother: { viewModel.dismissConflict() }
            )
            .accessibilityIdentifier("scheduling.recurringSetup")
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            loading
        case .configuring:
            configuring
        case .reviewing, .confirming:
            recap
        case let .booked(count):
            booked(count: count)
        case let .error(message):
            EmptyState(
                icon: .arrowsRepeat,
                headline: "We couldn't set up your series",
                subcopy: message,
                cta: .init(title: "Try again") { await viewModel.refresh() }
            )
        }
    }

    private var loading: some View {
        WideColumns {
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .fill(Theme.Color.appSurfaceSunken)
                .frame(height: 180)
                .schedulingSection(.leading, order: 0, spacing: Spacing.s3)
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .fill(Theme.Color.appSurfaceSunken)
                .frame(height: 120)
                .schedulingSection(.trailing, order: 1, spacing: Spacing.s3)
        }
        .wideColumnsMargins()
        .padding(.vertical, Spacing.s4)
        .frame(maxHeight: .infinity, alignment: .top)
        .wideColumnsScreen()
        .accessibilityLabel("Loading")
    }

    // MARK: - Configuring

    private var configuring: some View {
        ScrollView {
            // Where the screen holds two phone-wide columns: the weekday, time and count on the left, the dates
            // they make on the right; elsewhere one column in this order.
            WideColumns {
                Text("\(viewModel.recapEventName) · \(viewModel.durationMin) min. Each visit is checked separately when you confirm.")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .schedulingSection(.leading, order: 0, spacing: Spacing.s3)

                if viewModel.conflictHint {
                    conflictBanner.schedulingSection(.leading, order: 1, spacing: Spacing.s3)
                }
                controlsCard.schedulingSection(.leading, order: 2, spacing: Spacing.s3)
                if let problem = viewModel.dateProblem {
                    Text(problem)
                        .font(.subheadline)
                        .foregroundStyle(Theme.Color.warning)
                        .schedulingSection(.trailing, order: 3, spacing: Spacing.s3)
                } else {
                    seriesStrip.schedulingSection(.leading, order: 3, spacing: Spacing.s3)
                    EdgeOverline(text: viewModel.occurrenceOverline).schedulingSection(.trailing, order: 4, spacing: Spacing.s3)
                    // Two across in a wide column, so a long series is in sight at once.
                    SchedulingCardGrid(spacing: Spacing.s3, minimum: 300) {
                        ForEach(viewModel.occurrences, id: \.index) { occurrence in
                            occurrenceRow(occurrence)
                        }
                    }
                    .schedulingSection(.trailing, order: 5, spacing: Spacing.s3)
                    summaryChip.schedulingSection(.trailing, order: 6, spacing: Spacing.s3)
                }
            }
            .wideColumnsMargins()
            .padding(.vertical, Spacing.s4)
        }
        .wideColumnsScreen()
        .safeAreaInset(edge: .bottom) {
            EdgeDock(underTrailingColumn: true) {
                PrimaryButton(title: viewModel.sessions.isEmpty ? "Review dates" : "Review \(viewModel.sessions.count) bookings") {
                    viewModel.review()
                }
                .disabled(viewModel.sessions.isEmpty)
            }
        }
    }

    // MARK: - Recap / summary (design Frame 4)

    private var recap: some View {
        ScrollView {
            // Where the screen holds two phone-wide columns: the series on the left, the totals on the right.
            WideColumns {
                recapHeader.schedulingSection(.leading, order: 0, spacing: Spacing.s3)
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Text("If a date is unavailable, the other visits can still be booked.")
                        .font(.subheadline)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    recapCard
                }
                .disabled(viewModel.state == .confirming)
                .schedulingSection(.leading, order: 1, spacing: Spacing.s3)
                recapTotalRow.schedulingSection(.trailing, order: 2, spacing: Spacing.s3)
            }
            .wideColumnsMargins()
            .padding(.vertical, Spacing.s4)
        }
        .wideColumnsScreen()
        .safeAreaInset(edge: .bottom) {
            EdgeDock(underTrailingColumn: true) {
                PrimaryButton(
                    title: "Confirm \(viewModel.bookableCount) bookings",
                    isLoading: viewModel.state == .confirming
                ) { await viewModel.confirm() }
                    .disabled(viewModel.bookableCount == 0 || viewModel.state == .confirming)
                GhostButton(title: viewModel.removedIndices.isEmpty ? "Adjust the series" : "Reset dates and adjust the series") {
                    viewModel.backToConfigure()
                }
                .disabled(viewModel.state == .confirming)
            }
        }
    }

    private var recapHeader: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.arrowsRepeat, size: 17, color: viewModel.accent)
                .frame(width: 34, height: 34)
                .background(viewModel.accentBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            VStack(alignment: .leading, spacing: 1) {
                Text("\(viewModel.bookableCount)-session series")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text("\(viewModel.recapEventName) · \(viewModel.durationMin) min")
                    .font(.subheadline)
                Text("\(viewModel.cadence.rawValue) · \(viewModel.timeZone.identifier)")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: 0)
        }
    }

    private var recapCard: some View {
        VStack(spacing: 0) {
            let rows = viewModel.bookableOccurrences
            ForEach(Array(rows.enumerated()), id: \.element.index) { offset, occurrence in
                recapRow(occurrence, isLast: offset == rows.count - 1)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
    }

    private func recapRow(_ occurrence: RecurringSetupViewModel.Occurrence, isLast: Bool) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: Spacing.s3) {
                Icon(.calendarCheck, size: 15, color: Theme.Color.success)
                VStack(alignment: .leading, spacing: 1) {
                    Text(weekdayDateLabel(occurrence.date))
                        .font(.system(size: 12.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(recapRowSubtitle)
                        .font(.system(size: 10.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .monospacedDigit()
                }
                Spacer(minLength: Spacing.s2)
                Button { viewModel.toggleRemoved(index: occurrence.index) } label: {
                    Icon(.x, size: 13, color: Theme.Color.appTextSecondary)
                        .frame(width: 26, height: 26)
                        .background(Theme.Color.appSurfaceSunken)
                        .clipShape(Circle())
                        .contentShape(Circle())
                        .pointerLift(cornerRadius: Radii.pill)
                        .hitAreaOnBigScreens(horizontal: 9, vertical: 9)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Remove \(weekdayDateLabel(occurrence.date))")
            }
            .padding(.vertical, Spacing.s2 + 1)
            if !isLast {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            }
        }
    }

    /// `2:00 – 2:30 PM · $40` — the recap row's time + per-session price line.
    private var recapRowSubtitle: String {
        if let each = viewModel.perSessionPriceLabel {
            return "\(viewModel.timeLabel) · \(each)"
        }
        return viewModel.timeLabel
    }

    private var recapTotalRow: some View {
        HStack {
            Text(recapTotalLeft)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Spacer()
            if let total = viewModel.totalPriceLabel {
                Text(total)
                    .font(.system(size: 18, weight: .heavy))
                    .monospacedDigit()
                    .foregroundStyle(viewModel.accent)
            }
        }
        .padding(.horizontal, Spacing.s1)
    }

    private var recapTotalLeft: String {
        let sessions = "\(viewModel.bookableCount) sessions"
        if let each = viewModel.perSessionEachLabel {
            return "\(sessions) · \(each)"
        }
        return sessions
    }

    private var conflictBanner: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.alertCircle, size: 16, strokeWidth: 2.2, color: Theme.Color.warning)
            Text("Some of those times are taken. Adjust the day, time, or count and try again.")
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(Theme.Color.warning)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private var controlsCard: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            field(label: "Repeats") {
                Menu {
                    ForEach(RecurringSetupViewModel.Cadence.allCases) { cadence in
                        Button(cadence.rawValue) { viewModel.setCadence(cadence) }
                    }
                } label: {
                    HStack(spacing: Spacing.s2) {
                        Icon(.arrowsRepeat, size: 15, color: viewModel.accent)
                        Text(viewModel.cadence.rawValue)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                        Spacer()
                        Icon(.chevronDown, size: 16, color: Theme.Color.appTextMuted)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .frame(height: 42)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                }
                .accessibilityLabel("Repeats")
                .accessibilityValue(viewModel.cadence.rawValue)
            }
            field(label: viewModel.cadence == .monthly ? "First visit" : "On") { weekdayChips }
            field(label: "Time · \(viewModel.timeZone.identifier)") { timeRow }
            field(label: "How many") { countStepper }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
    }

    private func field(label: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(label)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextStrong)
            content()
        }
    }

    private var weekdayChips: some View {
        HStack(spacing: Spacing.s1) {
            ForEach(0..<7, id: \.self) { index in
                let isSelected = viewModel.weekdayIndex == index
                Button { viewModel.setWeekday(index) } label: {
                    Text(weekdayLabels[index])
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(isSelected ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity)
                        .frame(height: 32)
                        .background(isSelected ? viewModel.accent : Theme.Color.appSurface)
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                                .stroke(isSelected ? Color.clear : Theme.Color.appBorder, lineWidth: 1)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .pointerCardHover(cornerRadius: Radii.md)
                        .hitAreaOnBigScreens(vertical: 6)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Calendar(identifier: .gregorian).weekdaySymbols[index])
                .accessibilityAddTraits(isSelected ? [.isSelected, .isButton] : .isButton)
            }
        }
    }

    private var timeRow: some View {
        HStack(spacing: 0) {
            Button {
                proposedTime = viewModel.visitTime
                choosingTime = true
            } label: {
                HStack(spacing: 7) {
                    Icon(.clock, size: 13, color: viewModel.accent)
                    Text(viewModel.timeLabel)
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Theme.Color.primary700)
                        .monospacedDigit()
                    Icon(.chevronDown, size: 13, color: viewModel.accent)
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s2)
                .background(viewModel.accentBg)
                .overlay(Capsule().stroke(Theme.Color.primary100, lineWidth: 1))
                .clipShape(Capsule())
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Visit time")
            .accessibilityValue("\(viewModel.timeLabel) · \(viewModel.timeZone.identifier)")
            .accessibilityIdentifier("scheduling.recurringSetup.time")
            .sheet(isPresented: $choosingTime) {
                SchedulingTimePickerSheet(title: "Visit time", time: $proposedTime) {
                    viewModel.visitTime = proposedTime
                    choosingTime = false
                }
            }
            Spacer()
        }
    }

    private var countStepper: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Button { viewModel.toggleCountPicker() } label: {
                    Text(viewModel.endCondition == .count ? "for \(viewModel.count) sessions" : "Until a date")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                        .hitAreaOnBigScreens(horizontal: Spacing.s2, vertical: 14)
                }
                .buttonStyle(.plain)
                Spacer()
                if viewModel.endCondition == .untilDate {
                    DatePicker(
                        "Last possible date",
                        selection: Binding(get: { viewModel.throughDate }, set: viewModel.setThroughDate),
                        in: Calendar.current.startOfDay(for: Date())...,
                        displayedComponents: .date
                    )
                    .environment(\.timeZone, viewModel.timeZone)
                    .labelsHidden()
                } else {
                    HStack(spacing: 0) {
                        stepperButton(icon: .minus, enabled: viewModel.count > viewModel.minCount, accented: false) {
                            viewModel.decrementCount()
                        }
                        Text("\(viewModel.count)")
                            .font(.system(size: 13, weight: .bold))
                            .monospacedDigit()
                            .frame(minWidth: 34, minHeight: 34)
                        stepperButton(icon: .plus, enabled: viewModel.count < viewModel.maxCount, accented: true) {
                            viewModel.incrementCount()
                        }
                    }
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1.5)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                }
            }
            if viewModel.countPickerExpanded {
                countPickerPanel
                    .padding(.top, Spacing.s3)
            }
        }
    }

    /// The expanded count picker (design Frame 5): an end-condition segmented
    /// toggle, a quick-pick grid, and a helper line.
    private var countPickerPanel: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: 3) {
                ForEach([RecurringSetupViewModel.EndCondition.count, .untilDate], id: \.self) { option in
                    let isActive = viewModel.endCondition == option
                    Button { viewModel.setEndCondition(option) } label: {
                        Text(option == .count ? "Number of sessions" : "Until a date")
                            .font(.system(size: 10.5, weight: .bold))
                            .foregroundStyle(isActive ? Theme.Color.primary700 : Theme.Color.appTextSecondary)
                            .frame(maxWidth: .infinity)
                            .frame(height: 30)
                            .background(isActive ? viewModel.accentBg : Color.clear)
                            .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                            .contentShape(Rectangle())
                            .pointerCardHover(cornerRadius: Radii.sm)
                            .hitAreaOnBigScreens(vertical: 7)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(3)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))

            if viewModel.endCondition == .count {
                HStack(spacing: Spacing.s2) {
                    ForEach(viewModel.quickPickCounts, id: \.self) { value in
                        let isActive = viewModel.count == value
                        Button { viewModel.setCount(value) } label: {
                            Text("\(value)")
                                .font(.system(size: 13, weight: .bold))
                                .monospacedDigit()
                                .foregroundStyle(isActive ? Theme.Color.appTextInverse : Theme.Color.appTextStrong)
                                .frame(maxWidth: .infinity)
                                .frame(height: 34)
                                .background(isActive ? viewModel.accent : Theme.Color.appSurface)
                                .overlay(
                                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                                        .stroke(isActive ? Color.clear : Theme.Color.appBorder, lineWidth: 1)
                                )
                                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                                .contentShape(Rectangle())
                                .pointerCardHover(cornerRadius: Radii.md)
                                .hitAreaOnBigScreens(vertical: 5)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            Text("Availability at \(viewModel.timeLabel) is checked when you confirm.")
                .font(.system(size: 10.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }

    private func stepperButton(icon: PantopusIcon, enabled: Bool, accented: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: 14, color: enabled ? (accented ? viewModel.accent : Theme.Color.appTextStrong) : Theme.Color.appTextMuted)
                .frame(width: 34, height: 34)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.md)
                .hitAreaOnBigScreens(horizontal: 5, vertical: 5)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
    }

    // MARK: - Series strip

    private var seriesStrip: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s1) {
                Icon(.calendarRange, size: 13, color: Theme.Color.appTextSecondary)
                Text("\(viewModel.sessions.count) visits · \(viewModel.patternLabel)")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) {
                    ForEach(viewModel.occurrences, id: \.index) { occurrence in
                        seriesPill(occurrence)
                    }
                }
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private func seriesPill(_ occurrence: RecurringSetupViewModel.Occurrence) -> some View {
        let conflict = occurrence.status == .conflict
        return VStack(spacing: Spacing.s1) {
            Text(monthLabel(occurrence.date))
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(Theme.Color.appTextMuted)
            Text(dayLabel(occurrence.date))
                .font(.system(size: 12.5, weight: .bold))
                .monospacedDigit()
                .foregroundStyle(conflict ? Theme.Color.warning : Theme.Color.appTextInverse)
                .frame(width: 34, height: 34)
                .background(conflict ? Theme.Color.warningBg : viewModel.accent)
                .overlay(
                    Circle().stroke(conflict ? Theme.Color.warningLight : Color.clear, lineWidth: 1.5)
                )
                .clipShape(Circle())
            if conflict {
                Icon(.alertCircle, size: 11, color: Theme.Color.warning)
            } else {
                Circle().fill(viewModel.accent).frame(width: 5, height: 5)
            }
        }
        .frame(width: 42)
    }

    // MARK: - Occurrence row

    private func occurrenceRow(_ occurrence: RecurringSetupViewModel.Occurrence) -> some View {
        let status = occurrence.status
        let conflict = status == .conflict
        let unavail = status == .unavailable
        return HStack(spacing: Spacing.s3) {
            Icon(occurrenceTileIcon(status), size: 16, strokeWidth: 2, color: occurrenceTileFg(status))
                .frame(width: 30, height: 30)
                .background(occurrenceTileBg(status))
                .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
            VStack(alignment: .leading, spacing: 1) {
                Text(weekdayDateLabel(occurrence.date))
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(unavail ? Theme.Color.appTextMuted : Theme.Color.appText)
                    .strikethrough(unavail)
                Text(occurrenceSubtitle(status))
                    .font(.system(size: 10.5))
                    .foregroundStyle(conflict ? Theme.Color.warning : Theme.Color.appTextSecondary)
                    .monospacedDigit()
            }
            Spacer(minLength: Spacing.s2)
            occurrenceTrailing(status)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(conflict ? Theme.Color.warningLight : Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .opacity(unavail ? 0.6 : 1)
    }

    private func occurrenceTileIcon(_ status: RecurringSetupViewModel.OccurrenceStatus) -> PantopusIcon {
        switch status {
        case .open: .clock
        case .conflict: .alertCircle
        case .unavailable: .calendarX
        }
    }

    private func occurrenceTileFg(_ status: RecurringSetupViewModel.OccurrenceStatus) -> Color {
        switch status {
        case .open: Theme.Color.appTextSecondary
        case .conflict: Theme.Color.warning
        case .unavailable: Theme.Color.appTextMuted
        }
    }

    private func occurrenceTileBg(_ status: RecurringSetupViewModel.OccurrenceStatus) -> Color {
        switch status {
        case .open: Theme.Color.appSurfaceSunken
        case .conflict: Theme.Color.warningBg
        case .unavailable: Theme.Color.appSurfaceSunken
        }
    }

    private func occurrenceSubtitle(_ status: RecurringSetupViewModel.OccurrenceStatus) -> String {
        switch status {
        case .open: viewModel.timeLabel
        case .conflict: "\(viewModel.timeLabel) is taken that week"
        case .unavailable: "Fully booked"
        }
    }

    @ViewBuilder
    private func occurrenceTrailing(_ status: RecurringSetupViewModel.OccurrenceStatus) -> some View {
        switch status {
        case .open:
            HStack(spacing: Spacing.s1) {
                Icon(.clock, size: 10, strokeWidth: 3, color: Theme.Color.appTextSecondary)
                Text("Planned")
                    .font(.system(size: 10, weight: .bold))
                    .textCase(.uppercase)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 2)
            .background(Theme.Color.appSurfaceSunken)
            .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
            .clipShape(Capsule())
        case .conflict:
            HStack(spacing: Spacing.s1) {
                Text("Pick another")
                    .font(.system(size: 10.5, weight: .bold))
                    .foregroundStyle(viewModel.accent)
                Icon(.chevronRight, size: 13, color: viewModel.accent)
            }
        case .unavailable:
            Text("Full")
                .font(.system(size: 9.5, weight: .bold))
                .textCase(.uppercase)
                .tracking(0.3)
                .foregroundStyle(Theme.Color.appTextMuted)
                .padding(.horizontal, Spacing.s2)
                .padding(.vertical, 2)
                .background(Theme.Color.appSurfaceSunken)
                .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
                .clipShape(Capsule())
        }
    }

    // MARK: - Summary

    private var summaryChip: some View {
        HStack(spacing: Spacing.s3) {
            Icon(.arrowsRepeat, size: 15, color: viewModel.accent)
            VStack(alignment: .leading, spacing: 1) {
                Text("\(viewModel.bookableCount) sessions · \(viewModel.patternLabel) \(viewModel.timeLabel)")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Theme.Color.primary700)
                Text(summarySubtitle)
                    .font(.system(size: 10.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .monospacedDigit()
            }
            Spacer(minLength: 0)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(viewModel.accentBg)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.primary100, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private var summarySubtitle: String {
        var parts: [String] = []
        if let range = viewModel.rangeLabel { parts.append(range) }
        if let total = viewModel.totalPriceLabel { parts.append("\(total) total") }
        return parts.joined(separator: " · ")
    }

    // MARK: - Booked

    private func booked(count: Int) -> some View {
        let complete = count == viewModel.receipt.count
        let uncertain = viewModel.receipt.contains { $0.outcome == .uncertain }
        return ScrollView {
            WideColumns {
                VStack(spacing: Spacing.s3) {
                    EdgeIconHalo(icon: complete ? .checkCircle : .clock, tone: complete ? .success : .warning, size: 84)
                    Text(uncertain ? "Check your calendar" : "\(count) of \(viewModel.receipt.count) booked")
                        .font(.headline)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    Text(uncertain ? "We couldn’t verify every date. Check your bookings before trying again."
                        : "Only visits marked Booked are confirmed.")
                        .font(.subheadline)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .schedulingSection(.leading, order: 0, spacing: Spacing.s3)

                VStack(alignment: .leading, spacing: Spacing.s3) {
                    ForEach(viewModel.receipt) { visit in
                        VStack(alignment: .leading, spacing: Spacing.s1) {
                            Text(EdgeFormat.dayTime(visit.id, tz: viewModel.timeZone.identifier) ?? visit.id)
                                .font(.body)
                                .foregroundStyle(Theme.Color.appText)
                            Text(visit.outcome.rawValue)
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(visit.outcome == .confirmed ? Theme.Color.success : Theme.Color.appTextSecondary)
                        }
                        .accessibilityElement(children: .combine)
                        Divider()
                    }
                }
                .schedulingSection(.trailing, order: 1, spacing: Spacing.s3)
            }
            .wideColumnsMargins()
            .padding(.vertical, Spacing.s4)
        }
        .wideColumnsScreen()
        .safeAreaInset(edge: .bottom) {
            EdgeDock(underTrailingColumn: true) { PrimaryButton(title: "Done") { dismiss() } }
        }
    }

    // MARK: - Date labels

    private func monthLabel(_ date: Date) -> String {
        formatted(date, template: "MMM").uppercased()
    }

    private func dayLabel(_ date: Date) -> String {
        formatted(date, template: "d")
    }

    private func weekdayDateLabel(_ date: Date) -> String {
        formatted(date, template: "EEEyMMMd")
    }

    private func formatted(_ date: Date, template: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.timeZone = viewModel.timeZone
        formatter.setLocalizedDateFormatFromTemplate(template)
        return formatter.string(from: date)
    }
}

#if DEBUG
#Preview("Configuring") {
    NavigationStack { RecurringSetupView(viewModel: .previewConfiguring()) }
}

#Preview("Recap") {
    NavigationStack { RecurringSetupView(viewModel: .previewReviewing()) }
}
#endif
