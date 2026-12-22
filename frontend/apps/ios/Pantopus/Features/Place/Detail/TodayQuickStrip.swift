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
    @Environment(\.placeColumnsSplit) private var twoColumns

    var body: some View {
        Group {
            if twoColumns || WideLayout.isBigScreen {
                // Beside another column, Ask or the side menu the row can't run on to the screen's edge: two rows of
                // two where four don't fit.
                ViewThatFits(in: .horizontal) {
                    row
                    VStack(spacing: Spacing.s2) {
                        HStack(spacing: Spacing.s2) {
                            ask(fills: true)
                            orderAndBook(fills: true)
                        }
                        HStack(spacing: Spacing.s2) {
                            pay(fills: true)
                            post(fills: true)
                        }
                    }
                    // The largest text sizes: a row that scrolls inside its column, no word cut.
                    ScrollView(.horizontal, showsIndicators: false) { row }
                }
                .padding(.vertical, 2)
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    row.padding(.vertical, 2)
                }
                .scrollClipDisabled()
            }
        }
        .padding(.top, Spacing.s3)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("today.quickStrip")
    }

    private var row: some View {
        HStack(spacing: Spacing.s2) {
            ask()
            orderAndBook()
            pay()
            post()
        }
    }

    private func ask(fills: Bool = false) -> some View {
        pill(title: "Ask Pantopus", magic: true, fills: fills, identifier: "today.quick.ask", action: onAsk) {
            AskPantopusGlyph(size: 15)
        }
    }

    private func orderAndBook(fills: Bool = false) -> some View {
        pill(title: "Order & Book", fills: fills, identifier: "today.quick.order") { rootTabs?.openOrderBookShop() } icon: {
            Icon(.shoppingBag, size: 15, strokeWidth: 2.2, color: Theme.Color.primaryInk)
        }
    }

    private func pay(fills: Bool = false) -> some View {
        pill(title: "Pay", fills: fills, identifier: "today.quick.pay") { rootTabs?.openPayAndWallet() } icon: {
            Icon(.creditCard, size: 15, strokeWidth: 2.2, color: Theme.Color.primaryInk)
        }
    }

    private func post(fills: Bool = false) -> some View {
        pill(title: "Post", fills: fills, identifier: "today.quick.post") { rootTabs?.showsCreateSheet = true } icon: {
            Icon(.plusCircle, size: 15, strokeWidth: 2.2, color: Theme.Color.primaryInk)
        }
    }

    private func pill(
        title: String,
        magic: Bool = false,
        fills: Bool = false,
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
            .frame(maxWidth: fills ? .infinity : nil, minHeight: 38)
            .background(magic ? Theme.Color.magicBg : Theme.Color.appSurface, in: Capsule())
            .overlay(Capsule().stroke(magic ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}
