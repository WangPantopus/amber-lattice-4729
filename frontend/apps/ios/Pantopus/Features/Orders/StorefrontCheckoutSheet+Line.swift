//
//  StorefrontCheckoutSheet+Line.swift
//  Pantopus
//
//  The end of a line of the bag: how many of it, or the way out where it can't stay; and what it costs.
//

import SwiftUI

extension StorefrontCheckoutSheet {
    @ViewBuilder func howMany(_ line: StorefrontBagLine) -> some View {
        if model.isApart, model.batchWords(line) != nil {
            // Two that share no time: one of them goes.
            Button { model.setQuantity(0, of: line) } label: {
                Text("Take out")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(model.isPlacing)
            .accessibilityLabel("Take \(line.name) out of your bag")
            .accessibilityIdentifier("checkout.line.takeOut")
        } else {
            StorefrontQuantity(quantity: line.quantity, name: line.name) { model.setQuantity($0, of: line) }
                .disabled(model.isPlacing)
        }
    }

    /// The server's price for this line; nothing while it hasn't priced it.
    func priced(_ line: StorefrontBagLine) -> String? {
        let made = Set(line.options.map(\.id))
        return model.preview?.items.first {
            $0.catalogItemId == line.itemId && $0.quantity == line.quantity && Set($0.modifiers.map(\.optionId)) == made
        }?.lineTotalText
    }
}
