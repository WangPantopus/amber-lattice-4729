//
//  WizardWide.swift
//  Pantopus
//
//  A wizard on a big screen (the big screens build, 2026-12-20): the step
//  with what is being made beside it (`WizardShell.livePreview(_:)`), and the
//  steps listed down the left for a wizard that names them. On the open iPhone
//  Duo held sideways the step ends at the fold and the preview takes the other
//  side. Phones and narrow windows keep the step alone.
//

import SwiftUI

/// A wizard that names its steps: on a big screen they are listed down the left of the step (`WizardShell`).
@MainActor
public protocol WizardStepNaming: WizardModel {
    /// Every step's short name, in order; the current one is `chrome.progressLabel`'s.
    var stepNames: [String] { get }
    /// The steps passed without doing them ("Skip for now"), counted from 1: the list doesn't tick them.
    var skippedSteps: Set<Int> { get }
    /// The named step a screen without a count is ("Sent for review"), so the list stays beside it; nil for a screen that
    /// isn't one of them.
    var uncountedStep: Int? { get }
}

public extension WizardStepNaming {
    var skippedSteps: Set<Int> {
        []
    }

    var uncountedStep: Int? {
        nil
    }
}

extension EnvironmentValues {
    /// In a wizard's step: its preview (`livePreview(_:)`) is shown beside it now, so the step needn't draw the same.
    @Entry var livePreviewIsShown = false
}

/// The widths of a wizard's wide layout in an area this wide: zero for a part that doesn't fit.
struct WizardWideLayout {
    /// The narrowest area that shows anything beside the step: a page sheet on an iPad mini held upright (694 pt) does,
    /// the step at 358 pt and what it makes at 335; the open Duo upright (669 pt) and half an iPad (683 at most) don't.
    static let minimumScreenWidth: CGFloat = 690
    /// The narrowest area that also lists the steps.
    static let railScreenWidth: CGFloat = 1000
    /// The step's widest beside the steps' list with no preview: an iPad's reading column, so a step that has two
    /// columns without the list keeps them beside it.
    static let stepReadingWidth: CGFloat = 840

    /// A preview's narrowest column, its margins with it. Any narrower and a card's words wrap as they never do in the app.
    static let previewMinimumWidth: CGFloat = 335

    /// The widest a preview's content gets, centred in its column: a card or a post at its own width.
    static let previewContentWidth: CGFloat = 480
    /// The preview's column beside a step that holds two columns: a phone's width.
    static let previewBesideTwo: CGFloat = 400

    private(set) var rail: CGFloat = 0
    private(set) var step: CGFloat = 0
    /// Room kept clear between the step and the preview: the Duo's fold, so nothing sits on the crease.
    private(set) var foldGap: CGFloat = 0
    private(set) var preview: CGFloat = 0

    /// The room the preview takes from the trailing edge, its line and the fold with it; zero for none.
    var previewRoom: CGFloat {
        preview > 0 ? foldGap + 1 + preview : 0
    }

    /// `stepHoldsTwo`: the step lays itself out in two columns where they fit (`WideColumns`), so in a window with room
    /// for them and the preview the step keeps both, and the preview a phone's width.
    @MainActor init(width: CGFloat, hinge: PlaceHinge?, hasRail: Bool, hasPreview: Bool, stepHoldsTwo: Bool = false) {
        guard width >= Self.minimumScreenWidth else { return }
        rail = hasRail && width >= Self.railScreenWidth ? 220 : 0
        guard hasPreview else { return }
        // The room right of the steps' list and its divider.
        let room = width - (rail > 0 ? rail + 1 : 0)
        // On the open Duo held sideways the step ends at the fold and the preview takes the other side.
        if let hinge, rail == 0, hinge.minX >= 343, width - hinge.maxX >= 300 {
            step = hinge.minX
            foldGap = hinge.maxX - hinge.minX
            preview = width - hinge.maxX - 1
        } else if stepHoldsTwo, room >= WideLayout.minimumScreenWidth + 1 + Self.previewBesideTwo {
            preview = Self.previewBesideTwo
            step = room - preview - 1
        } else {
            step = min(room * 0.55, room - 1 - Self.previewMinimumWidth, 600)
            preview = max(0, room - step - 1)
        }
        if preview < 300 {
            preview = 0
            step = 0
            foldGap = 0
        }
    }
}

/// What is being made, beside a wizard's step or a form (`livePreview(_:)`): past the Duo's fold where there is one,
/// at its own width, centred in the column, as it will look.
struct LivePreviewColumn: View {
    let layout: WizardWideLayout
    let identifier: String
    /// The widest its content gets, centred in the column.
    var contentWidth = WizardWideLayout.previewContentWidth
    let preview: @MainActor () -> AnyView

    var body: some View {
        HStack(spacing: Spacing.s0) {
            if layout.foldGap > 0 {
                // Over the Duo's fold: the preview starts past it.
                Color.clear.frame(width: layout.foldGap)
            }
            Divider().background(Theme.Color.appBorderSubtle)
            ScrollView {
                preview()
                    .padding(Spacing.s4)
                    .frame(maxWidth: contentWidth)
                    .frame(maxWidth: .infinity, alignment: .top)
            }
            .frame(width: layout.preview)
            .background(Theme.Color.appSurfaceSunken)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier(identifier)
        }
    }
}

/// The steps listed down the left of a wizard on a big screen, the current one marked and those before it ticked, but
/// for the ones that were skipped.
struct WizardShellStepRail: View {
    let names: [String]
    let current: Int?
    let skipped: Set<Int>
    let accent: Color

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                ForEach(Array(names.enumerated()), id: \.offset) { index, name in
                    let number = index + 1
                    let isCurrent = number == current
                    let isPassed = current.map { number < $0 } ?? false
                    let isDone = isPassed && !skipped.contains(number)
                    HStack(spacing: Spacing.s3) {
                        ZStack {
                            Circle()
                                .fill(isCurrent || isDone ? accent : Theme.Color.appSurfaceMuted)
                                .frame(width: 24, height: 24)
                            if isDone {
                                Icon(.check, size: 13, color: Theme.Color.appTextInverse)
                            } else {
                                Text("\(number)")
                                    .scaledFont(PantopusTextStyle.caption.size)
                                    .foregroundStyle(isCurrent ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
                            }
                        }
                        Text(name)
                            .scaledFont(PantopusTextStyle.body.size)
                            .foregroundStyle(isCurrent ? Theme.Color.appText : Theme.Color.appTextSecondary)
                            .fontWeight(isCurrent ? .semibold : .regular)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(.vertical, Spacing.s2)
                    .padding(.horizontal, Spacing.s3)
                    .background(isCurrent ? Theme.Color.appSurfaceMuted : Color.clear)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    // "Step 2, Details": a finished row's tick has no number to read.
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Step \(number), \(name)")
                    .accessibilityValue(isDone ? "Completed" : isPassed ? "Skipped" : "")
                    .accessibilityAddTraits(isCurrent ? .isSelected : [])
                }
            }
            .padding(Spacing.s3)
        }
        .background(Theme.Color.appSurface)
        .accessibilityIdentifier("wizardStepRail")
    }
}
