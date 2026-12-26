//
//  ItemTermsFields.swift
//  Pantopus
//
//  The fields of an offer on an item (`docs/product/deal-agent/12-eight-screens.html`, 30A): its price, how it changes hands, when,
//  and who loads it. A way that can't be chosen is gray, with the server's reason.
//

import SwiftUI

struct ItemTermsFields: View {
    @Bindable var model: ItemTermsModel
    /// Leads to adding a home, where a delivery needs one.
    var onAddHome: (() -> Void)?
    let identifier: String
    @State private var showsAllDays = false

    /// Of the seller's next days, before "More days".
    private static let firstDays = 3

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if !model.isFree { price }
            how
            when
            if model.asksLoading { loading }
            if model.draft.way == "delivery" {
                DealNote(text: "You settle where to bring it in Messages, after a yes. No address goes into an offer.")
            }
        }
    }

    private var price: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                DealAmountRow(
                    label: "Price for the item",
                    placeholder: "$0",
                    text: $model.draft.price,
                    isStrong: true,
                    identifier: "\(identifier).price"
                )
            }
            if let asking = model.askingLine { DealNote(text: asking) }
            if !model.isBuyer { YouReceive(cents: DealMoney.cents(typed: model.draft.price), identifier: "\(identifier).sum") }
        }
    }

    // MARK: How

    private var onTop: String {
        model.isBuyer ? "Comes on top of your price." : "Comes on top of the price of the item."
    }

    private var how: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealOverline(text: "How")
            ForEach(model.choices.ways) { way in
                DealCard(
                    title: way.label.dotsStay,
                    line: way.enabled ? (way.priceCents > 0 ? onTop : nil) : way.why,
                    isChosen: way.enabled && way.handoff == model.draft.way,
                    isOff: !way.enabled,
                    identifier: "\(identifier).way.\(way.handoff)"
                ) { withAnimation(.easeInOut(duration: 0.2)) { model.choose(way: way.handoff) } }
                if !way.enabled, let onAddHome, way.why?.hasPrefix("Add your home") == true {
                    link("Add your home", identifier: "\(identifier).addHome", action: onAddHome)
                }
            }
        }
    }

    // MARK: When

    private var days: [ItemChoices.Hours] {
        let hours = model.hours
        let chosen = hours.firstIndex { $0.id == model.chosenHours?.id } ?? 0
        return showsAllDays || chosen >= Self.firstDays ? hours : Array(hours.prefix(Self.firstDays))
    }

    private var when: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealOverline(text: "When")
            if model.hours.isEmpty {
                DealNote(text: model.isBuyer ? "They haven\u{2019}t said when. Suggest a time." : "Suggest a time.")
            }
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(days) { hours in
                    DealRadioRow(
                        title: hours.label.dotsStay,
                        isOn: model.draft.when == .hours(hours.id),
                        identifier: "\(identifier).hours"
                    ) { choose { model.choose(hours) } }
                    PlaceRowDivider()
                }
                if days.count < model.hours.count {
                    link("More days", identifier: "\(identifier).moreDays") {
                        withAnimation(.easeInOut(duration: 0.2)) { showsAllDays = true }
                    }
                    PlaceRowDivider()
                }
                DealRadioRow(
                    title: model.hours.isEmpty ? "A day and a time" : "Another day or time",
                    isOn: model.draft.when == .other,
                    identifier: "\(identifier).other"
                ) { choose { model.chooseOther() } }
                if model.mayBeAnyTime, model.draft.way == "pickup" {
                    PlaceRowDivider()
                    DealRadioRow(
                        title: "Any time",
                        line: "You settle the hour later, in Messages.",
                        isOn: model.draft.when == .any,
                        identifier: "\(identifier).any"
                    ) { choose { model.chooseAny() } }
                }
            }
            if let starts = model.draft.starts, let ends = model.draft.ends { times(starts, ends) }
            if let words = DealTimes.note(zone: model.zone.identifier, place: "the item") { DealNote(text: words) }
        }
    }

    private func choose(_ change: () -> Void) {
        Keyboard.close()
        withAnimation(.easeInOut(duration: 0.2)) { change() }
    }

    private func times(_ starts: Date, _ ends: Date) -> some View {
        let start = Binding(get: { starts }, set: { model.start(at: $0) })
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                if model.draft.when == .other {
                    DatePicker("Day", selection: start, in: range, displayedComponents: .date)
                        .padding(.vertical, Spacing.s2)
                        .accessibilityIdentifier("\(identifier).day")
                    PlaceRowDivider()
                }
                DatePicker("From", selection: start, displayedComponents: .hourAndMinute)
                    .padding(.vertical, Spacing.s2)
                    .accessibilityIdentifier("\(identifier).from")
                PlaceRowDivider()
                DatePicker("To", selection: Binding(get: { ends }, set: { model.end(at: $0) }), displayedComponents: .hourAndMinute)
                    .padding(.vertical, Spacing.s2)
                    .accessibilityIdentifier("\(identifier).to")
            }
            .environment(\.timeZone, model.zone)
            .environment(\.calendar, DealTimes.calendar(model.zone))
            .scaledFont(15)
            .tint(Theme.Color.primary600)
            if let hours = model.chosenHours, model.isOutsideHours {
                Text("That\u{2019}s outside \(model.isBuyer ? "their" : "your") hours: \(hours.label)".dotsStay)
                    .scaledFont(14, weight: .medium)
                    .foregroundStyle(Theme.Color.warning)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 2)
                    .accessibilityIdentifier("\(identifier).outside")
            }
        }
    }

    /// The server takes a day in the next three weeks.
    private var range: ClosedRange<Date> {
        let now = Date()
        return now...now.addingTimeInterval(21 * 24 * 3600)
    }

    // MARK: Who loads it

    @ViewBuilder private var loading: some View {
        if let loading = model.choices.loading {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Who loads it?")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                DealSegments(
                    choices: loading.choices.map { $0.value ?? "" },
                    chosen: $model.draft.loading,
                    identifier: "\(identifier).loading",
                    about: "Who loads it?"
                ) { value in loading.choices.first { ($0.value ?? "") == value }?.label ?? value }
            }
            .dealBox()
        }
    }

    private func link(_ title: String, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

/// One of several of which only one can be on.
struct DealRadioRow: View {
    let title: String
    var line: String?
    let isOn: Bool
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Circle()
                    .strokeBorder(isOn ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: isOn ? 6 : 1.5)
                    .frame(width: 22, height: 22)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .scaledFont(15, weight: isOn ? .semibold : .regular)
                        .foregroundStyle(Theme.Color.appText)
                    if let line {
                        Text(line)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.vertical, Spacing.s2)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier(identifier)
    }
}
