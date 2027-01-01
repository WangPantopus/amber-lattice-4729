//
//  PlanFormBesidePreview.swift
//  Pantopus
//
//  The composer's form steps on a big screen (the big screens build, founder
//  2026-12-20): what the host fills in on the left, the plan as others will
//  see it on the right, following what is typed, to the window's edge. The
//  step's button is under the form, as in the app's other forms with a preview
//  (`FormShell`). On the open iPhone Duo each has its own side of the fold. On
//  a phone, in a narrow window and at the accessibility text sizes the form is
//  alone, and Preview shows the plan.
//

import SwiftUI

struct PlanFormBesidePreview<Form: View, Footer: View>: View {
    let model: PlanComposerModel
    /// The deal being made (the deal step): what guests will read of it, over the preview.
    var deal: PlanDealDraft?
    @ViewBuilder let form: () -> Form
    /// What stays under the form while it scrolls: the step's button. Its bar runs across the window.
    @ViewBuilder let footer: () -> Footer
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let split = PlanFormPreviewSplit(width: width, hinge: hinge, typeSize: typeSize)
        VStack(spacing: 0) {
            HStack(alignment: .top, spacing: 0) {
                // In the middle of the room the preview leaves it.
                form()
                    .environment(\.planPreviewIsBeside, split != nil)
                    .frame(maxWidth: split?.form ?? .infinity)
                    .frame(maxWidth: .infinity)
                if let split {
                    PlanDetailsPreviewColumn(model: model, deal: deal, foldRoom: split.foldRoom)
                        .frame(width: split.preview)
                }
            }
            .frame(maxHeight: .infinity)
            footer()
                .padding(.trailing, split?.preview ?? 0)
                .background(Theme.Color.appSurface)
                .overlay(alignment: .top) { Divider().overlay(Theme.Color.appBorder) }
        }
        .frame(minWidth: 0, maxWidth: .infinity, maxHeight: .infinity)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        // From the width where the two fit, the reading column leaves the step the window.
        .readableColumnWidens(
            from: WideLayout.isBigScreen && !typeSize.isAccessibilitySize ? WizardWideLayout.minimumScreenWidth : .infinity
        )
    }
}

private struct PlanPreviewIsBesideKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// The form has the plan's preview beside it (`PlanFormBesidePreview`), so what the preview shows isn't in the form too.
    var planPreviewIsBeside: Bool {
        get { self[PlanPreviewIsBesideKey.self] }
        set { self[PlanPreviewIsBesideKey.self] = newValue }
    }
}

/// How wide the form and the preview beside it are; nil where only the form fits.
@MainActor
private struct PlanFormPreviewSplit {
    let form: CGFloat
    let preview: CGFloat
    /// The part of the preview's side that lies beside the fold: nothing is drawn there.
    var foldRoom: CGFloat = 0

    init?(width: CGFloat, hinge: PlaceHinge?, typeSize: DynamicTypeSize) {
        // From the width where the app's other forms have their preview beside them (`FormShell`).
        guard WideLayout.isBigScreen, !typeSize.isAccessibilitySize, width >= WizardWideLayout.minimumScreenWidth else { return nil }
        let narrowest = WideLayout.minimumColumn
        if let hinge, hinge.minX >= narrowest, width - hinge.maxX >= narrowest {
            form = hinge.minX
            preview = width - hinge.minX
            foldRoom = hinge.maxX - hinge.minX
        } else {
            // A plan card as the list shows it, and a form as wide as text reads well. In the narrowest windows (under 702
            // pt) the preview gives a little of its width, so the form keeps a phone's, as the app's other forms do.
            let phoneForm: CGFloat = 359
            let least = max(WizardWideLayout.previewMinimumWidth, min(narrowest, width - phoneForm))
            preview = min(440, max(least, (width / 3).rounded()))
            form = min(660, width - preview)
        }
    }
}

/// The plan's preview beside a form: what others see and what people who are in also see (board H7's panel), or, for a
/// private plan, what the people the host invites see, as the Preview step shows it.
private struct PlanDetailsPreviewColumn: View {
    let model: PlanComposerModel
    let deal: PlanDealDraft?
    /// Kept clear at its leading edge, beside the Duo's fold.
    let foldRoom: CGFloat

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s6) {
                if let deal { PlanDealGuestsRead(draft: deal) }
                if model.isPrivate {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        Text.planOverline("What the people you invite see")
                        PlanPrivatePreviewCard(model: model)
                    }
                } else {
                    PlanPreviewPanel(model: model, dealTag: deal?.tag)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s6)
        }
        .padding(.leading, foldRoom)
        .background(Theme.Color.appSurfaceSunken)
        .overlay(alignment: .leading) { Divider().overlay(Theme.Color.appBorder) }
        // The area's name ("Near Camas") for the picked place, as the preview step reads it.
        .task(id: model.placePoint.map { "\($0.latitude),\($0.longitude)" }) { await model.loadPreviewArea() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planDetailsPreview")
    }
}
