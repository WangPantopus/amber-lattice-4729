//
//  VisitParts.swift
//  Pantopus
//
//  What the form and the page of a private request are both made of.
//

import SwiftUI

/// The other one of the two, and the finished task they know each other from.
struct VisitPersonRow: View {
    let person: VisitPerson
    var earlier: String?

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            Circle()
                .fill(Theme.Color.primary100)
                .frame(width: 44, height: 44)
                .overlay {
                    Text(GigDetailViewModel.initialsFromName(person.name))
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(Theme.Color.primaryInkStrong)
                }
                .overlay { AvatarPhoto(url: person.photoUrl.flatMap(URL.init(string:))) }
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(person.name).scaledFont(16, weight: .semibold).foregroundStyle(Theme.Color.appText)
                let about = VisitWords.about(person)
                if !about.isEmpty { Text(about).scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary) }
                if let earlier { Text(earlier).scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary) }
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("visit.person")
    }
}

/// What the job includes, a line for each.
struct VisitIncludes: View {
    let rows: [VisitIncluded]

    var body: some View {
        if !rows.isEmpty {
            DealOverline(text: "What it includes")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(rows, id: \.self) { row in
                    if row != rows.first { PlaceRowDivider() }
                    DealRow(label: row.label, value: "", identifier: "visit.includes.\(row.key)")
                }
            }
        }
    }
}

/// A few words to the other person.
struct VisitNoteField: View {
    let prompt: String
    @Binding var text: String
    let identifier: String
    static let longest = 500

    var body: some View {
        TextField("", text: $text, prompt: Text(prompt), axis: .vertical)
            .scaledFont(15)
            .foregroundStyle(Theme.Color.appText)
            .lineLimit(2...8)
            .padding(.vertical, 2)
            .typesInFieldOnTap()
            .dealBox()
            .accessibilityLabel(prompt)
            .accessibilityIdentifier(identifier)
            .onChange(of: text) { _, typed in
                if typed.count > Self.longest { text = String(typed.prefix(Self.longest)) }
            }
    }
}

/// A price in dollars, as it is typed.
struct VisitPriceField: View {
    let label: String
    @Binding var text: String
    let identifier: String

    var body: some View {
        PantopusTextField(
            label,
            text: Binding(get: { text }, set: { text = DealMoney.clean($0) }),
            placeholder: "0",
            keyboardType: .decimalPad,
            identifier: identifier,
            leadingText: "$"
        )
    }
}

/// The day, the hour and the length, by the clock where the visit is.
struct VisitTimeFields: View {
    @Binding var start: Date
    @Binding var minutes: Int
    let range: ClosedRange<Date>
    let zone: TimeZone
    var shortest = 15
    var longest = 1440
    let identifier: String

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DatePicker("Start", selection: $start, in: range, displayedComponents: [.date, .hourAndMinute])
                .datePickerStyle(.compact)
                .environment(\.timeZone, zone)
                .environment(\.calendar, DealTimes.calendar(zone))
                .scaledFont(15)
                .tint(Theme.Color.primary600)
                .accessibilityIdentifier("\(identifier).start")
            DealStepper(
                label: "How long",
                value: $minutes,
                range: shortest...longest,
                step: 15,
                saysName: true,
                identifier: "\(identifier).length",
                text: VisitWords.length
            )
            if let words = DealTimes.note(zone: zone.identifier, place: "the visit") { DealNote(text: words) }
        }
        .padding(.bottom, Spacing.s2)
    }
}

/// Buttons under a page's sections on a phone, and under its second column where there are two.
struct VisitButtonsInColumn<Buttons: View>: View {
    @Binding var isSplit: Bool
    @ViewBuilder let buttons: Buttons
    @Environment(\.wideColumnsSplit) private var splits

    var body: some View {
        VStack(spacing: 0) {
            if splits { buttons }
        }
        .onChange(of: splits, initial: true) { _, now in isSplit = now }
    }
}
