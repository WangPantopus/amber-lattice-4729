//
//  OptionStockMenu.swift
//  Pantopus
//
//  One size or extra sold out while the rest of the item is still for sale: a line that says which, and a menu with a tap for each.
//

import SwiftUI

@MainActor
struct OptionStockMenu: View {
    let itemId: String
    let name: String
    let groups: [StorefrontModifierGroupDTO]
    let isBusy: Bool
    let onStock: @MainActor (Bool, CatalogItemStockBody.Option) -> Void

    private var gone: [String] {
        groups.flatMap(\.options).filter(\.isSoldOut).map(\.name)
    }

    var body: some View {
        if groups.contains(where: { !$0.options.isEmpty }) {
            Menu {
                ForEach(groups) { group in
                    // Ticked is in stock.
                    Section("\(group.name) in stock") {
                        ForEach(group.options) { option in
                            Toggle(option.isSoldOut ? "\(option.name) \u{00B7} sold out" : option.name, isOn: Binding(
                                get: { !option.isSoldOut },
                                set: { onStock($0, .init(groupId: group.id, optionId: option.id)) }
                            ))
                        }
                    }
                }
            } label: {
                HStack(spacing: Spacing.s1) {
                    Text(gone.isEmpty ? "One option sold out?" : "Sold out: \(gone.joined(separator: ", "))")
                        .scaledFont(12, weight: .semibold)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Icon(.chevronDown, size: 12, strokeWidth: 2.2, color: gone.isEmpty ? Theme.Color.business : Theme.Color.error)
                }
                .foregroundStyle(gone.isEmpty ? Theme.Color.business : Theme.Color.error)
                .frame(minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .pointerHighlight()
            }
            .disabled(isBusy)
            .accessibilityHint("Mark one option of \(name) sold out or back")
            .accessibilityIdentifier("businessCatalog.optionStock.\(itemId)")
        }
    }
}
