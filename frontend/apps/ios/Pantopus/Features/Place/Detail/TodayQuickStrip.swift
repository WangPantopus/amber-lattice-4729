//
//  TodayQuickStrip.swift
//  Pantopus
//
//  The four pills under the house on Today's At home (Navigation & UX Simplification, founder 2026-12-20, spec 2.1):
//  ✨ Ask Pantopus · 🛍 Order & Book · 💳 Pay · ➕ Post, so asking, buying, paying and posting are above the fold. It
//  adds a line; no card moves or goes (Ask Pantopus about today stays at the end of the page). All four show at once
//  from a 375 pt wide phone and on the closed Duo: the pills sit closer until they fit, and scroll sideways only where
//  they can't (larger text).
//

import SwiftUI

struct TodayQuickStrip: View {
    let onAsk: () -> Void
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    @Environment(\.placeColumnsSplit) private var twoColumns
    @Environment(\.colorScheme) private var colorScheme

    /// How close the pills sit.
    private struct Fit {
        let text: CGFloat
        let icon: CGFloat
        /// Between a pill's icon and its words.
        let inner: CGFloat
        /// Before the icon and after the words.
        let side: CGFloat
        /// Between two pills.
        let gap: CGFloat

        /// A wide window, and the row that scrolls.
        static let roomy = Fit(text: 13.5, icon: 15, inner: 6, side: Spacing.s3, gap: Spacing.s2)
        /// A large phone (430 pt).
        static let snug = Fit(text: 13.5, icon: 15, inner: 5, side: 8.5, gap: 6)
        /// A phone from 390 pt.
        static let close = Fit(text: 12.5, icon: 13, inner: Spacing.s1, side: 7, gap: 5)
        /// The closed Duo, whose clock stands beside the row, and a phone of 375 pt.
        static let closest = Fit(text: 12.5, icon: 12, inner: Spacing.s1, side: 6.5, gap: Spacing.s1)
    }

    var body: some View {
        ViewThatFits(in: .horizontal) {
            row
            spread(.snug)
            spread(.close)
            spread(.closest)
            if twoColumns || WideLayout.isBigScreen {
                // Beside another column, Ask or the side menu the row can't run on to the screen's edge: two rows of two.
                VStack(spacing: 2) {
                    HStack(spacing: Fit.roomy.gap) {
                        ask(.roomy, fills: true)
                        order(.roomy, fills: true)
                    }
                    HStack(spacing: Fit.roomy.gap) {
                        pay(.roomy, fills: true)
                        post(.roomy, fills: true)
                    }
                }
                // The largest text sizes: a row that scrolls inside its column, no word cut.
                ScrollView(.horizontal, showsIndicators: false) { row }
            } else {
                ScrollView(.horizontal, showsIndicators: false) { row }
                    .scrollClipDisabled()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, Spacing.s3)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("today.quickStrip")
    }

    /// The four pills as wide as they like.
    private var row: some View {
        HStack(spacing: Fit.roomy.gap) {
            ask(.roomy)
            order(.roomy)
            pay(.roomy)
            post(.roomy)
        }
    }

    /// The four pills from edge to edge, what is left over shared between them.
    private func spread(_ fit: Fit) -> some View {
        HStack(spacing: Spacing.s0) {
            ask(fit)
            Spacer(minLength: fit.gap)
            order(fit)
            Spacer(minLength: fit.gap)
            pay(fit)
            Spacer(minLength: fit.gap)
            post(fit)
        }
    }

    private func ask(_ fit: Fit, fills: Bool = false) -> some View {
        pill(title: "Ask Pantopus", fit: fit, magic: true, fills: fills, identifier: "today.quick.ask", action: onAsk) {
            AskPantopusGlyph(size: fit.icon)
        }
    }

    private func order(_ fit: Fit, fills: Bool = false) -> some View {
        pill(title: "Order & Book", fit: fit, fills: fills, identifier: "today.quick.order") { rootTabs?.openOrderBookShop() } icon: {
            Icon(.shoppingBag, size: fit.icon, strokeWidth: 2.2, color: Theme.Color.primaryInk)
        }
    }

    private func pay(_ fit: Fit, fills: Bool = false) -> some View {
        pill(title: "Pay", fit: fit, fills: fills, identifier: "today.quick.pay") { rootTabs?.openPayAndWallet() } icon: {
            Icon(.creditCard, size: fit.icon, strokeWidth: 2.2, color: Theme.Color.primaryInk)
        }
    }

    private func post(_ fit: Fit, fills: Bool = false) -> some View {
        pill(title: "Post", fit: fit, fills: fills, identifier: "today.quick.post") { rootTabs?.showsCreateSheet = true } icon: {
            Icon(.plusCircle, size: fit.icon, strokeWidth: 2.2, color: Theme.Color.primaryInk)
        }
    }

    private func pill(
        title: String,
        fit: Fit,
        magic: Bool = false,
        fills: Bool = false,
        identifier: String,
        action: @escaping () -> Void,
        @ViewBuilder icon: () -> some View
    ) -> some View {
        Button(action: action) {
            HStack(spacing: fit.inner) {
                icon()
                Text(title)
                    .scaledFont(fit.text, weight: .semibold)
                    // On its dark tint the violet is too dim to read: the words are the page's own there.
                    .foregroundStyle(magic && colorScheme == .light ? Theme.Color.magic : Theme.Color.appText)
                    .lineLimit(1)
                    .fixedSize()
            }
            .padding(.horizontal, fit.side)
            .frame(maxWidth: fills ? .infinity : nil, minHeight: 38)
            .background(magic ? Theme.Color.magicBg : Theme.Color.appSurface, in: Capsule())
            .overlay(Capsule().stroke(magic ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
            .pointerLift(cornerRadius: Radii.pill)
            // 44 pt to tap, 38 pt to see.
            .padding(.vertical, 3)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}
