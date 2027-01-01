//
//  WeeklyHoursEditorView.swift
//  Pantopus
//
//  Stream I3 — B5 Weekly Hours Editor (full screen). The source-of-truth
//  editor for personal availability. Uses FormShell with a sticky save bar,
//  the per-weekday on/off + time-range grid, a timezone control, and link-out
//  rows to date overrides (local sheet), booking limits (services), and
//  block-off time (local sheet).
//

import SwiftUI

struct WeeklyHoursEditorView: View {
    @State private var viewModel: WeeklyHoursEditorViewModel
    /// The range whose picker is open (a popover on its button on iPad, a sheet on phones).
    @State private var editingRangeID: UUID?
    @Environment(\.dismiss) private var dismiss

    init(viewModel: WeeklyHoursEditorViewModel) {
        _viewModel = State(wrappedValue: viewModel)
    }

    private var isReady: Bool {
        if case .ready = viewModel.phase { return true }
        return false
    }

    /// "Set hours" on the unset hero frame, "Edit schedule" everywhere else.
    private var formTitle: String {
        isReady && viewModel.isUnset ? "Set hours" : "Edit schedule"
    }

    var body: some View {
        content
            .wideColumnsScreen()
            .background(Theme.Color.appBg)
            .navigationTitle(formTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar(isReady ? .hidden : .visible, for: .navigationBar)
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .task { await viewModel.load() }
            .accessibilityIdentifier("scheduling.weeklyHours")
            .sheet(isPresented: $viewModel.showTimezoneSheet) {
                TimezoneSelectorSheet(
                    selectedIdentifier: viewModel.timezoneId,
                    accent: Theme.Color.primary600,
                    onSelect: { viewModel.changeTimezone($0) },
                    onDone: { viewModel.showTimezoneSheet = false }
                )
                // A steady card on iPad: the search's results would otherwise grow and shrink it.
                .frame(idealHeight: 560)
                .presentationDetentsFittingContentOnIPad([.large])
            }
            .sheet(item: $viewModel.activeSheet) { sheet in
                sheetContent(sheet)
            }
            .alert("Couldn't save", isPresented: saveErrorPresented) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(viewModel.saveError ?? "")
            }
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.phase {
        case .loading:
            loadingSkeleton
        case let .error(message):
            ErrorState(headline: "Couldn't load this schedule", message: message) {
                await viewModel.reload()
            }
        case .ready:
            editor
        }
    }

    private var editor: some View {
        FormShell(
            title: formTitle,
            leading: .back,
            // Design `TopBar` carries a trailing Save / Saving text action on
            // every editor frame, above the full-width save bar — the label
            // greys to fg4 while the commit is in flight.
            rightActionLabel: viewModel.isSaving ? "Saving…" : "Save",
            // On a big screen the one Save is the bar's, and the week has the room of the other.
            bottomActionLabel: WideLayout.isBigScreen ? nil : "Save schedule",
            showsTopActionWithBottom: true,
            isValid: viewModel.formValid && viewModel.isDirty,
            isDirty: viewModel.isDirty,
            isSaving: viewModel.isSaving,
            onClose: { dismiss() },
            onCommit: { Task { await viewModel.save() } },
            content: {
                // Design `Body` stacks its cards 12px apart — the shared shell's
                // default 20pt rhythm is looser than the availability frames.
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    AvailabilityHeaderPill()
                    if viewModel.zoneMoved {
                        ZoneMovedCard(city: viewModel.timezoneCityDisplay) { Task { await viewModel.acknowledgeZoneMoved() } }
                    }
                    // Where the form holds two phone-wide columns, the week's hours (or the start of them) sit beside
                    // a picture of the week they make, the name, timezone and links; elsewhere one column in this order.
                    WideColumns {
                        if viewModel.isUnset {
                            CompositionGapCard().schedulingSection(.trailing, order: 0, spacing: Spacing.s3)
                            WeeklyHoursEmptyHero { viewModel.applyNineToFiveDefault() }
                                .schedulingSection(.leading, order: 1, spacing: Spacing.s3)
                            linkGroup.schedulingSection(.trailing, order: 2, spacing: Spacing.s3)
                        } else {
                            if viewModel.allOff {
                                NoHoursWarningCard { viewModel.applyNineToFiveDefault() }
                                    .schedulingSection(.leading, order: 0, spacing: Spacing.s3)
                            }
                            weekPicture
                            nameGroup.schedulingSection(.trailing, order: 1, spacing: Spacing.s3, isFirst: !viewModel.allOff)
                            timezoneGroup.schedulingSection(.trailing, order: 2, spacing: Spacing.s3)
                            weeklyHoursGroup.schedulingSection(.leading, order: 3, spacing: Spacing.s3)
                            linkGroup.schedulingSection(.trailing, order: 4, spacing: Spacing.s3)
                        }
                    }
                }
                .wideColumnsMargins(Spacing.s3)
            }
        )
    }

    // MARK: Groups

    /// The week the hours make, at the top of the right-hand column; nothing in one column, or while no day is open.
    private var weekPicture: some View {
        SchedulingSplitOnly {
            let open = viewModel.days.map { (weekday: $0.weekday, ranges: $0.isEnabled ? $0.ranges : []) }
            if let week = SchedulingWeek(open) {
                AvailabilityCard(overline: "Your week") {
                    SchedulingWeekPicture(week: week, accent: Theme.Color.primary600)
                }
                .padding(.bottom, Spacing.s3)
            }
        }
        .schedulingSection(.trailing, order: 5, spacing: Spacing.s0)
    }

    private var nameGroup: some View {
        AvailabilityCard(overline: "Schedule") {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                AvailabilityFieldLabel(text: "Name")
                TextField("Working hours", text: $viewModel.scheduleName)
                    .font(Theme.Font.body)
                    .foregroundStyle(Theme.Color.appText)
                    .textInputAutocapitalization(.words)
                    .disabled(viewModel.isSaving)
                    .accessibilityIdentifier("scheduling.weeklyHours.nameField")
                    .typesInFieldOnTap(reach: Spacing.s2)
            }
        }
    }

    private var timezoneGroup: some View {
        AvailabilityCard(overline: "Timezone") {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                AvailabilityFieldLabel(text: "Time zone")
                timezoneFieldButton
            }
            Divider().background(Theme.Color.appBorderSubtle)
            // Design `TimezoneCard` closes on a `ToggleRow icon="lock"` — a
            // 30pt leading tile, not a bare labelled switch.
            IconToggleRow(
                icon: .lock,
                title: "Lock to my timezone",
                subtitle: "Keep these hours even when you travel",
                isOn: Binding(get: { viewModel.lockTimezone }, set: viewModel.setLockTimezone)
            )
            .disabled(viewModel.isSaving)
        }
    }

    /// Bordered field button (1.5px border, globe + value + chevron-down) with a
    /// muted "· auto" suffix when the timezone is auto-detected.
    private var timezoneFieldButton: some View {
        Button { viewModel.showTimezoneSheet = true } label: {
            HStack(spacing: Spacing.s2) {
                Icon(.globe, size: 15, color: Theme.Color.appTextSecondary)
                timezoneLabel
                    .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronDown, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 10)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1.5)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.md)
            .hitAreaOnBigScreens(vertical: Spacing.s1)
        }
        .buttonStyle(.plain)
        .disabled(viewModel.isSaving)
        .accessibilityIdentifier("scheduling.weeklyHours.timezoneRow")
    }

    private var timezoneLabel: some View {
        // Bold the city; render the " · auto" suffix in muted fg4.

        Text(viewModel.timezoneCityDisplay)
            .font(.system(size: 13, weight: .medium))
            .foregroundColor(Theme.Color.appText)
            + Text(viewModel.lockTimezone ? " · auto" : "")
            .font(.system(size: 13))
            .foregroundColor(Theme.Color.appTextMuted)
    }

    private var weeklyHoursGroup: some View {
        AvailabilityCard(overline: "Weekly hours") {
            ForEach(Array(viewModel.days.enumerated()), id: \.element.id) { index, day in
                WeekdayHoursRow(
                    day: day,
                    disabled: viewModel.isSaving,
                    rangePicker: WeekdayRangePicker(openRange: $editingRangeID) { range, start, end in
                        viewModel.updateStart(day.weekday, range.id, start)
                        viewModel.updateEnd(day.weekday, range.id, end)
                    },
                    onToggle: { viewModel.setEnabled(day.weekday, $0) },
                    onAddRange: { viewModel.addRange(day.weekday) },
                    onCopy: { viewModel.copyHours(from: day.weekday, to: $0) },
                    onEditRange: { _ in },
                    onRemoveRange: { viewModel.removeRange(day.weekday, $0) }
                )
                if index < viewModel.days.count - 1 {
                    Divider().background(Theme.Color.appBorderSubtle)
                }
            }
        }
    }

    /// No overline in the design's links card (`<Card pillar="personal">` only). On a big screen the rows say what is
    /// so, in the website's words; a phone keeps the design's.
    private var linkGroup: some View {
        AvailabilityCard {
            SchedulingLinkRow(
                icon: .calendarX,
                title: "Date overrides & holidays",
                subtitle: viewModel.overrideCount > 0 ? "\(viewModel.overrideCount) set" : "None set"
            ) { viewModel.activeSheet = .dateOverrides }
            Divider().background(Theme.Color.appBorderSubtle)
            SchedulingLinkRow(
                icon: .slidersHorizontal,
                title: "Booking limits & notice rules",
                subtitle: WideLayout.isBigScreen ? "Per event type" : "Defaults"
            ) { Task { await viewModel.openBookingLimits() } }
        }
    }

    // MARK: Sheets

    @ViewBuilder
    private func sheetContent(_ sheet: WeeklyHoursSheet) -> some View {
        switch sheet {
        case .dateOverrides:
            DateOverridesView(viewModel: viewModel.makeDateOverridesViewModel())
                // Page-sized on an iPad, so the month sits beside the overrides and holidays.
                .presentationSizingPageOnIPad()
                .presentationDragIndicator(.visible)
        case .blockOff:
            BlockOffTimeView(viewModel: viewModel.makeBlockOffViewModel())
                // A card sized to the short form on iPad (no handle there); the phone keeps its sheet and handle.
                .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
        }
    }

    // MARK: Loading

    /// In the editor's columns: the week on the left, its picture, the name and the timezone on the right.
    private var loadingSkeleton: some View {
        ScrollView {
            WideColumns {
                SchedulingSplitOnly {
                    Shimmer(height: 330, cornerRadius: Radii.xl).padding(.bottom, Spacing.s5)
                }
                .schedulingSection(.trailing, order: 3, spacing: Spacing.s0)
                ForEach(0..<3, id: \.self) { index in
                    WeeklyHoursLoadingGroup(isWeek: index == 2)
                        .schedulingSection(index == 2 ? .leading : .trailing, order: index, spacing: Spacing.s5)
                }
            }
            .wideColumnsMargins(Spacing.s3)
            .padding(.vertical, Spacing.s4)
        }
    }

    private var saveErrorPresented: Binding<Bool> {
        Binding(get: { viewModel.saveError != nil }, set: { if !$0 { viewModel.saveError = nil } })
    }
}

/// One card of the loading editor, under its overline. Where the editor is in two columns, the week's has a line for
/// each day.
private struct WeeklyHoursLoadingGroup: View {
    let isWeek: Bool
    @Environment(\.wideColumnsSplit) private var split

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Shimmer(width: 120, height: 12, cornerRadius: Radii.xs)
            VStack(spacing: Spacing.s3) {
                ForEach(0..<(split && isWeek ? 7 : 3), id: \.self) { _ in
                    Shimmer(height: 20, cornerRadius: Radii.sm)
                }
            }
            .padding(Spacing.s4)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
    }
}

// MARK: - Range pickers on their buttons

/// A day row's range picker opened from the range's own button: which range is open, and what Done does.
struct WeekdayRangePicker {
    let openRange: Binding<UUID?>
    let onCommit: (TimeRange, TimeOfDay, TimeOfDay) -> Void
}

/// The range's picker as a popover on its button on iPad, a sheet on phones; nothing when the row opens pickers
/// through `onEditRange`.
struct WeekdayRangePickerPopover: ViewModifier {
    let range: TimeRange
    let picker: WeekdayRangePicker?

    func body(content: Content) -> some View {
        if let picker {
            content.pickerPopover(
                isPresented: Binding(
                    get: { picker.openRange.wrappedValue == range.id },
                    set: { if !$0, picker.openRange.wrappedValue == range.id { picker.openRange.wrappedValue = nil } }
                ),
                idealWidth: TimeRangePickerSheet.cardWidth
            ) {
                TimeRangePickerSheet(range: range) { start, end in picker.onCommit(range, start, end) }
            }
        } else {
            content
        }
    }
}
