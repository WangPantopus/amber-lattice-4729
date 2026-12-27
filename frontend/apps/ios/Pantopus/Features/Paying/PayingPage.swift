//
//  PayingPage.swift
//  Pantopus
//
//  The page of a checkout: a business's payment link, its counter. A phone has one column: what is bought, what it
//  comes to, Pay. On a big screen (an iPad window, the open iPhone Duo held sideways) what is bought stands on the left
//  and what it comes to on the right, with Pay at its end, each on its own side of the Duo's fold: nobody pays out of
//  sight of what it is for.
//

import SwiftUI

@MainActor
struct PayingPage<Content: View>: View {
    /// What is shown has two sides (`PayingSides`), which take the window's width where both fit. A receipt or a sign
    /// is one column.
    let hasTwoSides: Bool
    /// Told how tall what is shown is, for a card sized to it (`quoteCardHeight(_:)`).
    var contentHeight: Binding<CGFloat>?
    @ViewBuilder let content: () -> Content

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.sheetIsFittedCard) private var isFittedCard
    /// The page's width, measured outside the reading column: what the page asks of the column never changes it.
    @State private var width: CGFloat = 0
    @State private var measured: Measured?

    /// What `contentHeight` was measured in: another width or another kind of page starts it again.
    private struct Measured: Equatable {
        let width: CGFloat
        let hasTwoSides: Bool
        /// The page's width changes a moment before its columns do.
        let isBeside: Bool
        /// A sheet as tall as its window becomes a card where the window is made wide.
        let isFittedCard: Bool
    }

    var body: some View {
        let mayBeside = hasTwoSides && WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        let isBeside = hasTwoSides && WideLayout.splits(width: width, dynamicTypeSize: dynamicTypeSize)
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) { content() }
                .frame(maxWidth: widest(isBeside: isBeside), alignment: .leading)
                .frame(maxWidth: .infinity)
                .wideColumnsMargins(Spacing.s4)
                .padding(.vertical, Spacing.s4)
                .onGeometryChange(for: CGSize.self) { $0.size } action: { tell($0, isBeside: isBeside) }
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.Color.appBg)
        // One column of fields and buttons keeps beside the half-folded Duo's fold; two have a side of it each.
        .background { if !isBeside { Color.clear.readableColumnBesideFold() } }
        .readableColumnWidens(from: mayBeside ? WideLayout.minimumScreenWidth : .infinity)
        // Inside the navigation stack, where it reaches the page (padding outside a stack doesn't). Close stays in the
        // corner.
        .readableColumn()
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    /// Two sides keep each price near its words in a very wide window. One column is as wide as its buttons may be, so
    /// everything in it lines up. Phones, and the largest text, take the width there is.
    private func widest(isBeside: Bool) -> CGFloat {
        guard WideLayout.isBigScreen, !dynamicTypeSize.isAccessibilitySize else { return .infinity }
        return isBeside ? 1080 : 560
    }

    /// The tallest it has been: an amount being typed takes the total away and brings it back with every key, and a
    /// card sized to what is shown would jump with it.
    private func tell(_ shown: CGSize, isBeside: Bool) {
        guard let contentHeight else { return }
        let now = Measured(width: shown.width, hasTwoSides: hasTwoSides, isBeside: isBeside, isFittedCard: isFittedCard)
        contentHeight.wrappedValue = measured == now ? max(contentHeight.wrappedValue, shown.height) : shown.height
        measured = now
    }
}

/// A checkout's two sides: what is bought, and what it comes to with Pay at its end. One column in that order where two
/// don't fit.
@MainActor
struct PayingSides<Bought: View, Due: View>: View {
    @ViewBuilder let bought: () -> Bought
    @ViewBuilder let due: () -> Due

    var body: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s4) { bought() }
                .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s4) { due() }
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
        }
    }
}

/// One side of a checkout still being read, as gray blocks this tall: `alone` in one column, `beside` with the other side
/// next to it.
@MainActor
struct PayingBlocks: View {
    var alone: [CGFloat] = []
    let beside: [CGFloat]
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        ForEach(Array((isBeside ? beside : alone).enumerated()), id: \.offset) { _, height in
            Shimmer(height: height, cornerRadius: Radii.lg)
        }
    }
}

/// A line about a payment, among what the page shows.
@MainActor
struct PayingNotice: View {
    let icon: PantopusIcon
    let text: String
    let ink: Color

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(icon, size: 16, color: ink)
            Text(text)
                .font(.system(size: 13))
                .foregroundStyle(ink)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}

/// The one thing a page has to say about a payment (it can't be opened, it is still being checked), over what can be done
/// about it. A phone has the line and the button at the top of the page; on a big screen they are a card in the middle of
/// it.
@MainActor
struct PayingSign<Action: View>: View {
    let icon: PantopusIcon
    let text: String
    let ink: Color
    var identifier = ""
    /// In a sheet, which is a card itself.
    var isInSheet = false
    @ViewBuilder let action: () -> Action
    @Environment(\.sheetIsFittedCard) private var isFittedCard
    /// What shows of the page at once, in a sheet as tall as its window.
    @State private var pageHeight: CGFloat = 0

    /// The room in the shortest card a sheet is on an iPad (`quoteCardHeight(_:)`), under its bar and inside the page's
    /// margins: the sign stands in the middle of it.
    private static var cardHeight: CGFloat {
        272
    }

    /// The page's own margins above and below the sign (`PayingPage`).
    private static var pageInsets: CGFloat {
        2 * Spacing.s4
    }

    /// The room the sign stands in the middle of, in a sheet on a big screen: the card's, or the sheet's own where it is as
    /// tall as its window (the open Duo, a narrow iPad window). A card follows what it shows, so it isn't measured.
    private var roomInSheet: CGFloat {
        guard WideLayout.isBigScreen else { return 0 }
        return isFittedCard ? Self.cardHeight : max(0, pageHeight - Self.pageInsets)
    }

    var body: some View {
        // A sheet stays one for as long as it is open, so this never changes under the sign.
        if isInSheet {
            sign
                .centeredClearOfFold(minHeight: roomInSheet)
                .background {
                    Color.clear
                        .containerRelativeFrame(.vertical)
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { pageHeight = $0 }
                        .accessibilityHidden(true)
                }
        } else {
            sign.shortPageCard(padding: Spacing.s5, pageInsets: Self.pageInsets)
        }
    }

    private var sign: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            words
                .accessibilityIdentifier(identifier)
            action()
        }
    }

    @ViewBuilder private var words: some View {
        if WideLayout.isBigScreen {
            VStack(spacing: Spacing.s3) {
                Icon(icon, size: 40, color: ink)
                Text(text)
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .combine)
        } else {
            PayingNotice(icon: icon, text: text, ink: ink)
        }
    }
}
