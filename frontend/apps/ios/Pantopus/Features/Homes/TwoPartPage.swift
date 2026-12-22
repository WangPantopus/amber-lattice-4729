//
//  TwoPartPage.swift
//  Pantopus
//
//  A short page open beside its list on a big screen (an access code, a guest pass): what it is about, and past it what
//  goes with it. The two stand side by side from the width that holds a third column beside the list
//  (`ListBesideDetailWidth.minimumDetailWithPanel`), and one under the other, a card wide, in a narrower pane. One tree
//  for both, so what is shown and scrolled to stays when the window is turned or resized.
//

import SwiftUI

struct TwoPartPage<Lead: View, Rest: View>: View {
    /// False keeps one column at any width: there is nothing to put past the first part.
    var isOn = true
    @ViewBuilder let lead: () -> Lead
    @ViewBuilder let rest: () -> Rest

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The pane's width.
    @State private var width: CGFloat = 0

    var body: some View {
        let splits = isOn && WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
            && width >= ListBesideDetailWidth.minimumDetailWithPanel
        let layout = splits
            ? AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s6))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s5))
        ScrollView {
            layout {
                VStack(alignment: .leading, spacing: Spacing.s5) { lead() }
                    .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: Spacing.s5) { rest() }
                    .frame(maxWidth: splits ? 360 : .infinity, alignment: .leading)
            }
            .padding(Spacing.s5)
            .frame(maxWidth: splits ? 1040 : 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .background(Theme.Color.appBg)
    }
}
