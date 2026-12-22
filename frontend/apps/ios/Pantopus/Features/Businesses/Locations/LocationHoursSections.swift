//
//  LocationHoursSections.swift
//  Pantopus
//
//  A location's weekly hours and its holidays, under its address in the editor. The week is saved with its own button;
//  a holiday as soon as its sheet says Save.
//

import SwiftUI

// MARK: - Weekly hours

@MainActor
struct LocationHoursSection: View {
    @Bindable var viewModel: BusinessLocationEditorViewModel
    @State private var editing: EditingRange?

    private struct EditingRange: Identifiable {
        let weekday: Int
        let range: TimeRange

        var id: UUID {
            range.id
        }
    }

    var body: some View {
        FormFieldGroup("Weekly hours") {
            if viewModel.hoursUnread {
                Text("Couldn't load the hours.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                GhostButton(title: "Try again") { await viewModel.retryHours() }
            } else {
                if viewModel.week.isUnset, !viewModel.week.isDirty, viewModel.canEditHours {
                    QuickDefaultButton { viewModel.week.useNineToFive() }
                }
                ForEach(viewModel.week.days) { day in
                    row(day)
                }
                if let words = viewModel.hoursError ?? viewModel.week.problem {
                    Text(words)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("locationEditor.hoursError")
                }
                if viewModel.canEditHours {
                    PrimaryButton(title: "Save hours", isLoading: viewModel.isSavingHours, isEnabled: viewModel.canSaveHours) {
                        await viewModel.saveHours()
                    }
                    .accessibilityIdentifier("locationEditor.saveHours")
                }
            }
        }
        .accessibilityIdentifier("locationEditor.hours")
        .sheet(item: $editing) { editing in
            TimeRangePickerSheet(
                range: editing.range,
                validationMessage: { $0 == $1 ? "Opening and closing times must be different." : nil },
                onCommit: { viewModel.week.setRange(editing.id, start: $0, end: $1, weekday: editing.weekday) }
            )
        }
    }

    private func row(_ day: DayHours) -> some View {
        WeekdayHoursRow(
            day: day,
            disabled: !viewModel.canEditHours,
            offLabel: "Closed",
            allowsPastMidnight: true,
            maxRanges: BusinessHoursWeek.maxRanges,
            onToggle: { viewModel.week.setOpen($0, weekday: day.weekday) },
            onAddRange: { viewModel.week.addRange(weekday: day.weekday) },
            onCopy: { viewModel.week.copy(from: day.weekday, to: $0) },
            onEditRange: { editing = EditingRange(weekday: day.weekday, range: $0) },
            onRemoveRange: { viewModel.week.removeRange($0, weekday: day.weekday) }
        )
        // A read-only row is shorter: while the week is saved, the rows keep their shape so the page stays put.
        .disabled(viewModel.isSavingHours)
    }
}

// MARK: - Holidays

/// A holiday being added (`id` nil) or changed.
struct HolidayDraft: Identifiable {
    let id = UUID()
    let savedId: String?
    let first: Date
    let label: String
    let range: TimeRange?
    /// The saved day only has a name: the weekly hours stand.
    let keepsUsualHours: Bool

    static func new() -> HolidayDraft {
        HolidayDraft(savedId: nil, first: Date(), label: "", range: nil, keepsUsualHours: false)
    }

    init(savedId: String?, first: Date, label: String, range: TimeRange?, keepsUsualHours: Bool) {
        self.savedId = savedId
        self.first = first
        self.label = label
        self.range = range
        self.keepsUsualHours = keepsUsualHours
    }

    init?(_ day: BusinessSpecialHourDTO) {
        guard let date = BusinessHolidayRow.date(day.date, calendar: .current) else { return nil }
        let open = day.openTime.flatMap(TimeOfDay.init)
        let close = day.closeTime.flatMap(TimeOfDay.init)
        var range: TimeRange?
        if !day.isClosed, let open, let close { range = TimeRange(start: open, end: close) }
        self.init(
            savedId: day.id,
            first: date,
            label: day.label ?? "",
            range: range,
            keepsUsualHours: !day.isClosed && range == nil
        )
    }
}

@MainActor
struct LocationHolidaySection: View {
    let viewModel: BusinessLocationEditorViewModel
    let onEdit: @MainActor (HolidayDraft) -> Void

    var body: some View {
        FormFieldGroup("Holiday hours") {
            if viewModel.holidays.isEmpty {
                Text("Closed for a holiday, or open other hours? Add the day and your page says so from 30 days ahead.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            ForEach(viewModel.holidays) { day in
                Button { if let draft = HolidayDraft(day) { onEdit(draft) } } label: { row(day).pointerRowHover(outset: Spacing.s2) }
                    .buttonStyle(.plain)
                    .disabled(!viewModel.canEditHours)
                    .accessibilityIdentifier("locationEditor.holiday.\(day.date)")
            }
            if viewModel.canEditHours, !viewModel.hoursUnread {
                Button { onEdit(.new()) } label: {
                    HStack(spacing: Spacing.s1) {
                        Icon(.plus, size: 14, strokeWidth: 2.4, color: Theme.Color.business)
                        Text("Add a day")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.Color.business)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("locationEditor.addHoliday")
            }
        }
        .accessibilityIdentifier("locationEditor.holidays")
    }

    private func row(_ day: BusinessSpecialHourDTO) -> some View {
        let words = BusinessHolidayRow.rows([day], calendar: .current).first
        return HStack(spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: 1) {
                Text(words?.dayLabel ?? day.date)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                if let name = words?.name {
                    Text(name)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            Spacer(minLength: Spacing.s2)
            Text(words?.timeLabel ?? "")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextStrong)
            if viewModel.canEditHours {
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

@MainActor
struct HolidayHoursSheet: View {
    private enum Kind: String, CaseIterable {
        case closed = "Closed"
        case otherHours = "Other hours"
        /// The day only has a name: the weekly hours stand.
        case usualHours = "Usual hours"
    }

    let draft: HolidayDraft
    let viewModel: BusinessLocationEditorViewModel
    @State private var first: Date
    @State private var last: Date
    @State private var label: String
    @State private var kind: Kind
    @State private var opens: Date
    @State private var closes: Date
    @State private var isSaving = false
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss
    /// The iPad card's height for this form at the default text size, with a day's other hours open.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 500

    init(draft: HolidayDraft, viewModel: BusinessLocationEditorViewModel) {
        self.draft = draft
        self.viewModel = viewModel
        let range = Self.range(of: draft)
        _first = State(initialValue: draft.first)
        _last = State(initialValue: draft.first)
        _label = State(initialValue: draft.label)
        _kind = State(initialValue: Self.kind(of: draft))
        _opens = State(initialValue: range.start.referenceDate())
        _closes = State(initialValue: range.end.referenceDate())
    }

    private static func range(of draft: HolidayDraft) -> TimeRange {
        draft.range ?? TimeRange(start: TimeOfDay(hour: 10, minute: 0), end: TimeOfDay(hour: 14, minute: 0))
    }

    private static func kind(of draft: HolidayDraft) -> Kind {
        draft.keepsUsualHours ? .usualHours : draft.range == nil ? .closed : .otherHours
    }

    /// Everything stands as the sheet opened. Cancel drops a change without asking, so Esc is Cancel only then.
    private var isUntouched: Bool {
        let range = Self.range(of: draft)
        return first == draft.first && last == draft.first && label == draft.label && kind == Self.kind(of: draft)
            && TimeOfDay(from: opens) == range.start && TimeOfDay(from: closes) == range.end
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    days
                    PantopusTextField("What it's for", text: $label, placeholder: "Christmas Day", identifier: "holidaySheet.label")
                    hours
                    if let error {
                        Text(error)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.Color.error)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("holidaySheet.error")
                    }
                    PrimaryButton(title: "Save", isLoading: isSaving) { await save() }
                        .accessibilityIdentifier("holidaySheet.save")
                    if let id = draft.savedId {
                        Button { Task { await remove(id) } } label: {
                            Text("Remove this day")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(Theme.Color.error)
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .contentShape(Rectangle())
                                .pointerRowHover(cornerRadius: Radii.md)
                        }
                        .buttonStyle(.plain)
                        .disabled(isSaving)
                        .accessibilityIdentifier("holidaySheet.remove")
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle(draft.savedId == nil ? "Holiday hours" : "Change holiday hours")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(isSaving) }
            }
        }
        .keepsTypedWords(!isUntouched, isBusy: isSaving)
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.medium, .large])
        .accessibilityIdentifier("holidaySheet")
        .closesOnEscape("Cancel", enabled: !isSaving && isUntouched) { dismiss() }
        .sendsOnCommandReturn("Save", isSending: isSaving) { Task { await save() } }
    }

    private var days: some View {
        VStack(spacing: Spacing.s2) {
            DatePicker("Day", selection: $first, in: earliest..., displayedComponents: .date)
                .accessibilityIdentifier("holidaySheet.from")
            // A saved day is one row of its own; only a new one can run over several.
            if draft.savedId == nil {
                DatePicker("Last day", selection: $last, in: first..., displayedComponents: .date)
                    .accessibilityIdentifier("holidaySheet.to")
            }
        }
        .font(.system(size: 15))
        .onChange(of: first) { _, day in if last < day { last = day } }
    }

    private var hours: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Picker("Hours", selection: $kind) {
                ForEach(Kind.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("holidaySheet.kind")
            if kind == .usualHours {
                Text("Your usual hours stand that day. Your page shows its name.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if kind == .otherHours {
                DatePicker("Opens", selection: $opens, displayedComponents: .hourAndMinute)
                    .accessibilityIdentifier("holidaySheet.opens")
                DatePicker("Closes", selection: $closes, displayedComponents: .hourAndMinute)
                    .accessibilityIdentifier("holidaySheet.closes")
            }
        }
        .font(.system(size: 15))
    }

    /// A saved day that has come keeps its own date; a new one starts today.
    private var earliest: Date {
        min(draft.first, Calendar.current.startOfDay(for: Date()))
    }

    private func save() async {
        let start = TimeOfDay(from: opens)
        let end = TimeOfDay(from: closes)
        let opensThatDay = kind == .otherHours
        guard !opensThatDay || start != end else {
            error = "Opening and closing times must be different."
            return
        }
        let name = label.trimmingCharacters(in: .whitespacesAndNewlines)
        guard kind != .usualHours || !name.isEmpty else {
            error = "Give the day a name, or pick Closed or Other hours."
            return
        }
        isSaving = true
        defer { isSaving = false }
        let from = BusinessHolidayRow.key(first, calendar: .current)
        let to = BusinessHolidayRow.key(last, calendar: .current)
        error = await viewModel.saveHoliday(
            SaveSpecialHoursRequest(
                date: from,
                endDate: draft.savedId == nil && to > from ? to : nil,
                label: name,
                openTime: opensThatDay ? start.hhmm : nil,
                closeTime: opensThatDay ? end.hhmm : nil,
                isClosed: kind == .closed
            ),
            id: draft.savedId
        )
        if error == nil { dismiss() }
    }

    private func remove(_ id: String) async {
        isSaving = true
        defer { isSaving = false }
        error = await viewModel.removeHoliday(id)
        if error == nil { dismiss() }
    }
}
