//
//  FindItemButton.swift
//  Pantopus
//
//  "Find it for me", beside "Save this search" in the Marketplace: the same words, looked for until one fits. They are handed over in
//  memory, never in an address.
//

import SwiftUI

struct FindItemButton: View {
    let search: ItemSearch?
    @State private var finding: FindItemStart?

    var body: some View {
        if ItemDealsFlags.shared.isOn {
            Button {
                finding = FindItemStart(query: search.flatMap { $0.words.isEmpty ? nil : $0.words }, category: search?.filters.category)
            } label: {
                HStack(spacing: 6) {
                    Icon(.sparkles, size: 14, color: Theme.Color.primaryInk)
                    Text("Find it for me")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                }
                .padding(.horizontal, 14)
                .frame(minHeight: 32)
                .background(Theme.Color.appSurface)
                .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
                .clipShape(Capsule())
                .pointerLift(cornerRadius: Radii.pill)
                .hitArea(horizontal: 0, vertical: 6)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("marketplace.findItem")
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s2)
            .navigationDestination(item: $finding) { start in
                FindItemScreen(start: start) { finding = nil }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
                    .pushedPage(start)
            }
        }
    }
}
