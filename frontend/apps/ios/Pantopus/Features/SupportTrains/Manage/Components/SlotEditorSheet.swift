//
//  SlotEditorSheet.swift
//  Pantopus
//
//  S1 — organizer add / edit for one Support Train date. Mirrors RN's
//  `components/support-trains/SupportTrainSlotEditorSheet.tsx`: date,
//  slot label, support mode and the drop-off window. Posts through
//  `POST /:id/slots` (add) or `PATCH /:id/slots/:slotId` (edit); both
//  Joi schemas cap the label / mode to the enums surfaced here.
//

import SwiftUI

@MainActor
public struct SlotEditorSheet: View {
    @State private var editor: ManageSlotEditorState
    /// The date as it was first opened, so Esc closes only while nothing is changed: a save that failed hands the sheet
    /// the changed one.
    @State private var opened: ManageSlotEditorState
    /// The dates the train has, for the calendar.
    private let dates: [ManageSlotRow]
    /// Today where the train is: a date that is over can't be added.
    private let today: Date?
    private let allowGroceries: Bool
    private let isSubmitting: Bool
    private let onSave: @MainActor (ManageSlotEditorState) -> Void
    private let onCancel: @MainActor () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The top bar's, the fields' and the button's own heights: together the sheet's on the open Duo.
    @State private var headerHeight: CGFloat = 0
    @State private var fieldsHeight: CGFloat = 0
    @State private var footerHeight: CGFloat = 0

    public init(
        editor: ManageSlotEditorState,
        dates: [ManageSlotRow] = [],
        today: Date? = nil,
        allowGroceries: Bool = true,
        isSubmitting: Bool = false,
        onSave: @escaping @MainActor (ManageSlotEditorState) -> Void,
        onCancel: @escaping @MainActor () -> Void
    ) {
        _editor = State(initialValue: editor)
        _opened = State(initialValue: editor)
        self.dates = dates
        self.today = today
        self.allowGroceries = allowGroceries
        self.isSubmitting = isSubmitting
        self.onSave = onSave
        self.onCancel = onCancel
    }

    private var modes: [String] {
        allowGroceries
            ? ManageSlotEditorState.modes
            : ManageSlotEditorState.modes.filter { $0 != "groceries" }
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            header
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { headerHeight = $0 }
            ScrollView {
                Group {
                    if WideLayout.mayBeBigScreen, !dynamicTypeSize.isAccessibilitySize {
                        // The train's calendar beside the rest where the sheet holds both.
                        ViewThatFits(in: .horizontal) {
                            fieldsBesideCalendar
                            fields
                        }
                    } else {
                        fields
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { fieldsHeight = $0 }
            }
            .disabled(isSubmitting)
            footer
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { footerHeight = $0 }
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("slotEditorSheet")
        .sendsOnCommandReturn(editor.isEditing ? "Save date" : "Add date", enabled: canSave) { onSave(editor) }
        .closesOnEscape(enabled: !isSubmitting && editor == opened, perform: onCancel)
        // Not to be closed by hand while it saves, nor by a tap beside it on a big screen once something is changed.
        .keepsTypedWords(editor != opened, isBusy: isSubmitting)
        // A card as wide as the calendar and the form beside it in the middle of an iPad window, as tall as both on the
        // open Duo; a full sheet on a phone, as before.
        .presentationSizingPageFittedOnIPad(
            MailPadLayout.sheetDetents(contentHeight: fieldsHeight > 0 ? headerHeight + fieldsHeight + footerHeight : 0)
        )
    }

    private var fields: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DatePicker(
                "Date",
                selection: $editor.slotDate,
                displayedComponents: .date
            )
            .accessibilityIdentifier("slotEditorDatePicker")
            kindAndTimes(wrapsChips: false)
        }
        .padding(Spacing.s5)
    }

    /// Half the sheet each, so the open Duo's fold is between them.
    private var fieldsBesideCalendar: some View {
        HStack(alignment: .top, spacing: Spacing.s6) {
            SlotEditorCalendar(day: $editor.slotDate, openedDay: opened.slotDate, dates: otherDates, today: today)
                .frame(
                    minWidth: TrainMonthCalendar.narrowest,
                    idealWidth: TrainMonthCalendar.narrowest,
                    maxWidth: .infinity,
                    alignment: .leading
                )
            VStack(alignment: .leading, spacing: Spacing.s3) {
                chosenDay
                kindAndTimes(wrapsChips: true)
            }
            // The narrowest a time and its picker read well in.
            .frame(minWidth: 232, idealWidth: 232, maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s5)
    }

    /// The day chosen on the calendar, and what the train has on it already.
    private var chosenDay: some View {
        let day = TrainDay.day(ofLocal: editor.slotDate)
        let there = otherDates.filter { TrainDay.date($0.slotDate) == day }
        return VStack(alignment: .leading, spacing: 2) {
            Text(TrainDay.label(day))
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            ForEach(there) { row in
                Text("Already has \(row.metaLabel) (\(row.isEditable ? "open" : "covered"))")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("slotEditorChosenDay")
    }

    /// The train's other dates.
    private var otherDates: [ManageSlotRow] {
        dates.filter { $0.id != editor.slotId }
    }

    @ViewBuilder
    private func kindAndTimes(wrapsChips: Bool) -> some View {
        fieldLabel("What kind of date is this?")
        chipRow(
            options: ManageSlotEditorState.labels,
            selection: editor.slotLabel,
            identifierPrefix: "slotEditorLabel",
            wraps: wrapsChips
        ) { editor.slotLabel = $0 }

        fieldLabel("How can people help?")
        chipRow(
            options: modes,
            selection: editor.supportMode,
            identifierPrefix: "slotEditorMode",
            wraps: wrapsChips
        ) { editor.supportMode = $0 }

        // The two times on one line where the sheet holds both.
        FittingColumns(minimum: 240, spacing: Spacing.s3, columnSpacing: Spacing.s5) {
            DatePicker(
                "Window opens",
                selection: $editor.startTime,
                displayedComponents: .hourAndMinute
            )
            .accessibilityIdentifier("slotEditorStartPicker")

            DatePicker(
                "Window closes",
                selection: $editor.endTime,
                displayedComponents: .hourAndMinute
            )
            .accessibilityIdentifier("slotEditorEndPicker")
        }

        if editor.endTime <= editor.startTime {
            Text("The window has to close after it opens.")
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.error)
        }
    }

    private var header: some View {
        HStack(spacing: Spacing.s2) {
            Button(action: onCancel) {
                Icon(.x, size: 20, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .disabled(isSubmitting)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("slotEditorCloseButton")

            Spacer(minLength: Spacing.s0)

            Text(editor.isEditing ? "Edit date" : "Add a date")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)

            Spacer(minLength: Spacing.s0)

            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, Spacing.s2)
        .frame(height: 52)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
    }

    private var footer: some View {
        VStack(spacing: Spacing.s0) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            Button {
                onSave(editor)
            } label: {
                Text(editor.isEditing ? "Save date" : "Add date")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .frame(maxWidth: .infinity)
                    .frame(height: 48)
                    .background(canSave ? Theme.Color.primarySolid : Theme.Color.appBorderStrong)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .pointerLift(cornerRadius: Radii.lg)
            }
            .buttonStyle(.plain)
            .disabled(!canSave)
            .padBottomActionWidth()
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .accessibilityIdentifier("slotEditorSaveButton")
        }
        .background(Theme.Color.appBg)
    }

    private var canSave: Bool {
        !isSubmitting && editor.endTime > editor.startTime
    }

    private func fieldLabel(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 12.5, weight: .semibold))
            .foregroundStyle(Theme.Color.appTextSecondary)
    }

    /// On one line that scrolls sideways; `wraps` beside the calendar, where every choice shows.
    @ViewBuilder
    private func chipRow(
        options: [String],
        selection: String,
        identifierPrefix: String,
        wraps: Bool,
        onSelect: @escaping @MainActor (String) -> Void
    ) -> some View {
        let chips = ForEach(options, id: \.self) { option in
            Button {
                onSelect(option)
            } label: {
                Text(option.capitalized)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(
                        option == selection ? Theme.Color.appTextInverse : Theme.Color.appText
                    )
                    .padding(.horizontal, Spacing.s3)
                    .frame(height: 34)
                    .background(
                        option == selection ? Theme.Color.primary600 : Theme.Color.appSurface
                    )
                    .clipShape(Capsule())
                    .overlay(
                        Capsule().stroke(
                            option == selection ? Theme.Color.primary600 : Theme.Color.appBorder,
                            lineWidth: 1
                        )
                    )
                    .pointerLift(cornerRadius: Radii.pill)
                    .mailTapReach(vertical: 5)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("\(identifierPrefix)-\(option)")
        }
        if wraps {
            FilterSheetFlowLayout(spacing: Spacing.s2) { chips }
        } else {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) { chips }
            }
        }
    }
}

/// The month calendar of the organizer's sheet: the train's dates in their colours, and the day being chosen.
private struct SlotEditorCalendar: View {
    /// The date being edited, at this device's midnight as the date picker keeps it.
    @Binding var day: Date
    /// The day it had when the sheet opened: it can be chosen again also when it is over, as the server takes it.
    let openedDay: Date
    let dates: [ManageSlotRow]
    let today: Date?

    var body: some View {
        let chosen = TrainDay.day(ofLocal: day)
        let opened = TrainDay.day(ofLocal: openedDay)
        let first = today.map(TrainDay.day(ofLocal:))
        let days = ManageTrainDays(dates, from: first)
        TrainMonthCalendar(
            marks: days.marks,
            chosen: chosen,
            today: first,
            firstMonth: TrainDay.month(of: min(first ?? chosen, chosen, opened)),
            lastMonth: nil,
            opensOn: TrainDay.month(of: chosen),
            canChoose: { day in first.map { day >= $0 || day == opened } ?? true },
            label: days.label,
            kinds: days.kinds,
            identifier: { "slotEditorDay-\(TrainDay.calendar.component(.day, from: $0))" },
            choose: { day = TrainDay.local($0) }
        )
        .accessibilityIdentifier("slotEditorCalendar")
    }
}

#Preview("Add a date") {
    SlotEditorSheet(
        editor: ManageSlotEditorState(
            slotId: nil,
            slotDate: Date(),
            slotLabel: "Dinner",
            supportMode: "meal",
            startTime: Date(),
            endTime: Date().addingTimeInterval(7200)
        ),
        today: Date(),
        onSave: { _ in },
        onCancel: {}
    )
}
