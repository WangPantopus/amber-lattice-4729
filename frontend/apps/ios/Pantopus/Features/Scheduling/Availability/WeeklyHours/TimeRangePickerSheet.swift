//
//  TimeRangePickerSheet.swift
//  Pantopus
//
//  When a stretch of hours starts and ends, a wheel for each: opened from a
//  day's hours, from a changed day's and from a business location's opening
//  times. On a big screen the wheels stand side by side, so it is a small card
//  and not a tall strip; on phones one stands over the other.
//

import SwiftUI

/// A time-range editor sheet with two wheel pickers (start / end). Presented
/// when a `AvailabilityTimeRangeButton` is tapped, mirroring the design's
/// "tap a labeled button to open a picker" idiom.
struct TimeRangePickerSheet: View {
    /// The card at a button (`pickerPopover`): two wheels wide on a big screen.
    static var cardWidth: CGFloat {
        WideLayout.isBigScreen ? 516 : SchedulingPickerPopover.idealWidth
    }

    let title: String
    @State private var start: Date
    @State private var end: Date
    let onCommit: (TimeOfDay, TimeOfDay) -> Void
    private let validationMessage: ((TimeOfDay, TimeOfDay) -> String?)?
    /// Two wheels fit side by side: not in a narrow iPad window. Taken for granted until the sheet is measured, so
    /// where there is room, almost everywhere, it opens at its height.
    @State private var hasRoom = true
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(
        range: TimeRange,
        validationMessage: ((TimeOfDay, TimeOfDay) -> String?)? = nil,
        onCommit: @escaping (TimeOfDay, TimeOfDay) -> Void
    ) {
        title = "Edit time range"
        _start = State(initialValue: range.start.referenceDate())
        _end = State(initialValue: range.end.referenceDate())
        self.onCommit = onCommit
        self.validationMessage = validationMessage
    }

    private var isBeside: Bool {
        WideLayout.isBigScreen && hasRoom && !dynamicTypeSize.isAccessibilitySize
    }

    var body: some View {
        VStack(spacing: Spacing.s4) {
            Text(title)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .padding(.top, Spacing.s4)
            wheels
            if let error {
                Text(error)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.error)
            }
            PrimaryButton(title: "Done") {
                onCommit(TimeOfDay(from: start), TimeOfDay(from: end))
                await MainActor.run { dismiss() }
            }
            .disabled(error != nil)
            .padding(.horizontal, Spacing.s4)
            .padBottomActionWidth()
            Spacer(minLength: 0)
        }
        .background(Theme.Color.appBg)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
            if width > 0 { hasRoom = width >= 500 }
        }
        .presentationDetentsFittingContentOnIPad([.height(height)], dragIndicator: .visible)
        .accessibilityIdentifier("scheduling.weeklyHours.timeRangeSheet")
    }

    private var wheels: some View {
        let layout = isBeside
            ? AnyLayout(HStackLayout(spacing: Spacing.s6))
            : AnyLayout(VStackLayout(spacing: Spacing.s2))
        return layout {
            wheel("Starts", name: "Start time", time: $start)
            wheel("Ends", name: "End time", time: $end)
        }
        .padding(.horizontal, isBeside ? Spacing.s4 : 0)
    }

    /// Side by side each takes half the room, up to a wheel's own width. The gap between them is wide enough that what
    /// is cut off a wheel at its empty edge doesn't reach the numbers of the other.
    private func wheel(_ title: String, name: String, time: Binding<Date>) -> some View {
        VStack(spacing: Spacing.s1) {
            AvailabilityFieldLabel(text: title)
            DatePicker(name, selection: time, displayedComponents: .hourAndMinute)
                .labelsHidden()
                .datePickerStyle(.wheel)
                .frame(minWidth: isBeside ? 0 : nil, maxWidth: isBeside ? 320 : nil)
                .frame(height: 150)
                .clipped()
        }
    }

    /// Side by side it is lower by a wheel, its label and the gap between.
    private var height: CGFloat {
        (isBeside ? 324 : 500) + (error == nil ? 0 : 40)
    }

    private var error: String? {
        validationMessage?(TimeOfDay(from: start), TimeOfDay(from: end))
    }
}
