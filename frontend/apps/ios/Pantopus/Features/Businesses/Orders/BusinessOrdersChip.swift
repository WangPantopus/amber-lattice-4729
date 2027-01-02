//
//  BusinessOrdersChip.swift
//  Pantopus
//
//  One of the order queue's status chips (New 3 · In progress · Ready 1 …), and on a big screen's board the Now and
//  Completed chips: the business's violet when chosen, with the count in a small pill.
//

import SwiftUI

struct BusinessOrdersChip: View {
    let title: String
    let number: Int
    /// After the count: " · 1 in a car".
    var note = ""
    let isOn: Bool
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                Text(title)
                    .scaledFont(13.5, weight: .semibold)
                if number > 0 {
                    Text("\(number)")
                        .scaledFont(12, weight: .bold)
                        .monospacedDigit()
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1)
                        .background(
                            Capsule().fill(isOn ? Theme.Color.appTextInverse.opacity(0.22) : Theme.Color.businessBg)
                        )
                }
                if !note.isEmpty {
                    Text(note)
                        .scaledFont(13.5, weight: .semibold)
                }
            }
            // "Now 447" stays on one line: the row scrolls, or the bar below takes it.
            .lineLimit(1)
            .fixedSize(horizontal: true, vertical: false)
            .foregroundStyle(isOn ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 36)
            .background(Capsule().fill(isOn ? Theme.Color.businessSolid : Theme.Color.appSurface))
            .overlay(Capsule().stroke(isOn ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
            .pointerLift(cornerRadius: Radii.pill)
            .hitArea(vertical: 4)
        }
        .buttonStyle(.plain)
        .accessibilityLabel((number > 0 ? "\(title), \(number)" : title) + note)
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier(identifier)
    }
}

extension BusinessOrdersChip {
    /// One status of the queue, with how many are in it.
    init(_ title: String, of tab: BusinessOrdersTab, in viewModel: BusinessOrdersViewModel) {
        self.init(
            title: title,
            number: viewModel.count(tab) ?? 0,
            note: viewModel.inCarWords(tab),
            isOn: viewModel.tab == tab,
            identifier: "businessOrders.tab.\(tab.rawValue)"
        ) { viewModel.tab = tab }
    }
}
