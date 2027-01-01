//
//  DealTopBar.swift
//  Pantopus
//
//  The bar over a deal's page and Compare bids: Back, the title beside it, and at its end a count or a quiet button. The
//  bar of "Taken care of", which these pages belong to.
//

import SwiftUI

struct DealTopBar<Trailing: View>: View {
    let title: String
    /// Beside its list a page has no Back.
    let onBack: @MainActor () -> Void
    @ViewBuilder var trailing: Trailing
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.isOpenedBesideList) private var isBeside

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s1))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 0))
        layout {
            if !isBeside { back }
            HStack(alignment: .center, spacing: Spacing.s2) {
                Text(title)
                    .scaledFont(22, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)
                trailing
            }
            .padding(.leading, isBeside || typeSize.isAccessibilitySize ? Spacing.s4 : 0)
            .padding(.trailing, Spacing.s4)
        }
        .padding(.vertical, Spacing.s2)
        .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .background(Theme.Color.appBg)
        .topBarSpansWindow()
    }

    private var back: some View {
        Button(action: onBack) {
            Icon(.chevronLeft, size: 24, strokeWidth: 2.2, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Back")
        .accessibilityIdentifier("deal.back")
    }
}

extension DealTopBar where Trailing == EmptyView {
    init(title: String, onBack: @escaping @MainActor () -> Void) {
        self.init(title: title, onBack: onBack) { EmptyView() }
    }
}
