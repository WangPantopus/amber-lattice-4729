//
//  SchedulingLivePreviewLoading.swift
//  Pantopus
//
//  The loading frame of a form that shows what is being made beside its fields on a big screen
//  (`FormShell.livePreview(_:)`): the same two columns, so the fields keep their place when the form arrives.
//

import SwiftUI

/// `fields` with a card's shimmer in the preview's column where the form will show its preview; on phones and in narrow
/// windows `fields` alone.
struct SchedulingLivePreviewLoading<Fields: View>: View {
    @ViewBuilder let fields: () -> Fields
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    /// The form's own rule for its preview.
    private var isAllowed: Bool {
        WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
    }

    var body: some View {
        let layout = WizardWideLayout(width: isAllowed ? width : 0, hinge: hinge, hasRail: false, hasPreview: true)
        HStack(spacing: Spacing.s0) {
            fields()
                .frame(width: layout.preview > 0 ? layout.step : nil)
                .frame(maxWidth: .infinity)
            if layout.preview > 0 {
                LivePreviewColumn(layout: layout, identifier: "scheduling.livePreview.loading") {
                    AnyView(Shimmer(height: 280, cornerRadius: Radii.xl).padding(.top, Spacing.s8))
                }
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        .readableColumnWidens(from: isAllowed ? WizardWideLayout.minimumScreenWidth : .infinity)
    }
}
