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
import UIKit

/// A time-range editor sheet with two wheel pickers (start / end). Presented
/// when a `AvailabilityTimeRangeButton` is tapped, mirroring the design's
/// "tap a labeled button to open a picker" idiom.
struct TimeRangePickerSheet: View {
    /// The card at a button (`pickerPopover`): two wheels wide on a big screen.
    static var cardWidth: CGFloat {
        WideLayout.isBigScreen ? 560 : SchedulingPickerPopover.idealWidth
    }

    let title: String
    /// The range as it was opened.
    private let opened: TimeRange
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
        opened = range
        _start = State(initialValue: range.start.referenceDate())
        _end = State(initialValue: range.end.referenceDate())
        self.onCommit = onCommit
        self.validationMessage = validationMessage
    }

    /// The wheels stand at other times than the range's: on a big screen a tap beside the card would drop them.
    private var isTurned: Bool {
        TimeOfDay(from: start) != opened.start || TimeOfDay(from: end) != opened.end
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
        // The way out while the wheels are turned, also where the times don't fit and Done is off.
        .overlay(alignment: .topTrailing) {
            if WideLayout.isBigScreen { BookingSheetCloseButton().padding(Spacing.s3) }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
            if width > 0 { hasRoom = width >= 500 }
        }
        .dismissesOnEscape(enabled: !isTurned)
        .keepsTypedWords(isTurned)
        .presentationDetentsFittingContentOnIPad([.height(height)], dragIndicator: .visible)
        .accessibilityIdentifier("scheduling.weeklyHours.timeRangeSheet")
    }

    private var wheels: some View {
        let layout = isBeside
            ? AnyLayout(HStackLayout(spacing: Spacing.s4))
            : AnyLayout(VStackLayout(spacing: Spacing.s2))
        return layout {
            wheel("Starts", name: "Start time", time: $start)
            wheel("Ends", name: "End time", time: $end)
        }
        .padding(.horizontal, isBeside ? Spacing.s4 : 0)
    }

    private func wheel(_ title: String, name: String, time: Binding<Date>) -> some View {
        VStack(spacing: Spacing.s1) {
            AvailabilityFieldLabel(text: title)
            Group {
                if isBeside {
                    TimeWheel(time: time)
                        .accessibilityElement(children: .contain)
                        .accessibilityLabel(name)
                } else {
                    DatePicker(name, selection: time, displayedComponents: .hourAndMinute)
                        .labelsHidden()
                        .datePickerStyle(.wheel)
                }
            }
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

/// The system's time wheel in the room it is given, half a card. SwiftUI's own stays 320 pt wide whatever it is offered:
/// of two side by side, the edge of one would lie over the other and take its touches.
private struct TimeWheel: UIViewRepresentable {
    @Binding var time: Date

    func makeCoordinator() -> Coordinator {
        Coordinator(time: $time)
    }

    func makeUIView(context: Context) -> UIDatePicker {
        let picker = UIDatePicker()
        picker.datePickerMode = .time
        picker.preferredDatePickerStyle = .wheels
        picker.date = time
        picker.addTarget(context.coordinator, action: #selector(Coordinator.turned(_:)), for: .valueChanged)
        return picker
    }

    func updateUIView(_ picker: UIDatePicker, context: Context) {
        context.coordinator.time = $time
        // As SwiftUI's own wheel: it stands still where the sheet is disabled (`EditBusinessHoursEditor`).
        picker.isEnabled = context.environment.isEnabled
        if picker.date != time { picker.date = time }
    }

    /// Never wider than the system draws it, and as tall: the frame around it cuts it as it does SwiftUI's.
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UIDatePicker, context _: Context) -> CGSize? {
        let own = uiView.intrinsicContentSize
        return CGSize(width: min(proposal.width ?? own.width, own.width), height: own.height)
    }

    @MainActor
    final class Coordinator: NSObject {
        var time: Binding<Date>

        init(time: Binding<Date>) {
            self.time = time
        }

        @objc func turned(_ picker: UIDatePicker) {
            time.wrappedValue = picker.date
        }
    }
}
