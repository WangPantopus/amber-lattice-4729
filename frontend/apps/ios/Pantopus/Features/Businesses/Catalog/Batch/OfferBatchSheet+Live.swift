//
//  OfferBatchSheet+Live.swift
//  Pantopus
//
//  How a batch stands: ordered, left, what stands in the way; and stopping its orders, or selling the item without one again.
//

import SwiftUI

extension OfferBatchSheet {
    @ViewBuilder var live: some View {
        Text(model.item?.name ?? "")
            .scaledFont(17, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
        if let unread = model.unread {
            StorefrontNotice(icon: .wifiOff, text: unread, tone: .error)
            GhostButton(title: "Try again") { await model.read() }
        } else if let now = model.now, let batch = model.batch {
            HStack(spacing: Spacing.s2) {
                Circle().fill(stands(now).color).frame(width: 9, height: 9).accessibilityHidden(true)
                Text(stands(now).words)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityIdentifier("offerBatch.state")
            }
            notes(now)
            if !now.isPartial {
                FittingColumns(minimum: 130, most: 2, spacing: Spacing.s3) {
                    number("Ordered", "\(now.ordered)")
                    number("Left", now.left.map(String.init) ?? "\u{2013}")
                }
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(batch.pickupWords)
                if batch.state != .off { Text(batch.closedOrOpenLine) }
                if let place = placeWords { Text(place) }
            }
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            if model.goesOn {
                GhostButton(title: "Change it") { model.fill() }
                    .accessibilityIdentifier("offerBatch.change")
                PantopusButton(title: "Stop orders", kind: .destructive) { asksToStop = true }
                    .accessibilityIdentifier("offerBatch.stop")
                    .confirmationDialog(
                        "Stop orders for \(model.item?.name ?? "this")?",
                        isPresented: $asksToStop,
                        titleVisibility: .visible
                    ) {
                        Button("Stop orders", role: .destructive) { Task { _ = await model.stop(ordinary: false) } }
                        Button("Cancel", role: .cancel) {}
                    } message: {
                        Text("Nobody new can order it, and its link says so.\(ordersStay(now))")
                    }
            } else {
                GhostButton(title: "Sell it without a batch") { asksOrdinary = true }
                    .accessibilityIdentifier("offerBatch.ordinary")
                    .confirmationDialog(
                        "Sell \(model.item?.name ?? "this") without a batch?",
                        isPresented: $asksOrdinary,
                        titleVisibility: .visible
                    ) {
                        Button("Sell it without a batch") { Task { if await model.stop(ordinary: true) { dismiss() } } }
                        Button("Cancel", role: .cancel) {}
                    } message: {
                        Text("People can order it for any of your pickup times. \(leftWords(now))\(ordersStay(now))")
                    }
            }
        } else {
            Shimmer(height: 180, cornerRadius: Radii.lg)
        }
    }

    private func stands(_ now: ItemBatchResponse) -> (words: String, color: Color) {
        guard model.goesOn else { return (
            model.batch?.state == .off ? "You stopped orders" : "Orders are closed",
            Theme.Color.appTextMuted
        ) }
        if now.isBlocked { return ("Nobody can order this yet", Theme.Color.warning) }
        return now.left == 0 ? ("All ordered", Theme.Color.appTextMuted) : ("People can order this", Theme.Color.success)
    }

    private func leftWords(_ now: ItemBatchResponse) -> String {
        let left = now.left ?? 0
        return left > 0 ? "\(left) are left." : "It shows as sold out until you enter how many there are."
    }

    private func ordersStay(_ now: ItemBatchResponse) -> String {
        switch now.orders {
        case 0: ""
        case 1: " The order you have for it stays."
        default: " The \(now.orders) orders you have for it stay."
        }
    }

    private func number(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).scaledFont(12.5).foregroundStyle(Theme.Color.appTextSecondary)
            Text(value).scaledFont(22, weight: .bold).monospacedDigit().foregroundStyle(Theme.Color.appText)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("offerBatch.\(label.lowercased())")
    }
}
