//
//  QuarterHourWheel.swift
//  Pantopus
//
//  The phone's own clock wheel in quarters of an hour, which SwiftUI's `DatePicker` can't be told
//  (`docs/product/deal-agent/20-hold-hours-contract.md`, section 1).
//

import SwiftUI
import UIKit

struct QuarterHourWheel: UIViewRepresentable {
    /// "18:15", by no particular day.
    @Binding var time: String
    let step: Int
    let label: String

    func makeUIView(context: Context) -> UIDatePicker {
        let wheel = UIDatePicker()
        wheel.datePickerMode = .time
        wheel.preferredDatePickerStyle = .wheels
        // The hours are said as "6 PM" everywhere, whatever the phone's own clock looks like.
        wheel.locale = Locale(identifier: "en_US")
        wheel.timeZone = TimeZone(identifier: "UTC")
        wheel.minuteInterval = step
        wheel.addTarget(context.coordinator, action: #selector(Coordinator.turned(_:)), for: .valueChanged)
        wheel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return wheel
    }

    func updateUIView(_ wheel: UIDatePicker, context: Context) {
        context.coordinator.time = $time
        wheel.accessibilityLabel = label
        let date = Date(timeIntervalSinceReferenceDate: Double(HoldClock.minutes(time)) * 60)
        if wheel.date != date { wheel.setDate(date, animated: false) }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UIDatePicker, context _: Context) -> CGSize? {
        CGSize(width: proposal.width ?? uiView.intrinsicContentSize.width, height: 180)
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(time: $time)
    }

    @MainActor
    final class Coordinator: NSObject {
        var time: Binding<String>

        init(time: Binding<String>) {
            self.time = time
        }

        @objc
        func turned(_ wheel: UIDatePicker) {
            let minutes = Int(wheel.date.timeIntervalSinceReferenceDate / 60) % HoldClock.day
            time.wrappedValue = HoldClock.text((minutes + HoldClock.day) % HoldClock.day)
        }
    }
}
