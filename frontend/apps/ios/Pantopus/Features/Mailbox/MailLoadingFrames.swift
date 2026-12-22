//
//  MailLoadingFrames.swift
//  Pantopus
//
//  The gray cards of a Mail page that is still loading, laid out as the page that takes their place: two columns where
//  it has two, a grid where its cards lie in one. Phones keep the one column they had, card for card.
//

import SwiftUI

/// A page of sections in `WideColumns`: the cards of its first column, then those of its second.
struct MailLoadingColumns<Leading: View, Trailing: View>: View {
    var spacing: CGFloat = Spacing.s4
    @ViewBuilder let leading: () -> Leading
    @ViewBuilder let trailing: () -> Trailing

    var body: some View {
        if WideLayout.mayBeBigScreen {
            WideColumns {
                VStack(alignment: .leading, spacing: spacing) {
                    leading()
                }
                .placeColumn(.leading, order: 0)
                VStack(alignment: .leading, spacing: spacing) {
                    trailing()
                }
                .padding(.top, spacing)
                .placeColumn(.trailing, order: 1, trimsTop: spacing)
            }
        } else {
            VStack(alignment: .leading, spacing: spacing) {
                leading()
                trailing()
            }
        }
    }
}

/// A page of phone-wide cards: as many across as the loaded ones, and twice as many as on a phone, whose number is
/// `count`.
struct MailLoadingGrid<Card: View>: View {
    let count: Int
    var minimum: CGFloat = 340
    var spacing: CGFloat = Spacing.s3
    @ViewBuilder let card: () -> Card

    var body: some View {
        if WideLayout.mayBeBigScreen {
            LazyVGrid(
                columns: WideLayout.gridColumns(phone: 1, minimum: minimum, spacing: spacing, alignment: .top),
                spacing: spacing
            ) {
                cards(WideLayout.isBigScreen ? 2 * count : count)
            }
        } else {
            VStack(spacing: spacing) {
                cards(count)
            }
        }
    }

    private func cards(_ count: Int) -> some View {
        ForEach(0..<count, id: \.self) { _ in
            card()
        }
    }
}
