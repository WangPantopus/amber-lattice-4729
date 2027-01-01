//
//  DayPickerSheet.swift
//  Pantopus
//
//  The month a date field opens (`pickerPopover`): what the date is for, the whole month with room at both sides, and
//  Done. On an iPad and the open iPhone Duo it hangs from the field; on a phone it is a sheet as tall as what it holds. A
//  bubble pointing at a date near a phone's edge had no room for seven days in a row and cut the first and the last. Its
//  ground is solid: nothing behind it shows through the days.
//

import SwiftUI

struct DayPickerSheet: View {
    let title: String
    /// What VoiceOver reads where the title alone doesn't say whose date it is.
    var spokenTitle: String?
    @Binding var date: Date
    var range: PartialRangeFrom<Date> = Date.distantPast...
    /// The last day that can be picked; nil for no end.
    var last: Date?
    let onDone: () -> Void

    /// How tall the title, the month and Done are together: measured, and about right until then.
    @State private var height: CGFloat = 480

    /// For `pickerPopover(isPresented:idealWidth:)`: a month's own 320 pt and the room at its sides.
    static let width: CGFloat = 360

    var body: some View {
        VStack(spacing: Spacing.s3) {
            Text(title)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .padding(.top, Spacing.s5)
            DatePicker(
                title,
                selection: $date,
                in: range.lowerBound...max(last ?? .distantFuture, range.lowerBound),
                displayedComponents: .date
            )
            .datePickerStyle(.graphical)
            .tint(Theme.Color.primary600)
            .labelsHidden()
            .accessibilityLabel(spokenTitle ?? title)
            .accessibilityIdentifier("dayPicker.month")
            PrimaryButton(title: "Done") { await MainActor.run { onDone() } }
                .accessibilityIdentifier("dayPicker.done")
        }
        .frame(maxWidth: 420)
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, Spacing.s4)
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Theme.Color.appSurface)
        .presentationBackground(Theme.Color.appSurface)
        .presentationDetentsFittingContentOnIPad([.height(height), .large], dragIndicator: .visible)
    }
}

#Preview {
    DayPickerSheet(title: "Reminder date", date: .constant(Date())) {}
}
