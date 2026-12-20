//
//  TodayQuickStrip.swift
//  Pantopus
//
//  The four pills under the house on Today's At home (Navigation & UX Simplification, founder 2026-12-20, spec 2.1):
//  ✨ Ask Pantopus · 🛍 Order & Book · 💳 Pay · ➕ Post, so asking, buying, paying and posting are above the fold. It
//  adds a line; no card moves or goes (Ask Pantopus about today stays at the end of the page).
//

import SwiftUI

struct TodayQuickStrip: View {
    let onAsk: () -> Void
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                pill(title: "Ask Pantopus", magic: true, identifier: "today.quick.ask", action: onAsk) {
                    AskPantopusGlyph(size: 15)
                }
                pill(title: "Order & Book", identifier: "today.quick.order") { rootTabs?.openOrderBookShop() } icon: {
                    Icon(.shoppingBag, size: 15, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                }
                pill(title: "Pay", identifier: "today.quick.pay") { rootTabs?.openPayAndWallet() } icon: {
                    Icon(.creditCard, size: 15, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                }
                pill(title: "Post", identifier: "today.quick.post") { rootTabs?.showsCreateSheet = true } icon: {
                    Icon(.plusCircle, size: 15, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                }
            }
            .padding(.vertical, 2)
        }
        .scrollClipDisabled()
        .padding(.top, Spacing.s3)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("today.quickStrip")
    }

    private func pill(
        title: String,
        magic: Bool = false,
        identifier: String,
        action: @escaping () -> Void,
        @ViewBuilder icon: () -> some View
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                icon()
                Text(title)
                    .scaledFont(13.5, weight: .semibold)
                    .foregroundStyle(magic ? Theme.Color.magic : Theme.Color.appText)
                    .lineLimit(1)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 38)
            .background(magic ? Theme.Color.magicBg : Theme.Color.appSurface, in: Capsule())
            .overlay(Capsule().stroke(magic ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}
