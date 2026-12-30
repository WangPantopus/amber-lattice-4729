//
//  OfferBatchSheet+When.swift
//  Pantopus
//
//  When a batch is picked up and until when it is ordered, and what becomes of an item people can order any day.
//

import SwiftUI

extension OfferBatchSheet {
    func everyday(_ item: BusinessCatalogItemRow) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            heading("People can order this any day now")
            StorefrontChoiceRow(title: "Stop that, and sell only this batch for now", isOn: model.secondName == nil) {
                model.secondName = nil
            }
            .accessibilityIdentifier("offerBatch.only")
            StorefrontChoiceRow(title: "Keep that, and add a second item for the batch", isOn: model.secondName != nil) {
                if model.secondName == nil { model.secondName = "\(item.name) batch" }
            }
            .accessibilityIdentifier("offerBatch.second")
            if let name = model.secondName {
                PantopusTextField(
                    "Name of the second item",
                    text: Binding(get: { name }, set: { model.secondName = $0 }),
                    identifier: "offerBatch.secondName"
                )
            }
        }
    }

    var times: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            heading("Pickup")
            DatePicker(
                "From",
                selection: Binding(get: { model.times.from }, set: { model.times.begin(at: $0) }),
                in: model.times.days(),
                displayedComponents: [.date, .hourAndMinute]
            )
            .accessibilityIdentifier("offerBatch.from")
            DatePicker("Until", selection: $model.times.until, displayedComponents: .hourAndMinute)
                .accessibilityIdentifier("offerBatch.until")
            heading("Order until")
            DatePicker(
                "Last moment",
                selection: $model.times.orderUntil,
                in: Date()...max(Date(), model.times.days().upperBound),
                displayedComponents: [.date, .hourAndMinute]
            )
            .accessibilityIdentifier("offerBatch.orderUntil")
            // The pickers show no weekday, and a batch is for a Saturday, not for a 2.
            quiet("Pickup on \(weekday(model.times.from)), order until \(weekday(model.times.orderUntil)).")
        }
        .scaledFont(15)
        .foregroundStyle(Theme.Color.appText)
        .tint(Theme.Color.business)
        .environment(\.timeZone, model.times.calendar.timeZone)
        .environment(\.calendar, model.times.calendar)
    }

    func weekday(_ date: Date) -> String {
        var style = Date.FormatStyle.dateTime.weekday(.wide)
        style.timeZone = model.times.calendar.timeZone
        return date.formatted(style)
    }
}
