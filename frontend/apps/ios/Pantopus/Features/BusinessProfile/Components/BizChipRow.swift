//
//  BizChipRow.swift
//  Pantopus
//
//  A row of chips or pills on a business's page. A phone's scrolls sideways; a big screen's goes on to more lines, so
//  none is out of sight.
//

import SwiftUI

@MainActor
struct BizChipRow<Chips: View>: View {
    var spacing: CGFloat = 6
    @ViewBuilder let chips: () -> Chips

    var body: some View {
        if WideLayout.isBigScreen {
            ClaimChipFlow(spacing: spacing) { chips() }
                .accessibilityElement(children: .contain)
        } else {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: spacing) { chips() }
            }
        }
    }
}
