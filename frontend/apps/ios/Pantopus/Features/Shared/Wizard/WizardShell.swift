//
//  WizardShell.swift
//  Pantopus
//
//  Generic wizard chrome: top bar (X/back + title + N/M readout), segmented
//  progress, scrolling content, and a sticky bottom CTA row with primary +
//  optional ghost. Owns the discard-confirm sheet.
//

import SwiftUI

/// Reusable wizard scaffold. Feature screens supply a `WizardModel` and a
/// content view; everything else (chrome, progress, CTA, close-confirm)
/// is handled here.
///
/// Pass `identity` to repaint the progress rail and the primary CTA in
/// a non-default pillar (`.home`, `.business`, `.warm`). Default is
/// `.personal` so legacy call sites render identically.
@MainActor
public struct WizardShell<Content: View>: View {
    private let model: any WizardModel
    private let identity: WizardIdentity
    private let content: Content
    private let scrollResetID: AnyHashable?

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var showsDiscard = false
    /// What the wizard shows beside its step on a big screen (`livePreview(_:)`), nil for none.
    private var preview: (@MainActor () -> AnyView)?
    private var previewContentWidth = WizardWideLayout.previewContentWidth
    /// What the wizard's main button shares (`mainButtonShares(item:items:)`), nil for none.
    private var share: WizardShare?
    private var stepMaxWidth = WizardWideLayout.stepReadingWidth
    /// The middle area's width and the Duo's fold across it, for the wide layout.
    @State private var areaWidth: CGFloat = 0
    @State private var hinge: PlaceHinge?

    public init(
        model: any WizardModel,
        identity: WizardIdentity = .personal,
        scrollResetID: AnyHashable? = nil,
        @ViewBuilder content: () -> Content
    ) {
        self.model = model
        self.identity = identity
        self.scrollResetID = scrollResetID
        self.content = content()
    }

    /// On a big screen wide enough, `preview` shows beside the step (what is being made, as it will look), and a wizard
    /// that names its steps (`WizardStepNaming`) lists them down the left. Phones, the closed Duo and narrow windows
    /// keep the step alone, as before. The preview is as wide as a card or a post in its column; a page that is read
    /// (a document) passes a larger `contentWidth`, or `.infinity` for the whole column.
    public func livePreview(contentWidth: CGFloat? = nil, _ preview: @escaping @MainActor () -> some View) -> Self {
        var copy = self
        if let contentWidth { copy.previewContentWidth = contentWidth }
        copy.preview = { AnyView(preview()) }
        return copy
    }

    /// The system share sheet a step's main button opens ("Share link"), while `item` is set: on an iPad it points at
    /// that button, on iPhones it is the sheet it always was (`systemShareSheet(item:)`). For a wizard's whole life, not
    /// only on the step that shares.
    func mainButtonShares<Item: Identifiable>(item: Binding<Item?>, items: @escaping @MainActor (Item) -> [Any]) -> Self {
        let isPresented = Binding<Bool>(
            get: { item.wrappedValue != nil },
            set: { if !$0 { item.wrappedValue = nil } }
        )
        var copy = self
        copy.share = WizardShare(isPresented: isPresented) { item.wrappedValue.map(items) ?? [] }
        return copy
    }

    /// How wide a step may get beside the steps' list with no preview: more than a reading column for a step of two sides
    /// (a form and its map). Counts from 1,000 points; elsewhere the step is as it was.
    func stepMaxWidth(_ width: CGFloat) -> Self {
        var copy = self
        copy.stepMaxWidth = width
        return copy
    }

    public var body: some View {
        let chrome = model.chrome
        return VStack(spacing: Spacing.s0) {
            WizardTopBar(
                title: chrome.title,
                leading: chrome.leading,
                progressLabel: chrome.progressLabel,
                onLeading: handleLeading
            )
            if chrome.showsProgressBar, let fraction = chrome.progressFraction {
                progressBar(fraction: fraction)
            }
            if preview == nil, stepNames == nil {
                stepScroll
            } else {
                wideArea
            }
            stickyCTA(chrome: chrome)
        }
        .background(Theme.Color.appBg)
        // Half folded like a book, a step with nothing beside it keeps to one page instead of running across the crease.
        .readableColumnBesideFoldWhereAlone()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("wizardShell")
        .wizardCloseConfirm(
            isPresented: $showsDiscard,
            onDiscard: { model.discardConfirmed() },
            // P6c — draft-capable wizards also offer "Save draft".
            onSaveDraft: (model as? any WizardDraftSaving).map { saver in
                { saver.saveDraftConfirmed() }
            }
        )
        // A wizard must not be swiped away once it holds input or is past step 1: its leading
        // control, with the discard confirm, is the way out. A sheet's swipe down and a pushed
        // wizard's swipe from the left edge both stay off.
        .interactiveDismissDisabled(chrome.dirty || chrome.leading == .back)
        .swipeBackDisabled(chrome.dirty || chrome.leading == .back)
        // From an iPad's keyboard: Escape is the X, its question included, and Command-Return the step's own button. Held,
        // it takes one step, never one nobody has seen; Escape waits while a step sends.
        .closesOnEscape(enabled: chrome.leading == .close && !chrome.isSubmitting, perform: handleLeading)
        .sendsOnCommandReturn(chrome.primaryCTALabel, enabled: chrome.primaryCTAEnabled, isSending: chrome.isSubmitting) {
            dismissKeyboard()
            model.primaryTapped()
        }
    }

    /// The step's own scrolling content.
    private var stepScroll: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                content
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s4)
            // Scroll views inside a step (chip rows) keep no bottom margin.
            .contentMargins(.bottom, Spacing.s0, for: .scrollContent)
        }
        // A scroll-content margin rather than padding, as in FormShell: a field taking focus then keeps its whole
        // box and a helper line clear of the sticky button or the keyboard, not just its bare text line.
        .contentMargins(.bottom, Spacing.s8, for: .scrollContent)
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.Color.appBg)
        .id(scrollResetID)
    }

    private var stepNames: [String]? {
        (model as? any WizardStepNaming)?.stepNames
    }

    /// The steps' names where this step is one of them: a step outside the count (a success screen, a recovery
    /// screen, a mode with fewer steps) shows the step alone, so the list never shows every step as not started.
    private var listedStepNames: [String]? {
        guard let stepNames else { return nil }
        let isListed = model.chrome.progressLabel.steps.map { $0.total == stepNames.count } ?? (uncountedStep != nil)
        return isListed ? stepNames : nil
    }

    private var uncountedStep: Int? {
        (model as? any WizardStepNaming)?.uncountedStep
    }

    /// Something may show beside the step: on a big screen, below the accessibility text sizes.
    private var wideAllowed: Bool {
        WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
    }

    /// What shows beside the step in the wide area now (the steps' list on the left, the preview on the right): none
    /// off a big screen and at the accessibility text sizes.
    private var wideLayout: WizardWideLayout {
        WizardWideLayout(
            width: wideAllowed ? areaWidth : 0,
            hinge: hinge,
            hasRail: listedStepNames != nil,
            hasPreview: preview != nil
        )
    }

    /// The step with the steps' list on its left and the preview on its right, each where the room allows. The step
    /// keeps its place among them, so what is typed stays when they come and go.
    private var wideArea: some View {
        let layout = wideLayout
        let showsRail = layout.rail > 0
        let showsPreview = layout.preview > 0
        return HStack(spacing: Spacing.s0) {
            if showsRail, let listedStepNames {
                WizardShellStepRail(
                    names: listedStepNames,
                    current: model.chrome.progressLabel.steps?.current ?? uncountedStep,
                    skipped: (model as? any WizardStepNaming)?.skippedSteps ?? [],
                    accent: identity.accent
                )
                .frame(width: layout.rail)
                Divider().background(Theme.Color.appBorderSubtle)
            }
            // Beside a preview the step takes its share; beside the steps' list alone it keeps a reading width,
            // centered in the room left. Elsewhere it takes the column, as every wizard's step does.
            stepScroll
                .environment(\.livePreviewIsShown, showsPreview)
                .frame(width: showsPreview ? layout.step : nil)
                .frame(maxWidth: showsRail && !showsPreview ? stepMaxWidth : nil)
                .frame(maxWidth: .infinity)
            if showsPreview, let preview {
                LivePreviewColumn(
                    layout: layout,
                    identifier: "wizardLivePreview",
                    contentWidth: previewContentWidth,
                    preview: preview
                )
            }
        }
        // Takes the room it is offered, not the room its parts add up to: they get their widths from this one, so measured
        // off them it could grow but never shrink, and turning an iPad upright left the wizard cut off on both sides.
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { areaWidth = $0 }
        .readsPlaceHinge($hinge)
        // The step and what is beside it take the screen's whole width, not the reading column's: from the width that
        // shows the preview, or for a wizard with only its steps' list, from the width that shows the list.
        .readableColumnWidens(from: widensFrom(allowed: wideAllowed))
    }

    /// The screen width from which the wizard takes the whole screen: where something will show beside the step.
    private func widensFrom(allowed: Bool) -> CGFloat {
        guard allowed else { return .infinity }
        if preview != nil { return WizardWideLayout.minimumScreenWidth }
        return listedStepNames == nil ? .infinity : WizardWideLayout.railScreenWidth
    }

    /// The room beside the step in the wide area (the steps' list on the left, the preview on the right), so the
    /// buttons and the hint at the bottom sit under the step. Zero on phones and wherever the step is alone.
    private var besideStep: (leading: CGFloat, trailing: CGFloat) {
        let layout = wideLayout
        return (
            layout.rail > 0 ? layout.rail + 1 : 0,
            layout.previewRoom
        )
    }

    @ViewBuilder
    private func progressBar(fraction: Double) -> some View {
        let segmentCount: Int = if let total = model.chrome.progressLabel.steps?.total {
            max(1, total)
        } else {
            1
        }
        let filled = Int((Double(segmentCount) * fraction).rounded())
        SegmentedProgressBar(
            currentStep: filled,
            totalSteps: segmentCount,
            fillColor: identity.accent
        )
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.appSurface)
        // On a big screen it runs the window's width under the top bar, on every step: a step's own width differs from
        // the next one's (one column or two), and the line would change with it.
        .topBarSpansWindow()
    }

    private func stickyCTA(chrome: WizardChrome) -> some View {
        let besideStep = besideStep
        return VStack(spacing: Spacing.s0) {
            // On an iPad the bar's line runs the window's width, as its band does; the buttons keep a button's width,
            // centered.
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).topBarSpansWindow()
            if let hint = chrome.footerHint {
                HStack(spacing: Spacing.s1) {
                    Icon(.hourglass, size: 12, color: Theme.Color.appTextSecondary)
                    Text(hint)
                        .scaledFont(11.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .frame(maxWidth: .infinity)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s3)
                .padding(.leading, besideStep.leading)
                .padding(.trailing, besideStep.trailing)
                .background(Theme.Color.appSurface)
                .accessibilityIdentifier("wizardFooterHint")
            }
            ctaLayout {
                if let secondary = chrome.secondaryCTA, chrome.secondaryCTAPlacement == .beside {
                    if let icon = secondary.icon {
                        // Iconed ghost (A12.8 "Pick category") hugs its
                        // content so the primary keeps the wider flex.
                        WizardIconGhostCTA(title: secondary.label, icon: icon) {
                            dismissKeyboard()
                            model.secondaryTapped()
                        }
                        .accessibilityIdentifier(secondary.identifier)
                    } else {
                        GhostButton(title: secondary.label) {
                            dismissKeyboard()
                            await MainActor.run { model.secondaryTapped() }
                        }
                        .accessibilityIdentifier(secondary.identifier)
                    }
                }
                WizardPrimaryCTA(
                    title: chrome.isSubmitting ? "Working…" : chrome.primaryCTALabel,
                    isLoading: chrome.isSubmitting,
                    isEnabled: chrome.primaryCTAEnabled,
                    tint: identity.accent,
                    shadow: identity.ctaShadow,
                    style: chrome.primaryCTAStyle
                ) {
                    dismissKeyboard()
                    await MainActor.run { model.primaryTapped() }
                }
                .accessibilityIdentifier(chrome.primaryCTAIdentifier)
                .modifier(WizardShareSheet(share: share))
            }
            .padBottomActionWidth()
            // Half folded like a book, on one side of the iPhone Duo's fold; the bar itself stays full width.
            .besideFold()
            .padding(Spacing.s4)
            // Under the step, beside its steps' list or its preview.
            .padding(.leading, besideStep.leading)
            .padding(.trailing, besideStep.trailing)
            .background(Theme.Color.appSurface)
            if let secondary = chrome.secondaryCTA, chrome.secondaryCTAPlacement == .belowAsLink {
                Button {
                    dismissKeyboard()
                    model.secondaryTapped()
                } label: {
                    Text(secondary.label)
                        .scaledFont(PantopusTextStyle.body.size)
                        .foregroundStyle(Theme.Color.primary600)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .disabled(chrome.isSubmitting)
                .accessibilityIdentifier(secondary.identifier)
                .padBottomActionWidth()
                .padding(.horizontal, Spacing.s4)
                .padding(.top, -Spacing.s2)
                .padding(.bottom, Spacing.s2)
                .padding(.leading, besideStep.leading)
                .padding(.trailing, besideStep.trailing)
                .frame(maxWidth: .infinity)
                .background(Theme.Color.appSurface)
            }
        }
    }

    private var ctaLayout: AnyLayout {
        dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: Spacing.s3))
            : AnyLayout(HStackLayout(spacing: Spacing.s3))
    }

    private func handleLeading() {
        dismissKeyboard()
        switch model.chrome.leading {
        case .back:
            model.leadingTapped()
        case .close:
            if model.chrome.dirty {
                showsDiscard = true
            } else {
                model.leadingTapped()
            }
        }
    }

    private func dismissKeyboard() {
        UIApplication.shared.sendAction(
            #selector(UIResponder.resignFirstResponder),
            to: nil,
            from: nil,
            for: nil
        )
    }
}

/// Top bar: X/back leading, centered title, "N/M" trailing. Like a system bar's, its text stops growing at the
/// largest standard size, so the step keeps the screen at the accessibility sizes; a long press shows it large.
private struct WizardTopBar: View {
    let title: String
    let leading: WizardLeadingControl
    let progressLabel: WizardProgressLabel
    let onLeading: () -> Void

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Button(action: onLeading) {
                Icon(leadingIcon, size: 22, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .pointerHighlight()
            }
            .accessibilityLabel(leadingA11y)
            .accessibilityIdentifier("wizardLeadingButton")
            .accessibilityShowsLargeContentViewer {
                Icon(leadingIcon, size: 22)
                Text(leadingA11y)
            }
            Text(title)
                .scaledFont(PantopusTextStyle.body.size)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity)
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                .accessibilityShowsLargeContentViewer()
                .accessibilityAddTraits(.isHeader)
            if let steps = progressLabel.steps {
                Text(progressLabel == .stepOfWords(current: steps.current, total: steps.total)
                    ? "\(steps.current) of \(steps.total)" : "\(steps.current)/\(steps.total)")
                    .scaledFont(PantopusTextStyle.caption.size)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize()
                    .frame(minWidth: 44)
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .accessibilityIdentifier("wizardStepReadout")
            } else {
                Color.clear.frame(width: 44, height: 44)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s1)
        .frame(minHeight: 56)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
        // On an iPad the bar runs the window's width: X or Back in its top-left corner, the step count in its top-right.
        .topBarSpansWindow()
    }

    private var leadingIcon: PantopusIcon {
        switch leading {
        case .close: .x
        case .back: .chevronLeft
        }
    }

    private var leadingA11y: String {
        switch leading {
        case .close: "Close"
        case .back: "Back"
        }
    }
}
