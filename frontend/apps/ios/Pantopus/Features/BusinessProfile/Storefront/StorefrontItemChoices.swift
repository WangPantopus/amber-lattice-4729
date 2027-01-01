//
//  StorefrontItemChoices.swift
//  Pantopus
//
//  One group of an item's choices ("Size"), in its sheet: what it asks, and a row for each choice with what it adds.
//

import SwiftUI

@MainActor
struct StorefrontItemChoices: View {
    let group: StorefrontModifierGroupDTO
    @Binding var picked: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Text(group.name)
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text(hint)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            ForEach(group.options) { option in
                let on = picked.contains(option.id)
                Button { toggle(option) } label: {
                    HStack(spacing: Spacing.s3) {
                        Icon(on ? .checkCircle : .circle, size: 18, color: on ? Theme.Color.business : Theme.Color.appTextMuted)
                        Text(option.name)
                            .scaledFont(14, weight: on ? .semibold : .regular)
                            .foregroundStyle(Theme.Color.appText)
                            .multilineTextAlignment(.leading)
                        Spacer(minLength: Spacing.s2)
                        if option.isSoldOut {
                            Text("Sold out")
                                .scaledFont(13)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        } else if option.priceDeltaCents != 0 {
                            Text("+\(BusinessMoneyFormat.money(option.priceDeltaCents))")
                                .scaledFont(13)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 46)
                    .background(
                        on ? Theme.Color.businessBg : Theme.Color.appSurface,
                        in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .stroke(on ? Theme.Color.business : Theme.Color.appBorder, lineWidth: 1)
                    )
                    .pointerCardHover()
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(option.isSoldOut)
                .opacity(option.isSoldOut ? 0.55 : 1)
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier("storefront.option.\(option.id)")
            }
        }
    }

    private var hint: String {
        let most = group.maxSelect > 1 ? "up to \(min(group.maxSelect, group.options.count))" : nil
        return [group.required ? "Required" : "Optional", most].compactMap { $0 }.joined(separator: ", ")
    }

    private func toggle(_ option: StorefrontModifierGroupDTO.Option) {
        if let index = picked.firstIndex(of: option.id) {
            // The one answer to a needed choice is changed by picking another.
            if group.required, picked.count == 1 { return }
            picked.remove(at: index)
        } else if group.maxSelect == 1 {
            picked = [option.id]
        } else if picked.count < group.maxSelect {
            picked.append(option.id)
        }
    }
}
