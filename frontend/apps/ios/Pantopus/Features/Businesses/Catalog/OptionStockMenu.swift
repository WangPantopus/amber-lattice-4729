//
//  OptionStockMenu.swift
//  Pantopus
//
//  One size or extra sold out while the rest of the item is still for sale: a line that says which, and a menu with a tap for each.
//  Where each size has its own count, one that ran out asks how many there are before it is for sale again.
//

import SwiftUI

@MainActor
struct OptionStockMenu: View {
    let itemId: String
    let name: String
    let groups: [StorefrontModifierGroupDTO]
    /// Where each size is counted: what is left of each.
    var counts: CatalogOptionCounts?
    let isBusy: Bool
    /// Counts up each time the first size that ran out is to be asked for: the whole item's switch, tapped by someone who
    /// may not change items. (A menu can't be opened from code, so the question comes by itself.)
    var askFirstOut = 0
    /// How many of a size that ran out there are now: the number typed, and the one it showed.
    var onCount: @MainActor (Int, Int, CatalogItemStockBody.Option) -> Void = { _, _, _ in }
    let onStock: @MainActor (Bool, CatalogItemStockBody.Option) -> Void

    private struct Asked {
        let name: String
        let option: CatalogItemStockBody.Option
        let seen: Int
    }

    @State private var asking: Asked?
    @State private var typed = ""

    /// Sold out by the shop's mark, or because none is left of it.
    private func isOut(_ group: StorefrontModifierGroupDTO, _ option: StorefrontModifierGroupDTO.Option) -> Bool {
        counts?.size(group.id, option.id)?.soldOut ?? option.isSoldOut
    }

    private var gone: [String] {
        groups.flatMap { group in group.options.filter { isOut(group, $0) }.map(\.name) }
    }

    var body: some View {
        if groups.contains(where: { !$0.options.isEmpty }) {
            Menu {
                ForEach(groups) { group in
                    // Ticked is in stock.
                    Section("\(group.name) in stock") {
                        ForEach(group.options) { option in
                            Toggle(isOut(group, option) ? "\(option.name) \u{00B7} sold out" : option.name, isOn: Binding(
                                get: { !isOut(group, option) },
                                set: { set(option, of: group, inStock: $0) }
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
            .onChange(of: askFirstOut) { _, _ in askFirstSizeOut() }
            .accessibilityHint("Mark one option of \(name) sold out or back")
            .accessibilityIdentifier("businessCatalog.optionStock.\(itemId)")
            .alert(
                "How many \(asking?.name ?? "") do you have?",
                isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }),
                presenting: asking
            ) { asked in
                TextField("How many", text: $typed)
                    .keyboardType(.numberPad)
                    .accessibilityIdentifier("businessCatalog.optionStock.count")
                Button("Save") {
                    guard let count = Int(typed), (0...CatalogSizesDraft.most).contains(count) else { return }
                    onCount(count, asked.seen, asked.option)
                }
                Button("Cancel", role: .cancel) {}
            }
        }
    }

    private func askFirstSizeOut() {
        guard let counts, let size = counts.options.first(where: { $0.left == 0 }),
              let group = groups.first(where: { $0.id == counts.groupId }),
              let option = group.options.first(where: { $0.id == size.optionId }) else { return }
        set(option, of: group, inStock: true)
    }

    private func set(_ option: StorefrontModifierGroupDTO.Option, of group: StorefrontModifierGroupDTO, inStock: Bool) {
        let chosen = CatalogItemStockBody.Option(groupId: group.id, optionId: option.id)
        if inStock, let size = counts?.size(group.id, option.id), size.left == 0 {
            typed = ""
            asking = Asked(name: option.name, option: chosen, seen: size.left)
        } else {
            onStock(inStock, chosen)
        }
    }
}
