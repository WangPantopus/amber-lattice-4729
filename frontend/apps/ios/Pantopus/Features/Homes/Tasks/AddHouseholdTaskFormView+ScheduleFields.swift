//
//  AddHouseholdTaskFormView+ScheduleFields.swift
//  Pantopus
//

import SwiftUI

extension AddHouseholdTaskFormView {
    /// Existing dates are stored as UTC calendar days; an empty field starts
    /// with the user's local day, represented in that same format.
    var dueDatePickerSelection: Date {
        if let date = viewModel.dueDate { return date }
        var calendar = Calendar(identifier: .iso8601)
        calendar.timeZone = .current
        let today = calendar.dateComponents([.year, .month, .day], from: Date())
        calendar.timeZone = TimeZone(secondsFromGMT: 0) ?? .current
        return calendar.date(from: today) ?? Date()
    }

    // MARK: - Schedule and notes sections

    var scheduleSection: some View {
        FormFieldGroup("Schedule") {
            recurrencePicker
            Text("This saves a preference. To start or change automatic repeats, open Repeat schedule on the saved task.")
                .font(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if viewModel.showsCustomRecurrenceSubForm {
                customRecurrenceSubForm
            }
            dueDateField
        }
    }

    var notesSection: some View {
        FormFieldGroup("Notes") {
            notesField
        }
    }

    private var recurrencePicker: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("Repeat preference")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(AddHouseholdTaskRecurrence.allCases, id: \.rawValue) { option in
                    recurrenceRow(option)
                }
            }
            .accessibilityIdentifier("field_recurrence")
        }
    }

    private func recurrenceRow(_ option: AddHouseholdTaskRecurrence) -> some View {
        let selected = viewModel.selectedRecurrence == option
        return Button {
            viewModel.selectRecurrence(option)
        } label: {
            HStack(spacing: Spacing.s3) {
                ZStack {
                    Circle()
                        .stroke(
                            selected ? Theme.Color.primary600 : Theme.Color.appBorderStrong,
                            lineWidth: selected ? 6 : 2
                        )
                        .frame(width: 20, height: 20)
                }
                .frame(width: 20, height: 20)
                Text(option.label)
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.appText)
                if option.isRecurring {
                    Icon(.arrowsRepeat, size: 14, color: Theme.Color.appTextMuted)
                }
                Spacer()
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 44)
            .background(selected ? Theme.Color.primary50 : Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(
                        selected ? Theme.Color.primary600 : Theme.Color.appBorder,
                        lineWidth: selected ? 1.5 : 1
                    )
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(option.label)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("field_recurrence_\(option.rawValue)")
    }

    private var customRecurrenceSubForm: some View {
        let intervalSnapshot = viewModel.fields[.customInterval]
            ?? FormFieldState(id: AddHouseholdTaskField.customInterval.rawValue, originalValue: "1")
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Every...")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(alignment: .top, spacing: Spacing.s2) {
                PantopusTextField(
                    "",
                    text: viewModel.textBinding(for: .customInterval),
                    placeholder: "3",
                    state: fieldState(for: intervalSnapshot, allowEmptyValid: false),
                    keyboardType: .numberPad,
                    identifier: "field_customInterval"
                )
                .frame(width: 96)
                HStack(spacing: Spacing.s1) {
                    ForEach(AddHouseholdTaskCustomUnit.allCases, id: \.rawValue) { unit in
                        unitChip(unit)
                    }
                }
                .accessibilityIdentifier("field_customUnit")
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s3)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityIdentifier("customRecurrenceSubForm")
    }

    private func unitChip(_ unit: AddHouseholdTaskCustomUnit) -> some View {
        let selected = viewModel.selectedCustomUnit == unit
        return Button {
            viewModel.selectCustomUnit(unit)
        } label: {
            Text(unit.label)
                .pantopusTextStyle(.small)
                .foregroundStyle(selected ? Theme.Color.primaryInk : Theme.Color.appText)
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 44)
                .background(selected ? Theme.Color.primary50 : Theme.Color.appSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                        .stroke(
                            selected ? Theme.Color.primary600 : Theme.Color.appBorder,
                            lineWidth: selected ? 1.5 : 1
                        )
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
                .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(unit.label)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("field_customUnit_\(unit.rawValue)")
    }

    private var dueDateField: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack {
                Text("Due date")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Spacer()
                if viewModel.dueDate != nil {
                    Button("Clear") {
                        viewModel.setDueDate(nil)
                    }
                    .font(Theme.Font.role(.caption))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .accessibilityIdentifier("field_dueAt_clear")
                }
            }
            Group {
                if viewModel.dueDate == nil {
                    Button("Set due date", action: presentDueDatePicker)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .accessibilityIdentifier("field_dueAt_set")
                } else {
                    DatePicker(
                        "Due date",
                        selection: Binding<Date>(
                            get: { dueDatePickerSelection },
                            set: { viewModel.setDueDate($0) }
                        ),
                        displayedComponents: .date
                    )
                    .environment(\.timeZone, TimeZone(secondsFromGMT: 0) ?? .current)
                    .labelsHidden()
                    .accessibilityIdentifier("field_dueAt")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 44)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
        }
    }

    private var notesField: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("Notes (optional)")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            TextEditor(text: viewModel.textBinding(for: .notes))
                .frame(minHeight: 96)
                .padding(Spacing.s2)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .accessibilityIdentifier("field_notes")
        }
    }

    func fieldState(
        for snapshot: FormFieldState,
        allowEmptyValid: Bool
    ) -> PantopusFieldState {
        if let error = snapshot.error, snapshot.touched {
            return .error(error)
        }
        if snapshot.touched, snapshot.isDirty,
           allowEmptyValid || !snapshot.value.trimmingCharacters(in: .whitespaces).isEmpty {
            return .valid
        }
        return .default
    }
}
